// Web worker: overlap removal off the page's thread (tidyOverlaps.ts posts {boxes, gap}).
import { removeOverlaps, type OBox } from "./overlaps";

self.onmessage = (e: MessageEvent<{ boxes: OBox[]; gap: number }>) => {
  self.postMessage([...removeOverlaps(e.data.boxes, e.data.gap)]);
};
