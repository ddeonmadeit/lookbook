// Pure parts of the instagram-feed function (no Deno APIs), so they can be tested on their own.

/** One tile on the About page: a photo or a looping video. */
export interface FeedPost {
  id: string;
  type: "image" | "video";
  /** The photo, or the video file. Instagram's CDN links expire after a while, hence the refetching. */
  src: string;
  /** For a video: its still, shown until it plays. */
  poster: string | null;
  permalink: string | null;
  timestamp: string | null;
}

interface MediaItem {
  id?: string;
  media_type?: string;
  media_url?: string;
  thumbnail_url?: string;
  permalink?: string;
  timestamp?: string;
  children?: { data?: MediaItem[] };
}

/**
 * Instagram's media list → tiles, newest first. A carousel shows its first slide. Anything Instagram
 * doesn't hand a file for (a video taken down for music, say) is left out.
 */
export function toPosts(media: MediaItem[]): FeedPost[] {
  const posts: FeedPost[] = [];
  for (const m of media) {
    const item = m.media_type === "CAROUSEL_ALBUM" ? m.children?.data?.[0] : m;
    if (!item?.media_url || !m.id) continue;
    const video = item.media_type === "VIDEO";
    posts.push({
      id: m.id,
      type: video ? "video" : "image",
      src: item.media_url,
      poster: video ? (item.thumbnail_url ?? m.thumbnail_url ?? null) : null,
      permalink: m.permalink ?? null,
      timestamp: m.timestamp ?? null,
    });
  }
  return posts;
}

/** How long fetched posts are served before Instagram is asked again. */
export const FRESH_MS = 15 * 60 * 1000;
/**
 * The same for a Behold feed: hourly. Its free plan allows 1,200 feed requests a month (and picks up new
 * posts daily; the $10 plan, hourly), and visitors are served the copy cached here, so this is at most ~744.
 */
export const FEED_FRESH_MS = 60 * 60 * 1000;
/** Instagram's long-lived tokens last 60 days unless refreshed; refresh weekly (it must be a day old). */
export const TOKEN_REFRESH_MS = 7 * 24 * 60 * 60 * 1000;

/** What to do for a request: serve the cache, or fetch (and maybe refresh the token first). */
export function plan(
  now: number,
  row: { posts_fetched_at: string | null; token_refreshed_at: string | null },
  force: boolean,
  freshMs = FRESH_MS,
): { fetch: boolean; refreshToken: boolean } {
  const age = row.posts_fetched_at ? now - Date.parse(row.posts_fetched_at) : Infinity;
  const tokenAge = row.token_refreshed_at ? now - Date.parse(row.token_refreshed_at) : Infinity;
  const fetch = force || age >= freshMs;
  return { fetch, refreshToken: fetch && tokenAge >= TOKEN_REFRESH_MS };
}

/** A pasted token that's for Facebook's API, not Instagram's (needs "API setup with Instagram login"). */
export const isFacebookToken = (token: string) => /^EAA/.test(token.trim());

/** Behold's JSON feed (behold.so/docs/json-feeds): how it describes a post. */
interface BeholdSize {
  mediaUrl?: string;
  width?: number;
  height?: number;
}
interface BeholdMedia {
  id?: string;
  mediaType?: string;
  /** The photo or the video file, straight from Instagram's CDN; null for a video with a licensed song. */
  mediaUrl?: string | null;
  thumbnailUrl?: string;
  /** Copies of the photo (for a video, its still) on Behold's own CDN, 400 to 2000px. */
  sizes?: { small?: BeholdSize; medium?: BeholdSize; large?: BeholdSize; full?: BeholdSize };
  permalink?: string;
  timestamp?: string;
  visibility?: string;
  children?: BeholdMedia[];
}

/** The still for a tile about 400px wide on 2-3x screens: Behold's 1000px copy, which doesn't expire. */
const still = (m: BeholdMedia | undefined): string | null =>
  m?.sizes?.large?.mediaUrl ?? m?.sizes?.full?.mediaUrl ?? m?.sizes?.medium?.mediaUrl ?? null;

/**
 * A Behold feed → tiles, newest first. A carousel shows its first slide. A video Instagram won't hand over
 * (it does that for any song from Instagram's music library) shows its still. Posts hidden in Behold are left out.
 */
export function fromBehold(feed: unknown): { username: string | null; posts: FeedPost[] } {
  const f = feed as { username?: string; posts?: unknown } | null;
  const list = Array.isArray(feed) ? feed : f?.posts;
  if (!Array.isArray(list)) throw new Error("That link didn't return a Behold feed.");
  const posts: FeedPost[] = [];
  for (const p of list as BeholdMedia[]) {
    if (!p?.id || p.visibility === "hidden") continue;
    const item = p.mediaType === "CAROUSEL_ALBUM" ? (p.children?.[0] ?? p) : p;
    const image = still(item) ?? still(p);
    const base = { id: p.id, permalink: p.permalink ?? null, timestamp: p.timestamp ?? null };
    if (item.mediaType === "VIDEO" && item.mediaUrl) {
      posts.push({ ...base, type: "video", src: item.mediaUrl, poster: image ?? item.thumbnailUrl ?? p.thumbnailUrl ?? null });
      continue;
    }
    const src = image ?? (item.mediaType === "VIDEO" ? (item.thumbnailUrl ?? p.thumbnailUrl) : item.mediaUrl) ?? null;
    if (src) posts.push({ ...base, type: "image", src, poster: null });
  }
  return { username: Array.isArray(feed) ? null : (f?.username ?? null), posts };
}

/** A Behold feed link (https://feeds.behold.so/…), tidied; null for anything else, which is never fetched. */
export function beholdFeedUrl(input: string | null | undefined): string | null {
  if (!input?.trim()) return null;
  let url: URL;
  try {
    url = new URL(input.trim());
  } catch {
    return null;
  }
  const host = url.hostname.toLowerCase();
  if (url.protocol !== "https:" || url.username || url.password || url.port) return null;
  if (host !== "behold.so" && !host.endsWith(".behold.so")) return null;
  return url.toString();
}

/** An Instagram API token (Instagram login tokens start with IG). */
export const isInstagramToken = (token: string) => /^IG[A-Za-z0-9_-]{20,}$/.test(token.trim());
