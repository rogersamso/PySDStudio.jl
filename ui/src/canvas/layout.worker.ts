// Web worker: the two-phase automatic layout off the page's thread (autolayout.ts posts {id, graph, opts}).
import ELK from "elkjs/lib/elk.bundled.js";
import type { ELK as ElkApi } from "elkjs/lib/elk-api";
import { twoPhaseLayout, type LGraph, type LOptions } from "./twoPhase";

const elk = new ELK() as ElkApi;
// (set after the imports: ELK's bundle claims `onmessage` when it is loaded in a worker)
self.onmessage = (e: MessageEvent<{ id: number; graph: LGraph; opts?: LOptions }>) => {
  twoPhaseLayout(e.data.graph, elk, e.data.opts).then(
    (result) => self.postMessage({ id: e.data.id, result }),
    (err) => self.postMessage({ id: e.data.id, error: String(err) }),
  );
};
