// The layout of a lens (a neighbourhood, a loop, a path, a filter: LensPanel.tsx), in the layout
// workers: the two-phase layout (twoPhase.ts) of the lens's variables with the variable the lens is
// about kept central, or, for a loop lens, the loop drawn as a circle (loopLayout.ts).
import type { Point, Variable } from "../doc/types";
import { autoLayout, type LayeredResult } from "./autolayout";

/** Positions (centres, from the drawing's top-left) of the lens's variables `ids` and of clouds for
 *  pipe ends outside it; `focus`: what the lens is about (a neighbourhood's variable, a path's ends);
 *  `loop`: a feedback loop in order, drawn as a circle (then `circle` and `bends` come back too). */
export async function lensLayout(ids: string[], vars: Map<string, Variable>, focus: string[] = [], loop?: string[]): Promise<LayeredResult & { positions: Map<string, Point> }> {
  return autoLayout(ids, vars, { focus: focus.filter((id) => ids.includes(id)), compare: true, ...(loop?.length ? { loop } : {}) });
}
