// What a layout worker runs (layout.worker.ts), and the page under tests: the circular drawing of a
// feedback loop (loopLayout.ts) when the options name a loop, else the two-phase layout.
import type { ELK } from "elkjs/lib/elk-api";
import { loopLayout } from "./loopLayout";
import { twoPhaseLayout, type LGraph, type LOptions, type LResult } from "./twoPhase";

/** Lay out `g` with `opts` (see LOptions). A loop with fewer than two of its variables in the
 *  graph is drawn by the two-phase layout. */
export async function runLayout(g: LGraph, elk: ELK, opts: LOptions = {}): Promise<LResult> {
  const ids = new Set(g.nodes.map((n) => n.id));
  if (opts.loop && opts.loop.filter((id) => ids.has(id)).length >= 2) return loopLayout(g, opts.loop);
  return twoPhaseLayout(g, elk, opts);
}
