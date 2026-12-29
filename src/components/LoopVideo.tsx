import { forwardRef, useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import { afterPageLoad } from "@/lib/pageLoad";
import { bounceFrameAt, decodeFrame, frameAt, splitFrames } from "@/lib/frames";
import type { LoopClip } from "@/lib/productVideos";

/*
 * A silent clip that loops forever with nothing on it: no controls, no play button, no cast or
 * picture-in-picture buttons, never a spinner. The same approach as the NYE rooftop clip
 * (RooftopLoop in src/pages/Nye.tsx), for a clip that's one slide of a gallery:
 *
 * - It downloads whole once the page has loaded, and plays from memory, so it never stops to wait
 *   for the network mid-loop. Its poster (the loop's first frame) shows until then.
 * - It stays mounted while other slides are showing (hidden), so it's ready the moment it's
 *   swiped to, and plays only while `active`.
 * - Phones that won't play video by themselves (iPhone Low Power Mode, some in-app browsers) get
 *   the same loop as stills drawn on a canvas by the clock, and the first tap anywhere on the page,
 *   which phones count as permission, switches it to the real video.
 */

// Each clip downloads once per visit. If it can't be fetched whole, it streams instead.
const videoUrls = new Map<string, Promise<string>>();
function videoUrl(src: string): Promise<string> {
  let url = videoUrls.get(src);
  if (!url) {
    url = fetch(src)
      .then((res) => (res.ok ? res.blob() : Promise.reject(new Error(String(res.status)))))
      .then((blob) => URL.createObjectURL(blob.type === "video/mp4" ? blob : new Blob([blob], { type: "video/mp4" })))
      .catch(() => src);
    videoUrls.set(src, url);
  }
  return url;
}

const stillSets = new Map<string, Promise<Blob[]>>();
function stillsOf(url: string): Promise<Blob[]> {
  let stills = stillSets.get(url);
  if (!stills) {
    stills = fetch(url)
      .then((res) => (res.ok ? res.arrayBuffer() : Promise.reject(new Error(String(res.status)))))
      .then((buf) => splitFrames(buf));
    stills.catch(() => stillSets.delete(url)); // try again next time
    stillSets.set(url, stills);
  }
  return stills;
}

/**
 * The loop as stills on a canvas. Each tick draws the still for the moment it is, so it runs at true
 * speed however slow the phone: stills get skipped, never stretched. While not `active` (or while the
 * page is in the background) its clock stops, so it carries on from the still that's up.
 */
function FrameLoop({ clip, active, onShown }: { clip: LoopClip; active: boolean; onShown: () => void }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const activeRef = useRef(active);
  activeRef.current = active;
  const shown = useRef(onShown);
  shown.current = onShown;
  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    let live = true;
    let stills: Blob[] = [];
    let raf = 0;
    let drawn = -1;
    let busy = false;
    let playedMs = 0; // how far into the loop it is: counts only while it's running
    let lastTick = 0;
    const pick = clip.bounce ? bounceFrameAt : frameAt;
    const draw = (index: number) => {
      busy = true;
      decodeFrame(stills[index])
        .then((still) => {
          if (!live) return still.close();
          if (canvas.width !== still.width || canvas.height !== still.height) {
            canvas.width = still.width;
            canvas.height = still.height;
          }
          ctx.drawImage(still.source, 0, 0);
          still.close();
          if (drawn < 0) shown.current();
          drawn = index;
          canvas.dataset.frame = String(index);
        })
        .catch(() => {})
        .finally(() => {
          busy = false;
        });
    };
    const tick = (now: number) => {
      raf = requestAnimationFrame(tick);
      // Rest while its slide isn't showing (once there's a first still up) or the page is in the background.
      const running = !document.hidden && (drawn < 0 || activeRef.current);
      if (running && lastTick) playedMs += now - lastTick;
      lastTick = running ? now : 0;
      if (!running || busy) return;
      const index = pick(playedMs, clip.fps, stills.length);
      if (index !== drawn) draw(index);
    };
    stillsOf(clip.frames)
      .then((s) => {
        if (!live || !s.length) return;
        stills = s;
        raf = requestAnimationFrame(tick);
      })
      .catch(() => {});
    return () => {
      live = false;
      cancelAnimationFrame(raf);
    };
  }, [clip.frames, clip.fps, clip.bounce]);
  return <canvas ref={ref} className="loop-video-media loop-video-frames" aria-hidden />;
}

interface LoopVideoProps {
  clip: LoopClip;
  /** On screen: play. Otherwise it rests where it is. */
  active: boolean;
  className?: string;
  style?: CSSProperties;
  /** There's something to show: the poster has loaded. */
  onReady?: () => void;
}

const LoopVideo = forwardRef<HTMLDivElement, LoopVideoProps>(function LoopVideo({ clip, active, className, style, onReady }, ref) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const activeRef = useRef(active);
  const sync = useRef<() => void>(() => {});
  const [src, setSrc] = useState<string>();
  const [mode, setMode] = useState<"video" | "frames">("video");
  // Which one has shown itself: the video once it's moving, the stills once the first is drawn.
  const [shown, setShown] = useState<"video" | "frames" | null>(null);
  const framesShown = useCallback(() => setShown("frames"), []);

  // Download it whole once the page itself has loaded.
  useEffect(() => {
    let live = true;
    const cancel = afterPageLoad(() => {
      void videoUrl(clip.src).then((url) => live && setSrc(url));
    });
    return () => {
      live = false;
      cancel();
    };
  }, [clip.src]);

  // The video: play while active, rest while not.
  useEffect(() => {
    const video = videoRef.current;
    if (mode !== "video" || !video || !src) return;
    video.defaultMuted = true;
    video.muted = true;
    video.setAttribute("muted", "");
    let asked = false; // the first, early play() has been made
    let asking = false; // …and hasn't answered yet
    let lastTime = -1;
    let stuckFor = 0;
    const toFrames = () => setMode("frames");
    const giveUp = () => {
      // Couldn't play from memory: try streaming it before settling for the stills.
      if (src.startsWith("blob:")) setSrc(clip.src);
      else toFrames();
    };
    const play = (evenIfInactive = false) => {
      if ((!activeRef.current && !evenIfInactive) || document.hidden) return;
      const answer = video.play();
      if (evenIfInactive) {
        asked = true;
        asking = !!answer;
      }
      answer?.then(
        () => {
          asking = false;
          if (!activeRef.current) video.pause();
        },
        (err: DOMException) => {
          asking = false;
          // Refused outright (Low Power Mode): it won't without a tap. An AbortError is just our own
          // pause getting in first.
          if (err?.name === "NotAllowedError") toFrames();
          else if (err?.name !== "AbortError") giveUp();
        },
      );
    };
    sync.current = () => {
      if (activeRef.current) play();
      // Pausing now would cut the early question off unanswered; it rests itself once answered.
      else if (!asking) video.pause();
    };
    // Ask once straight away, even before its slide is showing, so a phone that refuses is found
    // out (and the stills fetched) before anyone swipes to it. If it says yes, it rests until then.
    play(true);
    const onMoving = () => video.currentTime > 0 && !video.paused && setShown("video");
    // Stopped by the phone rather than by us: start again.
    const onPause = () => activeRef.current && !document.hidden && window.setTimeout(() => play(), 250);
    const onEnded = () => {
      video.currentTime = 0;
      play();
    };
    const onCanPlay = () => play();
    const onVisible = () => !document.hidden && play(!asked);
    video.addEventListener("timeupdate", onMoving);
    video.addEventListener("pause", onPause);
    video.addEventListener("ended", onEnded);
    video.addEventListener("canplay", onCanPlay);
    document.addEventListener("visibilitychange", onVisible);
    // Showing but not moving: nudge it, and if it still won't go, switch to the stills.
    const watchdog = window.setInterval(() => {
      if (!activeRef.current || document.hidden) {
        stuckFor = 0;
        return;
      }
      if (video.currentTime !== lastTime) {
        lastTime = video.currentTime;
        stuckFor = 0;
        return;
      }
      stuckFor += 1;
      if (stuckFor >= (video.readyState >= 2 ? 3 : 8)) toFrames();
      else play();
    }, 1000);
    return () => {
      sync.current = () => {};
      window.clearInterval(watchdog);
      video.removeEventListener("timeupdate", onMoving);
      video.removeEventListener("pause", onPause);
      video.removeEventListener("ended", onEnded);
      video.removeEventListener("canplay", onCanPlay);
      document.removeEventListener("visibilitychange", onVisible);
      video.pause();
    };
  }, [mode, src, clip.src]);

  useEffect(() => {
    activeRef.current = active;
    sync.current();
  }, [active]);

  // Showing the stills: the first tap anywhere on the page lets the phone play the real video.
  useEffect(() => {
    const video = videoRef.current;
    if (mode !== "frames" || !video || !src) return;
    const events = ["pointerup", "touchend", "click", "keydown"] as const;
    const unlock = () => {
      video.muted = true;
      video.play()?.then(
        () => {
          if (!activeRef.current) video.pause();
          setMode("video");
        },
        () => {},
      );
    };
    for (const type of events) document.addEventListener(type, unlock, { capture: true, passive: true });
    return () => {
      for (const type of events) document.removeEventListener(type, unlock, { capture: true });
    };
  }, [mode, src]);

  // Stills stay up until the video takes over, so switching never flashes.
  const framesOn = mode === "frames" || shown === "frames";

  return (
    <div ref={ref} className={`loop-video ${className ?? ""}`} style={style} role="img" aria-label={clip.alt}>
      <img src={clip.poster} alt="" aria-hidden className="loop-video-media" draggable={false} onLoad={onReady} onError={onReady} />
      <video
        ref={videoRef}
        className="loop-video-media"
        src={src}
        poster={clip.poster}
        muted
        loop
        playsInline
        preload="auto"
        controls={false}
        disablePictureInPicture
        disableRemotePlayback
        tabIndex={-1}
        aria-hidden
        onError={() => {
          if (src?.startsWith("blob:")) setSrc(clip.src);
          else if (src) setMode("frames");
        }}
      />
      {framesOn && <FrameLoop clip={clip} active={active} onShown={framesShown} />}
    </div>
  );
});

export default LoopVideo;
