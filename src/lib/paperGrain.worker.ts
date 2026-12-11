// Makes the paper grain off the main thread, so the page never stutters while it's drawn.
import { paperGrainPixels } from "./paperGrain";

self.onmessage = (e: MessageEvent<{ size: number; dpr: number }>) => {
  const px = paperGrainPixels(e.data.size, e.data.dpr);
  (self as unknown as Worker).postMessage(px, [px.buffer]);
};
