// Results panel state: local to this tab (run names, compare set, slider values, picks).
// `reduce` is pure (tested); `useResults` is the zustand store around it.
import { create } from "zustand";
import type { RunRecord } from "../doc/types";

export interface ResultsState {
  open: boolean;
  height: number;
  leftWidth: number;                        // the runs list's width, px (dragged)
  rightWidth: number;                       // the variables and sliders column's width, px (dragged)
  view: "plot" | "table";
  side: "variables" | "sliders";
  localNames: Record<string, string>;       // run id → name typed here
  compare: string[];                        // run ids overlaid with the active run
  followSelection: boolean;                 // variable picks follow the canvas selection
  followOff: boolean;                       // the user unticked "follow canvas" (picks alone don't)
  picked: string[];                         // variable ids picked by hand
  elements: Record<string, string[]>;       // "varId|dim" → chosen elements (absent = all)
  sliderValues: Record<string, number>;     // parameter id → value
  live: boolean;                            // slider changes start runs
  sliderRun: string | null;                 // last run started by the sliders (replaced by the next)
  kept: string[];                           // slider runs the user kept (renamed or pinned)
  myRuns: string[];                         // runs started from this tab (RunButton, sliders)
  dismissedError: string | null;            // run id whose error popover was closed
}

export type Action =
  | { type: "toggleOpen" } | { type: "setHeight"; height: number }
  | { type: "setWidth"; side: "left" | "right"; width: number | null }   // null: back to the default
  | { type: "setView"; view: ResultsState["view"] } | { type: "setSide"; side: ResultsState["side"] }
  | { type: "rename"; id: string; name: string }
  | { type: "toggleCompare"; id: string }
  | { type: "runDeleted"; id: string }
  | { type: "follow"; on: boolean }
  | { type: "canvasSelected" }
  | { type: "pick"; ids: string[] }
  | { type: "togglePick"; id: string; current: string[] }
  | { type: "setElements"; key: string; elements: string[] | null }
  | { type: "slider"; id: string; value: number }
  | { type: "resetSliders" }
  | { type: "setLive"; live: boolean }
  | { type: "started"; id: string; bySlider: boolean }
  | { type: "keep"; id: string }
  | { type: "dismissError"; id: string }
  | { type: "modelChanged" };

/** The side columns' limits when dragged, px (the plot keeps the rest). */
export const MIN_SIDE = 150, MAX_SIDE = 900;

export const initialResults: ResultsState = {
  open: true, height: 300, leftWidth: 250, rightWidth: 270, view: "plot", side: "variables", localNames: {}, compare: [], followSelection: true, followOff: false,
  picked: [], elements: {}, sliderValues: {}, live: true, sliderRun: null, kept: [], myRuns: [], dismissedError: null,
};

export function reduce(s: ResultsState, a: Action): ResultsState {
  switch (a.type) {
    case "toggleOpen": return { ...s, open: !s.open };
    case "setHeight": return { ...s, height: Math.max(140, Math.min(900, Math.round(a.height))) };
    case "setWidth": {
      const key = a.side === "left" ? "leftWidth" : "rightWidth";
      const width = a.width === null ? initialResults[key] : Math.max(MIN_SIDE, Math.min(MAX_SIDE, Math.round(a.width)));
      return { ...s, [key]: width };
    }
    case "setView": return { ...s, view: a.view };
    case "setSide": return { ...s, side: a.side };
    case "rename": {
      const kept = s.sliderRun === a.id && !s.kept.includes(a.id) ? [...s.kept, a.id] : s.kept;
      return { ...s, localNames: { ...s.localNames, [a.id]: a.name }, kept, sliderRun: s.sliderRun === a.id ? null : s.sliderRun };
    }
    case "toggleCompare":
      return { ...s, compare: s.compare.includes(a.id) ? s.compare.filter((x) => x !== a.id) : [...s.compare, a.id] };
    case "runDeleted": {
      const { [a.id]: _gone, ...localNames } = s.localNames;
      return { ...s, localNames, compare: s.compare.filter((x) => x !== a.id), kept: s.kept.filter((x) => x !== a.id),
        myRuns: s.myRuns.filter((x) => x !== a.id), sliderRun: s.sliderRun === a.id ? null : s.sliderRun };
    }
    case "follow": return { ...s, followSelection: a.on, followOff: !a.on };
    // a new selection on the map: the plot shows it, even after hand picks, unless the user
    // switched "follow canvas" off on purpose
    case "canvasSelected": return s.followOff || s.followSelection ? s : { ...s, followSelection: true };
    case "pick": return { ...s, picked: [...new Set(a.ids)], followSelection: false };
    case "togglePick": {
      const base = a.current;
      const picked = base.includes(a.id) ? base.filter((x) => x !== a.id) : [...base, a.id];
      return { ...s, picked, followSelection: false };
    }
    case "setElements": {
      const elements = { ...s.elements };
      if (a.elements === null) delete elements[a.key];
      else elements[a.key] = a.elements;
      return { ...s, elements };
    }
    case "slider": return { ...s, sliderValues: { ...s.sliderValues, [a.id]: a.value } };
    case "resetSliders": return { ...s, sliderValues: {} };
    case "setLive": return { ...s, live: a.live };
    case "started":
      return { ...s, myRuns: [...s.myRuns, a.id], sliderRun: a.bySlider ? a.id : s.sliderRun, dismissedError: null };
    case "keep":
      return { ...s, kept: s.kept.includes(a.id) ? s.kept : [...s.kept, a.id], sliderRun: s.sliderRun === a.id ? null : s.sliderRun };
    case "dismissError": return { ...s, dismissedError: a.id };
    // another model (or the same one opened again): its runs are gone, so are their names, the
    // compared runs and the slider settings; the panel's own layout (open, height, tabs) stays
    case "modelChanged":
      return { ...s, localNames: {}, compare: [], picked: [], followSelection: true, followOff: false, elements: {}, sliderValues: {}, sliderRun: null, kept: [], myRuns: [], dismissedError: null };
  }
}

/** The slider run a new slider run should replace (null: none, or it was kept). */
export function runToReplace(s: ResultsState): string | null {
  return s.sliderRun && !s.kept.includes(s.sliderRun) ? s.sliderRun : null;
}

/** Overall run status for the Run button: busy while any run is queued/running;
 *  the error of the latest run started here (or by anyone) if it failed and wasn't dismissed. */
export function runButtonState(runs: RunRecord[], s: Pick<ResultsState, "myRuns" | "dismissedError">):
  { busy: boolean; error: { id: string; name: string; text: string } | null } {
  const busy = runs.some((r) => r.status === "queued" || r.status === "running");
  const mine = runs.filter((r) => s.myRuns.includes(r.id));
  const last = (mine.length ? mine : runs).at(-1);
  const error = last && last.status === "error" && last.id !== s.dismissedError
    ? { id: last.id, name: last.name, text: last.error ?? "the run failed" } : null;
  return { busy, error };
}

/** The id of the newest finished run, if it's newer than `since` (by createdAt order in `runs`). */
export function newestDone(runs: RunRecord[]): string | null {
  for (let i = runs.length - 1; i >= 0; i--) if (runs[i].status === "done") return runs[i].id;
  return null;
}

/** The panel's height at start: 300 px, less on a short window (a projector at a large zoom, a
 *  tablet), so the map keeps at least about half of the screen. */
export function startHeight(windowHeight: number): number {
  return Math.max(220, Math.min(300, Math.round(windowHeight * 0.32)));
}

export const useResults = create<ResultsState & { dispatch: (a: Action) => void }>((set) => ({
  ...initialResults,
  height: startHeight(typeof window !== "undefined" ? window.innerHeight : 1000),
  dispatch: (a) => set((s) => reduce(s, a)),
}));
