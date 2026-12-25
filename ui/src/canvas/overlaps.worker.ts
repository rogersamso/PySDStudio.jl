// Web worker: overlap removal off the page's thread (tidyOverlaps.ts posts {boxes, gap, ties}).
import { removeOverlaps, type OBox, type OTie } from "./overlaps";

self.onmessage = (e: MessageEvent<{ boxes: OBox[]; gap: number; ties?: OTie[] }>) => {
  self.postMessage([...removeOverlaps(e.data.boxes, e.data.gap, e.data.ties)]);
};
