import mantaVideo from "@/assets/products/manta-shell-jacket/loop.mp4";
import mantaFrames from "@/assets/products/manta-shell-jacket/loop-frames.bin?url";
import mantaPoster from "@/assets/products/manta-shell-jacket/loop-poster.jpg";

/** A silent, seamlessly looping clip shown as one of a product's gallery slides. */
export interface LoopClip {
  /** MP4 with no audio track at all, so phones let it play by itself. */
  src: string;
  /** The same loop as WebP stills back to back, for phones that won't play video by themselves. */
  frames: string;
  /** Stills per second. */
  fps: number;
  /** The stills are the first half of a loop that plays forward and then back. */
  bounce: boolean;
  /** The loop's first frame, shown until it moves. */
  poster: string;
  width: number;
  height: number;
  alt: string;
}

export interface ProductVideo extends LoopClip {
  /** Its place in the gallery, from 0: after the photos if there are fewer. */
  at: number;
}

/**
 * Videos by product id (handles can be changed in the dashboard; ids can't).
 *
 * Manta Shell Jacket: a slow push in to the back of the jacket and out again, stabilised, playing
 * forward then back so it loops with no join (made from MVI_9536.mp4, frames 150–292).
 */
const PRODUCT_VIDEOS: Record<string, ProductVideo> = {
  "c11012a2-774d-4598-80a7-22f73586a61b": {
    src: mantaVideo,
    frames: mantaFrames,
    fps: 25,
    bounce: true,
    poster: mantaPoster,
    width: 720,
    height: 1280,
    alt: "The Manta Shell Jacket, worn, from the back",
    at: 2,
  },
};

export const productVideo = (productId: string | undefined): ProductVideo | null =>
  (productId && PRODUCT_VIDEOS[productId]) || null;

export type GallerySlide<T> = { kind: "image"; image: T } | { kind: "video"; video: ProductVideo };

/** A product's gallery: its photos, with its video (if it has one) slotted in at its place. */
export function gallerySlides<T>(images: T[], video: ProductVideo | null): GallerySlide<T>[] {
  const slides: GallerySlide<T>[] = images.map((image) => ({ kind: "image", image }));
  if (video) slides.splice(Math.min(Math.max(0, video.at), slides.length), 0, { kind: "video", video });
  return slides;
}
