import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";

const invoke = vi.hoisted(() => vi.fn());
// The dashboard's reads and saves of the instagram_feed row.
const db = vi.hoisted(() => ({ row: null as unknown, upserts: [] as Record<string, unknown>[] }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => {
  const chain: Record<string, unknown> = {};
  chain.select = () => chain;
  chain.eq = () => chain;
  chain.maybeSingle = async () => ({ data: db.row, error: null });
  chain.upsert = async (values: Record<string, unknown>) => {
    db.upserts.push(values);
    return { error: null };
  };
  return { supabase: { functions: { invoke }, from: () => chain } };
});
vi.mock("sonner", () => ({ toast }));

import {
  FEED_FRESH_MS,
  FRESH_MS,
  TOKEN_REFRESH_MS,
  beholdFeedUrl,
  fromBehold,
  isFacebookToken,
  isInstagramToken,
  plan,
  toPosts,
} from "../../supabase/functions/instagram-feed/posts";
import { InstagramStrip } from "@/components/InstagramStrip";
import { INSTAGRAM_URL, useInstagramPosts, type FeedPost } from "@/lib/instagram";
import InstagramFeedSettings from "@/pages/admin/InstagramFeedSettings";

afterEach(cleanup);

describe("Instagram's media → tiles", () => {
  it("photos, videos (with their still) and carousels (their first slide); nothing without a file", () => {
    const posts = toPosts([
      { id: "1", media_type: "IMAGE", media_url: "https://cdn/1.jpg", permalink: "https://ig/p/1", timestamp: "t1" },
      { id: "2", media_type: "VIDEO", media_url: "https://cdn/2.mp4", thumbnail_url: "https://cdn/2.jpg", permalink: "https://ig/p/2" },
      { id: "3", media_type: "CAROUSEL_ALBUM", permalink: "https://ig/p/3", children: { data: [{ media_type: "VIDEO", media_url: "https://cdn/3a.mp4", thumbnail_url: "https://cdn/3a.jpg" }, { media_type: "IMAGE", media_url: "https://cdn/3b.jpg" }] } },
      { id: "4", media_type: "VIDEO", permalink: "https://ig/p/4" },
    ]);
    expect(posts).toEqual([
      { id: "1", type: "image", src: "https://cdn/1.jpg", poster: null, permalink: "https://ig/p/1", timestamp: "t1" },
      { id: "2", type: "video", src: "https://cdn/2.mp4", poster: "https://cdn/2.jpg", permalink: "https://ig/p/2", timestamp: null },
      { id: "3", type: "video", src: "https://cdn/3a.mp4", poster: "https://cdn/3a.jpg", permalink: "https://ig/p/3", timestamp: null },
    ]);
  });

  it("asks Instagram again only when the cache is 15 minutes old (or on demand), and renews the token weekly", () => {
    const now = Date.parse("2026-12-28T12:00:00Z");
    const ago = (ms: number) => new Date(now - ms).toISOString();
    expect(plan(now, { posts_fetched_at: ago(FRESH_MS - 1000), token_refreshed_at: ago(TOKEN_REFRESH_MS * 2) }, false)).toEqual({ fetch: false, refreshToken: false });
    expect(plan(now, { posts_fetched_at: ago(FRESH_MS + 1000), token_refreshed_at: ago(1000) }, false)).toEqual({ fetch: true, refreshToken: false });
    expect(plan(now, { posts_fetched_at: null, token_refreshed_at: ago(TOKEN_REFRESH_MS + 1000) }, false)).toEqual({ fetch: true, refreshToken: true });
    expect(plan(now, { posts_fetched_at: ago(1000), token_refreshed_at: ago(1000) }, true)).toEqual({ fetch: true, refreshToken: false });
  });

  it("tells a Facebook token from an Instagram one", () => {
    expect(isFacebookToken("EAAGm0PX4ZCpsBA")).toBe(true);
    expect(isFacebookToken(" IGAAabc ")).toBe(false);
    expect(isInstagramToken(`IGAA${"x".repeat(30)}`)).toBe(true);
    expect(isInstagramToken("IGAAabc")).toBe(false);
    expect(isInstagramToken("@knots.raw")).toBe(false);
  });
});

// Shaped like Behold's real feed (behold.so/docs/json-feeds): photos on Behold's CDN in four sizes, videos
// from Instagram's, null for a reel with a licensed song.
const size = (url: string) => ({ mediaUrl: url, width: 1000, height: 1250 });
const BEHOLD = {
  username: "knots.raw",
  biography: "",
  posts: [
    {
      id: "p1", mediaType: "IMAGE", mediaUrl: "https://scontent-syd2-1.cdninstagram.com/p1.jpg", visibility: "visible",
      permalink: "https://www.instagram.com/p/p1/", timestamp: "2026-12-20T10:00:00+0000",
      sizes: { small: size("https://behold.pictures/p1/s.webp"), medium: size("https://behold.pictures/p1/m.webp"), large: size("https://behold.pictures/p1/l.webp"), full: size("https://behold.pictures/p1/f.webp") },
    },
    {
      id: "p2", mediaType: "VIDEO", isReel: true, mediaUrl: "https://scontent-syd2-1.cdninstagram.com/p2.mp4",
      thumbnailUrl: "https://scontent-syd2-1.cdninstagram.com/p2.jpg", sizes: { large: size("https://behold.pictures/p2/l.webp") },
    },
    {
      id: "p3", mediaType: "VIDEO", isReel: true, mediaUrl: null,
      thumbnailUrl: "https://scontent-syd2-1.cdninstagram.com/p3.jpg", sizes: { large: size("https://behold.pictures/p3/l.webp") },
    },
    {
      id: "p4", mediaType: "CAROUSEL_ALBUM", mediaUrl: "https://scontent-syd2-1.cdninstagram.com/c1.mp4", sizes: { large: size("https://behold.pictures/p4/l.webp") },
      children: [
        { id: "c1", mediaType: "VIDEO", mediaUrl: "https://scontent-syd2-1.cdninstagram.com/c1.mp4", sizes: { large: size("https://behold.pictures/c1/l.webp") } },
        { id: "c2", mediaType: "IMAGE", mediaUrl: "https://scontent-syd2-1.cdninstagram.com/c2.jpg", sizes: { large: size("https://behold.pictures/c2/l.webp") } },
      ],
    },
    { id: "p5", mediaType: "IMAGE", visibility: "hidden", sizes: { large: size("https://behold.pictures/p5/l.webp") } },
    { id: "p6", mediaType: "IMAGE", mediaUrl: "https://scontent-syd2-1.cdninstagram.com/p6.jpg" },
  ],
};

describe("a Behold feed → tiles", () => {
  it("photos at Behold's 1000px size; videos that loop, with their still; a licensed-song reel as its still; a carousel's first slide; hidden posts left out", () => {
    const { username, posts } = fromBehold(BEHOLD);
    expect(username).toBe("knots.raw");
    expect(posts).toEqual([
      { id: "p1", type: "image", src: "https://behold.pictures/p1/l.webp", poster: null, permalink: "https://www.instagram.com/p/p1/", timestamp: "2026-12-20T10:00:00+0000" },
      { id: "p2", type: "video", src: "https://scontent-syd2-1.cdninstagram.com/p2.mp4", poster: "https://behold.pictures/p2/l.webp", permalink: null, timestamp: null },
      { id: "p3", type: "image", src: "https://behold.pictures/p3/l.webp", poster: null, permalink: null, timestamp: null },
      { id: "p4", type: "video", src: "https://scontent-syd2-1.cdninstagram.com/c1.mp4", poster: "https://behold.pictures/c1/l.webp", permalink: null, timestamp: null },
      { id: "p6", type: "image", src: "https://scontent-syd2-1.cdninstagram.com/p6.jpg", poster: null, permalink: null, timestamp: null },
    ]);
  });

  it("anything that isn't a feed is an error (so the last good posts stay up)", () => {
    expect(() => fromBehold({ error: "Not found" })).toThrow("didn't return a Behold feed");
    expect(() => fromBehold(null)).toThrow("didn't return a Behold feed");
  });

  it("only Behold's own https links are ever fetched", () => {
    expect(beholdFeedUrl("  https://feeds.behold.so/AbC123xyz  ")).toBe("https://feeds.behold.so/AbC123xyz");
    for (const bad of [
      "http://feeds.behold.so/AbC123xyz",
      "https://feeds.behold.so.evil.example/x",
      "https://evil.example/?u=https://feeds.behold.so/x",
      "https://user:pw@feeds.behold.so/x",
      "https://feeds.behold.so:8443/x",
      "feeds.behold.so/x",
      "",
      null,
    ]) expect(beholdFeedUrl(bad)).toBeNull();
  });

  it("Behold is asked at most hourly (its free plan allows 1,200 requests a month)", () => {
    const now = Date.parse("2026-12-28T12:00:00Z");
    const ago = (ms: number) => new Date(now - ms).toISOString();
    expect(plan(now, { posts_fetched_at: ago(FRESH_MS * 2), token_refreshed_at: null }, false, FEED_FRESH_MS).fetch).toBe(false);
    expect(plan(now, { posts_fetched_at: ago(FEED_FRESH_MS + 1000), token_refreshed_at: null }, false, FEED_FRESH_MS).fetch).toBe(true);
    expect(31 * 24 * (3_600_000 / FEED_FRESH_MS)).toBeLessThanOrEqual(1200);
  });
});

const POSTS: FeedPost[] = [
  { id: "a", type: "image", src: "https://cdn/a.jpg", poster: null },
  { id: "b", type: "video", src: "https://cdn/b.mp4", poster: "https://cdn/b.jpg" },
  { id: "c", type: "image", src: "https://cdn/c.jpg", poster: null },
];

describe("the About page's Instagram strip", () => {
  it("shows nothing until there are posts", () => {
    expect(render(<InstagramStrip posts={null} />).container.innerHTML).toBe("");
    cleanup();
    expect(render(<InstagramStrip posts={[]} />).container.innerHTML).toBe("");
  });

  it("every post links to @knots.raw, in a loop of two copies (the second hidden from screen readers and tabbing)", () => {
    const { container } = render(<InstagramStrip posts={POSTS} />);
    const tiles = [...container.querySelectorAll<HTMLAnchorElement>("a.ig-tile")];
    expect(tiles).toHaveLength(6);
    expect(tiles.every((a) => a.href === INSTAGRAM_URL && a.target === "_blank" && a.rel.includes("noopener"))).toBe(true);
    expect(tiles.slice(0, 3).every((a) => !a.hasAttribute("aria-hidden") && a.getAttribute("aria-label") === "Knots on Instagram (@knots.raw)")).toBe(true);
    expect(tiles.slice(3).every((a) => a.getAttribute("aria-hidden") === "true" && a.tabIndex === -1)).toBe(true);
    expect((container.querySelector(".ig-track") as HTMLElement).style.getPropertyValue("--ig-duration")).toBe("18s");
    expect(container.querySelector<HTMLAnchorElement>("a.ig-handle")?.href).toBe(INSTAGRAM_URL);
  });

  it("photos load lazily; videos are muted, loop, play inline and show their still first", () => {
    const { container } = render(<InstagramStrip posts={POSTS} />);
    const img = container.querySelector("img.ig-media") as HTMLImageElement;
    expect(img.getAttribute("src")).toBe("https://cdn/a.jpg");
    expect(img.getAttribute("loading")).toBe("lazy");
    const video = container.querySelector("video.ig-media") as HTMLVideoElement;
    expect(video.getAttribute("src")).toBe("https://cdn/b.mp4");
    expect(video.muted).toBe(true);
    expect(video.loop).toBe(true);
    expect(video.hasAttribute("playsinline")).toBe(true);
    expect(video.getAttribute("poster")).toBe("https://cdn/b.jpg");
  });

  it("gets its posts from the instagram-feed function", async () => {
    invoke.mockResolvedValueOnce({ data: { posts: POSTS }, error: null });
    const { result } = renderHook(() => useInstagramPosts());
    await waitFor(() => expect(result.current).toEqual(POSTS));
    expect(invoke).toHaveBeenCalledWith("instagram-feed", { body: { action: "feed" } });
  });

  it("an unreachable function just means no strip", async () => {
    invoke.mockRejectedValueOnce(new Error("offline"));
    const { result } = renderHook(() => useInstagramPosts());
    await waitFor(() => expect(result.current).toEqual([]));
  });
});

describe("Settings → Instagram feed", () => {
  beforeEach(() => {
    db.row = null;
    db.upserts.length = 0;
    invoke.mockReset();
    toast.success.mockReset();
    toast.error.mockReset();
  });

  it("saves a Behold feed link and loads the posts straight away", async () => {
    invoke.mockResolvedValue({ data: { ok: true, posts: 6, username: "knots.raw" }, error: null });
    render(<InstagramFeedSettings />);
    fireEvent.change(screen.getByLabelText("Behold feed link"), { target: { value: "  https://feeds.behold.so/AbC123xyz " } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Connected as @knots.raw", { description: "6 posts on the About page." }));
    expect(db.upserts).toEqual([
      { id: 1, feed_url: "https://feeds.behold.so/AbC123xyz", access_token: null, token_refreshed_at: null, posts_fetched_at: null, last_error: null },
    ]);
    expect(invoke).toHaveBeenCalledWith("instagram-feed", { body: { action: "refresh" } });
  });

  it("won't save a link that isn't a Behold feed, a username or a Facebook token", async () => {
    render(<InstagramFeedSettings />);
    const input = screen.getByLabelText("Behold feed link");
    for (const bad of ["https://www.instagram.com/knots.raw/", "http://feeds.behold.so/AbC123xyz", "@knots.raw", "EAAGm0PX4ZCpsBAxxxxxxxxxxxxxxxx"]) {
      fireEvent.change(input, { target: { value: bad } });
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
    }
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(4));
    expect(db.upserts).toEqual([]);
    expect(invoke).not.toHaveBeenCalled();
  });

  it("says what's connected", async () => {
    db.row = { feed_url: "https://feeds.behold.so/x", access_token: null, username: "knots.raw", posts: [{}, {}, {}], posts_fetched_at: new Date().toISOString(), last_error: null };
    render(<InstagramFeedSettings />);
    expect(await screen.findByText("Connected as @knots.raw via Behold · 3 posts · updated just now")).toBeTruthy();
    expect(screen.getByRole("button", { name: /check for new posts now/i })).toBeTruthy();
  });
});
