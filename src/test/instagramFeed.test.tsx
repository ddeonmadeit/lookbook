import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, renderHook, waitFor } from "@testing-library/react";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@/integrations/supabase/client", () => ({ supabase: { functions: { invoke } } }));

import { FRESH_MS, TOKEN_REFRESH_MS, isFacebookToken, plan, toPosts } from "../../supabase/functions/instagram-feed/posts";
import { InstagramStrip } from "@/components/InstagramStrip";
import { INSTAGRAM_URL, useInstagramPosts, type FeedPost } from "@/lib/instagram";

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
