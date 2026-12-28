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
/** Instagram's long-lived tokens last 60 days unless refreshed; refresh weekly (it must be a day old). */
export const TOKEN_REFRESH_MS = 7 * 24 * 60 * 60 * 1000;

/** What to do for a request: serve the cache, or fetch (and maybe refresh the token first). */
export function plan(
  now: number,
  row: { posts_fetched_at: string | null; token_refreshed_at: string | null },
  force: boolean,
): { fetch: boolean; refreshToken: boolean } {
  const age = row.posts_fetched_at ? now - Date.parse(row.posts_fetched_at) : Infinity;
  const tokenAge = row.token_refreshed_at ? now - Date.parse(row.token_refreshed_at) : Infinity;
  const fetch = force || age >= FRESH_MS;
  return { fetch, refreshToken: fetch && tokenAge >= TOKEN_REFRESH_MS };
}

/** A pasted token that's for Facebook's API, not Instagram's (needs "API setup with Instagram login"). */
export const isFacebookToken = (token: string) => /^EAA/.test(token.trim());
