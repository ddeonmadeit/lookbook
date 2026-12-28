// The Instagram feed on the About page (@knots.raw).
//
// Where the posts come from is set in the dashboard (Settings → Instagram feed) and stored in
// public.instagram_feed, which only signed-in admins and this function can read. Either:
//  - a Behold JSON feed link. Behold (behold.so) connects to Instagram with an Instagram login, so no
//    Facebook account is needed. Its free plan allows 1,200 feed requests a month, so it's asked at most
//    hourly, and visitors get the copy cached here however many there are; or
//  - a long-lived Instagram API token (needs a Meta developer app). Instagram is then asked at most every
//    15 minutes, and the token is refreshed weekly (they last 60 days unless refreshed).
// The public only ever gets the posts. If the source fails, the last good posts keep showing.
//
// POST { action: "feed" }     → { connected, posts: FeedPost[], updated }   (anyone; the About page)
// POST { action: "refresh" }  → { ok, posts, username } | { error }         (signed-in admins: fetch now)
import { createClient } from "npm:@supabase/supabase-js@2";
import {
  FEED_FRESH_MS,
  FRESH_MS,
  beholdFeedUrl,
  fromBehold,
  isFacebookToken,
  plan,
  toPosts,
  type FeedPost,
} from "./posts.ts";

const API = "https://graph.instagram.com";
const LIMIT = "18";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

async function ig(path: string, params: Record<string, string>) {
  const res = await fetch(`${API}/${path}?${new URLSearchParams(params)}`, { signal: AbortSignal.timeout(10_000) });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || body.error) throw new Error(body.error?.message ?? `Instagram answered ${res.status}`);
  return body;
}

async function beholdFeed(url: string) {
  const res = await fetch(url, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(10_000) });
  if (res.status === 404) throw new Error("Behold couldn't find that feed: check the link.");
  if (res.status === 401 || res.status === 403) {
    throw new Error("Behold refused the request. If the feed has a Domain whitelist in Behold, empty it.");
  }
  if (!res.ok) throw new Error(`Behold answered ${res.status}.`);
  const body = await res.json().catch(() => null);
  return fromBehold(body);
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const body = await req.json().catch(() => ({}));
  const force = body?.action === "refresh";

  if (force) {
    const jwt = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
    const { data } = await db.auth.getUser(jwt);
    if (!data?.user) return json({ error: "Sign in to the dashboard first." }, 401);
  }

  const { data: row, error } = await db.from("instagram_feed").select("*").eq("id", 1).maybeSingle();
  if (error) return json({ error: error.message }, 500);
  const feedUrl = beholdFeedUrl(row?.feed_url);
  const token: string | null = feedUrl ? null : row?.access_token?.trim() || null;
  if (!row || (!feedUrl && !token)) {
    return force
      ? json({ error: "Nothing is connected yet: paste the Behold feed link first." }, 400)
      : json({ connected: false, posts: [] });
  }
  const cached = { connected: true, posts: row.posts ?? [], updated: row.posts_fetched_at };
  if (token && isFacebookToken(token)) {
    const message = "That's a Facebook token. Generate one under Instagram → API setup with Instagram login.";
    await db.from("instagram_feed").update({ last_error: message }).eq("id", 1);
    return force ? json({ error: message }, 400) : json(cached);
  }

  const now = Date.now();
  const freshMs = feedUrl ? FEED_FRESH_MS : FRESH_MS;
  const todo = plan(now, row, force, freshMs);
  if (!todo.fetch) return json(cached);

  const update: Record<string, unknown> = {};
  try {
    let posts: FeedPost[];
    let username: string | null;
    if (feedUrl) {
      ({ posts, username } = await beholdFeed(feedUrl));
    } else {
      let current = token!;
      if (todo.refreshToken) {
        try {
          const fresh = await ig("refresh_access_token", { grant_type: "ig_refresh_token", access_token: current });
          if (fresh.access_token) {
            current = fresh.access_token;
            update.access_token = current;
            update.token_refreshed_at = new Date(now).toISOString();
          }
        } catch {
          // A token under a day old can't be refreshed yet: carry on with it.
        }
      }
      const me = await ig("me", { fields: "username", access_token: current });
      const media = await ig("me/media", {
        fields: "id,media_type,media_url,thumbnail_url,permalink,timestamp,children{media_type,media_url,thumbnail_url}",
        limit: LIMIT,
        access_token: current,
      });
      posts = toPosts(media.data ?? []);
      username = me.username ?? null;
    }
    const fetchedAt = new Date(now).toISOString();
    Object.assign(update, { posts, posts_fetched_at: fetchedAt, username, last_error: null });
    const { error: saveError } = await db.from("instagram_feed").update(update).eq("id", 1);
    if (saveError) {
      // Without the cache every visit would ask the source again (and use up Behold's monthly requests).
      console.error("instagram-feed: couldn't cache the posts:", saveError.message);
      if (force) return json({ error: `Couldn't save the posts: ${saveError.message}` }, 500);
    }
    return force ? json({ ok: true, posts: posts.length, username }) : json({ connected: true, posts, updated: fetchedAt });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    // Note the problem for the dashboard, and wait half the usual time before asking again, so a broken
    // source doesn't mean a failed call on every page view. The last good posts stay up.
    await db
      .from("instagram_feed")
      .update({ ...update, last_error: message, ...(force ? {} : { posts_fetched_at: new Date(now - freshMs / 2).toISOString() }) })
      .eq("id", 1);
    return force ? json({ error: message }, 502) : json({ ...cached, stale: true });
  }
});
