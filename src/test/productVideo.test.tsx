import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { bounceFrameAt } from "@/lib/frames";
import { gallerySlides, productVideo, type ProductVideo } from "@/lib/productVideos";
import LoopVideo from "@/components/LoopVideo";

const MANTA_ID = "c11012a2-774d-4598-80a7-22f73586a61b";

vi.mock("@/components/Navbar", () => ({ Navbar: () => null }));
vi.mock("@/components/RestockReminder", () => ({ default: () => null }));
vi.mock("@/lib/products", () => ({
  getProducts: async () => [
    {
      node: {
        id: MANTA_ID,
        handle: "manta-shell-jacket",
        title: "Manta Shell Jacket",
        description: "",
        descriptionHtml: "",
        priceRange: { minVariantPrice: { amount: "180", currencyCode: "AUD" } },
        images: {
          edges: [
            { node: { url: "https://example.com/front.png", altText: "front" } },
            { node: { url: "https://example.com/back.png", altText: "back" } },
          ],
        },
        variants: { edges: [] },
        options: [],
      },
    },
  ],
}));

// jsdom has no media playback or object URLs: stand them in.
let playAnswer: () => Promise<void>;
const play = vi.fn(() => playAnswer());
const pause = vi.fn();
beforeEach(() => {
  playAnswer = () => Promise.resolve();
  play.mockClear();
  pause.mockClear();
  vi.spyOn(HTMLMediaElement.prototype, "play").mockImplementation(play);
  vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(pause);
  // No canvas drawing in jsdom: the stills' canvas is there, it just draws nothing.
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  Object.defineProperty(URL, "createObjectURL", { configurable: true, value: () => "blob:loop" });
  vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response(new Blob(["mp4"], { type: "video/mp4" })));
});
afterEach(() => {
  cleanup(); // unmount (which pauses the video) while the stand-ins are still in place
  vi.restoreAllMocks();
});

describe("a loop that plays forward then back", () => {
  it("runs its stills 0 … last … 1 and round again", () => {
    const seq = Array.from({ length: 10 }, (_, i) => bounceFrameAt(i * 40, 25, 4)); // one still every 40ms at 25 a second
    expect(seq).toEqual([0, 1, 2, 3, 2, 1, 0, 1, 2, 3]);
  });
  it("follows the clock, skipping rather than slowing", () => {
    expect(bounceFrameAt(1000, 25, 143)).toBe(25);
    // Still 142 is the far end (5.68s in); half way through the 10th still after it, it's 10 back.
    expect(bounceFrameAt(((142 + 10.5) / 25) * 1000, 25, 143)).toBe(142 - 10);
  });
  it("copes with one still or none", () => {
    expect(bounceFrameAt(5000, 25, 1)).toBe(0);
    expect(bounceFrameAt(5000, 25, 0)).toBe(0);
  });
});

describe("the gallery's slides", () => {
  const video = { at: 2 } as ProductVideo;
  it("put the video third, after two photos", () => {
    expect(gallerySlides(["a", "b", "c", "d"], video).map((s) => (s.kind === "image" ? s.image : "video"))).toEqual(["a", "b", "video", "c", "d"]);
  });
  it("put it last when there are fewer photos, and leave a gallery without one alone", () => {
    expect(gallerySlides(["a"], video).map((s) => s.kind)).toEqual(["image", "video"]);
    expect(gallerySlides(["a", "b"], null).map((s) => s.kind)).toEqual(["image", "image"]);
  });
  it("give the Manta Shell Jacket its loop as the third slide, by product id", () => {
    const manta = productVideo(MANTA_ID);
    expect(manta).toMatchObject({ at: 2, fps: 25, bounce: true, width: 720, height: 1280 });
    expect(productVideo("another-product")).toBeNull();
    expect(productVideo(undefined)).toBeNull();
  });
});

describe("the looping video", () => {
  const clip = productVideo(MANTA_ID)!;
  const settle = () => act(() => new Promise((r) => setTimeout(r, 250)));

  it("has nothing on it: muted, looping, inline, no controls, no picture-in-picture or cast button", async () => {
    const { container } = render(<LoopVideo clip={clip} active />);
    const video = container.querySelector("video")!;
    expect(video.hasAttribute("controls")).toBe(false);
    expect(video.muted).toBe(true);
    expect(video.loop).toBe(true);
    expect(video.hasAttribute("playsinline")).toBe(true);
    expect(video.hasAttribute("disablepictureinpicture")).toBe(true);
    expect(video.hasAttribute("disableremoteplayback")).toBe(true);
    expect(screen.getByRole("img", { name: clip.alt })).toBeInTheDocument();
    await settle();
  });

  it("downloads once the page has loaded, then plays from memory", async () => {
    const { container } = render(<LoopVideo clip={clip} active />);
    await waitFor(() => expect(container.querySelector("video")!.getAttribute("src")).toBe("blob:loop"));
    await waitFor(() => expect(play).toHaveBeenCalled());
    expect(container.querySelector("canvas")).toBeNull();
  });

  it("asks early but rests while its slide isn't showing, and plays when it is", async () => {
    const view = render(<LoopVideo clip={clip} active={false} />);
    await waitFor(() => expect(play).toHaveBeenCalledTimes(1)); // the early question
    await waitFor(() => expect(pause).toHaveBeenCalled()); // …then it rests
    play.mockClear();
    view.rerender(<LoopVideo clip={clip} active />);
    await waitFor(() => expect(play).toHaveBeenCalled());
  });

  it("shows the loop as stills when the phone won't play video by itself, never a play button", async () => {
    playAnswer = () => Promise.reject(new DOMException("needs a tap", "NotAllowedError"));
    const { container } = render(<LoopVideo clip={clip} active />);
    await waitFor(() => expect(container.querySelector("canvas")).not.toBeNull());
    expect(container.querySelector("video")!.hasAttribute("controls")).toBe(false);
    // The first tap anywhere asks again; once it's allowed, the real video takes over.
    playAnswer = () => Promise.resolve();
    play.mockClear();
    fireEvent.click(document.body);
    await waitFor(() => expect(play).toHaveBeenCalled());
  });
});

describe("the Manta Shell Jacket's page", () => {
  it("has three slides, and the third is the looping video", async () => {
    const { default: ProductDetail } = await import("@/pages/ProductDetail");
    const { container } = render(
      <MemoryRouter initialEntries={["/product/manta-shell-jacket"]}>
        <Routes>
          <Route path="/product/:handle" element={<ProductDetail />} />
        </Routes>
      </MemoryRouter>,
    );
    const front = await screen.findByAltText("front");
    expect(front).toBeInTheDocument();
    const loop = screen.getByRole("img", { name: /Manta Shell Jacket, worn/ });
    expect(loop).toHaveClass("hidden"); // there, ready, but not on show
    const dots = container.querySelectorAll(".rounded-full.w-1.h-1");
    expect(dots).toHaveLength(3);

    fireEvent.keyDown(window, { key: "ArrowRight" });
    expect(await screen.findByAltText("back")).toBeInTheDocument();
    fireEvent.keyDown(window, { key: "ArrowRight" });
    await waitFor(() => expect(screen.getByRole("img", { name: /Manta Shell Jacket, worn/ })).not.toHaveClass("hidden"));
    expect(screen.queryByAltText("back")).toBeNull();
    expect(screen.queryByAltText("front")).toBeNull();

    // And round again to the first photo.
    fireEvent.keyDown(window, { key: "ArrowRight" });
    expect(await screen.findByAltText("front")).toBeInTheDocument();
    expect(screen.getByRole("img", { name: /Manta Shell Jacket, worn/ })).toHaveClass("hidden");
  });
});
