// The layout of a lens (a neighbourhood, a loop, a path, a filter: LensPanel.tsx): the two-phase
// layout (twoPhase.ts) of the lens's variables, in the layout workers, with the variable the lens is
// about kept central.
import type { Point, Variable } from "../doc/types";
import { autoLayout } from "./autolayout";

/** Positions (centres, from the drawing's top-left) of the lens's variables `ids` and of clouds for
 *  pipe ends outside it; `focus`: what the lens is about (a neighbourhood's variable, a path's ends). */
export async function lensLayout(ids: string[], vars: Map<string, Variable>, focus: string[] = []): Promise<{ positions: Map<string, Point>; w: number; h: number }> {
  return autoLayout(ids, vars, { focus: focus.filter((id) => ids.includes(id)), compare: true });
}
