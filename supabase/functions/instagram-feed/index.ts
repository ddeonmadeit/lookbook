// The Instagram feed on the About page (@knots.raw).
//
// The account's long-lived access token is pasted once in the dashboard (Settings → Instagram feed) and
// stored in public.instagram_feed, which only signed-in admins and this function can read. This function
// asks Instagram's API for the latest posts at most every 15 minutes, caches them in that row, and keeps
// the token alive by refreshing it weekly (Instagram's tokens last 60 days unless refreshed). The public
// only ever gets the posts, never the token. If Instagram fails, the last good posts keep showing.
//
// POST { action: "feed" }     → { connected, posts: FeedPost[], updated }   (anyone; the About page)
// POST { action: "refresh" }  → { ok, posts, username } | { error }         (signed-in admins: fetch now)
import { createClient } from "npm:@supabase/supabase-js@2";
import { FRESH_MS, isFacebookToken, plan, toPosts } from "./posts.ts";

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
  const token: string | null = row?.access_token?.trim() || null;
  if (!row || !token) return force ? json({ error: "No access token saved yet." }, 400) : json({ connected: false, posts: [] });
  if (isFacebookToken(token)) {
    const message = "That's a Facebook token. Generate one under Instagram → API setup with Instagram login.";
    await db.from("instagram_feed").update({ last_error: message }).eq("id", 1);
    return force ? json({ error: message }, 400) : json({ connected: true, posts: row.posts ?? [], updated: row.posts_fetched_at });
  }

  const now = Date.now();
  const todo = plan(now, row, force);
  if (!todo.fetch) return json({ connected: true, posts: row.posts ?? [], updated: row.posts_fetched_at });

  const update: Record<string, unknown> = {};
  let current = token;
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

  try {
    const me = await ig("me", { fields: "username", access_token: current });
    const media = await ig("me/media", {
      fields: "id,media_type,media_url,thumbnail_url,permalink,timestamp,children{media_type,media_url,thumbnail_url}",
      limit: LIMIT,
      access_token: current,
    });
    const posts = toPosts(media.data ?? []);
    const fetchedAt = new Date(now).toISOString();
    Object.assign(update, { posts, posts_fetched_at: fetchedAt, username: me.username ?? null, last_error: null });
    await db.from("instagram_feed").update(update).eq("id", 1);
    return force
      ? json({ ok: true, posts: posts.length, username: me.username ?? null })
      : json({ connected: true, posts, updated: fetchedAt });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    // Note the problem for the dashboard, and wait the usual 15 minutes before asking Instagram again,
    // so a broken token doesn't mean a failed call on every page view. The last good posts stay up.
    await db
      .from("instagram_feed")
      .update({ ...update, last_error: message, ...(force ? {} : { posts_fetched_at: new Date(now - FRESH_MS / 2).toISOString() }) })
      .eq("id", 1);
    return force ? json({ error: message }, 502) : json({ connected: true, posts: row.posts ?? [], updated: row.posts_fetched_at, stale: true });
  }
});
