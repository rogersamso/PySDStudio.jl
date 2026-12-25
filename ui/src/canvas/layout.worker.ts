// Web worker: the automatic layout off the page's thread (autolayout.ts posts {id, graph, opts}): the
// two-phase layout, or a loop's circle (layoutJob.ts).
import ELK from "elkjs/lib/elk.bundled.js";
import type { ELK as ElkApi } from "elkjs/lib/elk-api";
import { runLayout } from "./layoutJob";
import type { LGraph, LOptions } from "./twoPhase";

const elk = new ELK() as ElkApi;
// (set after the imports: ELK's bundle claims `onmessage` when it is loaded in a worker)
self.onmessage = (e: MessageEvent<{ id: number; graph: LGraph; opts?: LOptions }>) => {
  runLayout(e.data.graph, elk, e.data.opts).then(
    (result) => self.postMessage({ id: e.data.id, result }),
    (err) => self.postMessage({ id: e.data.id, error: String(err) }),
  );
};
