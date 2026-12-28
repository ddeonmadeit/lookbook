import { useEffect, useRef, type CSSProperties } from "react";
import { INSTAGRAM_HANDLE, INSTAGRAM_URL, type FeedPost } from "@/lib/instagram";

/** Seconds each tile takes to glide past, so the speed stays the same however many posts there are. */
const SECONDS_PER_TILE = 6;

/** A video tile: muted, looping, and only playing while it's on screen. */
function LoopingVideo({ post }: { post: FeedPost }) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const video = ref.current;
    if (!video || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) video.play().catch(() => {});
        else video.pause();
      },
      { threshold: 0.15 },
    );
    io.observe(video);
    return () => io.disconnect();
  }, []);
  return (
    <video
      ref={ref}
      className="ig-media"
      src={post.src}
      poster={post.poster ?? undefined}
      muted
      loop
      playsInline
      autoPlay
      preload="metadata"
      disablePictureInPicture
      aria-hidden="true"
    />
  );
}

function Tile({ post, copy }: { post: FeedPost; copy: boolean }) {
  return (
    <a
      className="ig-tile"
      href={INSTAGRAM_URL}
      target="_blank"
      rel="noopener noreferrer"
      // The second copy only exists to make the loop seamless: keep it out of the tab order and screen readers.
      aria-hidden={copy || undefined}
      tabIndex={copy ? -1 : undefined}
      aria-label={copy ? undefined : `Knots on Instagram (@${INSTAGRAM_HANDLE})`}
      draggable={false}
    >
      {post.type === "video" ? (
        <LoopingVideo post={post} />
      ) : (
        <img className="ig-media" src={post.src} alt="" loading="lazy" decoding="async" draggable={false} />
      )}
    </a>
  );
}

/**
 * A full-width strip of the latest Instagram posts, large and evenly spaced, gliding sideways on its own
 * (paused while hovered). Tap any of them for Instagram. With reduced motion it's a still row to swipe.
 * Shows nothing until there are posts to show.
 */
export function InstagramStrip({ posts }: { posts: FeedPost[] | null }) {
  if (!posts || posts.length === 0) return null;
  const style = { "--ig-duration": `${posts.length * SECONDS_PER_TILE}s` } as CSSProperties;
  return (
    <section className="ig-strip" aria-label={`Latest posts from @${INSTAGRAM_HANDLE} on Instagram`}>
      <div className="ig-viewport">
        <div className="ig-track" style={style}>
          {posts.map((p) => (
            <Tile key={p.id} post={p} copy={false} />
          ))}
          {posts.map((p) => (
            <Tile key={`copy-${p.id}`} post={p} copy />
          ))}
        </div>
      </div>
      <div className="ig-handle-row">
        <a className="ig-handle" href={INSTAGRAM_URL} target="_blank" rel="noopener noreferrer">
          @{INSTAGRAM_HANDLE}
        </a>
      </div>
      <style>{`
        .ig-strip { margin-top: 40px; }
        .ig-viewport { overflow: hidden; width: 100%; }
        /* Two copies side by side, sliding left by exactly one copy, so it loops without a seam. Each tile
           carries its own trailing gap (not flex gap), so both copies are exactly the same width. */
        .ig-track { display: flex; width: max-content; animation: ig-glide var(--ig-duration) linear infinite; will-change: transform; }
        .ig-viewport:hover .ig-track { animation-play-state: paused; }
        @keyframes ig-glide { from { transform: translate3d(0, 0, 0); } to { transform: translate3d(-50%, 0, 0); } }
        .ig-tile {
          --ig-gap: 12px;
          flex: none; display: block; position: relative; overflow: hidden;
          width: min(78vw, 400px); aspect-ratio: 4 / 5; margin-right: var(--ig-gap);
          border-radius: 4px; background: hsl(var(--muted));
          -webkit-tap-highlight-color: transparent; -webkit-touch-callout: none;
        }
        @media (min-width: 640px) { .ig-tile { --ig-gap: 16px; } }
        .ig-media { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; display: block; user-select: none; }
        .ig-tile:focus-visible { outline: 2px solid hsl(var(--foreground)); outline-offset: -2px; }
        /* Lines up with the page's text column above. */
        .ig-handle-row { max-width: 42rem; margin: 14px auto 0; padding: 0 24px; }
        .ig-handle {
          display: inline-block; font-size: 11px; letter-spacing: 0.15em; text-transform: uppercase;
          color: hsl(var(--muted-foreground)); text-decoration: none;
        }
        .ig-handle:hover { color: hsl(var(--foreground)); }
        /* No gliding for people who've asked for less motion: one copy, a row to swipe. */
        @media (prefers-reduced-motion: reduce) {
          .ig-viewport { overflow-x: auto; scrollbar-width: none; }
          .ig-viewport::-webkit-scrollbar { display: none; }
          .ig-track { animation: none; }
          .ig-tile[aria-hidden="true"] { display: none; }
        }
      `}</style>
    </section>
  );
}
