// "Tidy overlaps": move overlapping variables (and clouds) apart with the least movement, keeping
// the author's layout (overlaps.ts does the geometry, in a web worker). Offered for a selection or
// a region, and run once after an import whose diagram has overlaps. A hand-made layout is never
// changed unless asked.
import type { Op, Point, Project, Variable } from "../doc/types";
import { useProject } from "../store/project";
import { defaultCloud, REGION_PAD, REGION_TITLE, varRect } from "./build";
import { bounds, CLOUD, labelWidth } from "./geometry";
import { cloudKey, flowEnds, regionOf } from "./model";
import { displacement, OVERLAP_GAP, overlappingPairs, removeOverlaps, type OBox, type OPoint } from "./overlaps";

type LayoutSet = Extract<Op, { op: "layout" }>["set"];

/** Which boxes may move: all of them (after an import), a region's, or some variables'. */
export type OverlapScope = { all: true } | { region: string } | { ids: string[] };

const CLOUD_PREFIX = "cloud:";
const NUMBER = /^[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?$/;

/** Extra width of a pill that shows more than its name (nodes.tsx): a numeric parameter's value
 *  and unit, the dimensions tag, the badges of memory operators (smaller type than the name). */
export function extraWidth(v: Variable): number {
  if (v.kind === "stock") return 0;                  // inside the tank
  let w = 0;
  const value = v.kind === "parameter" ? v.value?.trim() : undefined;
  if (value && NUMBER.test(value)) w += labelWidth(value + (v.unit ? " " + v.unit : "")) * 0.85 + 6;
  if (v.dims.length) w += labelWidth(v.dims.join("×")) * 0.8 + 14;
  const ops = Array.isArray(v.extra?.operators) ? v.extra.operators.filter((o) => typeof o === "string") : [];
  for (const o of ops) w += labelWidth(o) * 0.75 + 14;
  return Math.round(w);
}

/** The boxes of a project's placed variables and clouds, grouped by region. Out of `scope`: left
 *  out when in another region, fixed (an obstacle) in the regions of the chosen variables. */
export function overlapBoxes(p: Project, vars: Map<string, Variable>, scope: OverlapScope): OBox[] {
  const L = p.layout;
  const boxes: OBox[] = [];
  const pos = (id: string): Point | undefined => L.nodes[id];
  const chosen = "ids" in scope ? new Set(scope.ids) : null;
  const add = (b: OBox, moves: boolean) => boxes.push(moves ? b : { ...b, fixed: true });
  for (const v of vars.values()) {
    const at = pos(v.id);
    if (!at) continue;
    const group = regionOf(v, L);
    const r = varRect(v, at, L);
    add({ id: v.id, x: r.x, y: r.y, w: r.w + extraWidth(v), h: r.h, group }, chosen ? chosen.has(v.id) : true);
  }
  for (const [f, e] of flowEnds(vars.values())) {
    const valve = pos(f);
    const fv = vars.get(f);
    if (!valve || !fv) continue;
    for (const end of ["source", "sink"] as const) {
      if (e[end]) continue;
      const other = end === "source" ? e.sink : e.source;
      const key = cloudKey(f, end);
      const c = L.clouds[key] ?? defaultCloud(valve, other ? pos(other) : undefined, end);
      add({ id: CLOUD_PREFIX + key, x: c.x, y: c.y, ...CLOUD, group: regionOf(fv, L) }, chosen ? chosen.has(f) : true);
    }
  }
  if ("region" in scope) return boxes.filter((b) => b.group === scope.region);
  if (chosen) {
    const groups = new Set(boxes.filter((b) => !b.fixed).map((b) => b.group));
    return boxes.filter((b) => groups.has(b.group));
  }
  return boxes;
}

/** How many pairs of boxes overlap (no gap: touching is fine). */
export const countOverlaps = (boxes: OBox[]) => overlappingPairs(boxes, 0).length;

const shift = (q: Point, d: Point | undefined) => (d ? { x: q.x + d.x, y: q.y + d.y } : q);

/**
 * The layout operation's `set` for the new centres `moves`: the variables and clouds moved; a
 * stored pipe follows its ends (first point with the source, last with the sink, the rest with the
 * valve); a stored region grows to hold its members again.
 */
export function planFromMoves(p: Project, vars: Map<string, Variable>, moves: Map<string, OPoint>): LayoutSet {
  const L = p.layout;
  const nodes: NonNullable<LayoutSet["nodes"]> = {};
  const clouds: NonNullable<LayoutSet["clouds"]> = {};
  const delta = new Map<string, Point>();
  for (const [id, q] of moves) {
    if (id.startsWith(CLOUD_PREFIX)) {
      const key = id.slice(CLOUD_PREFIX.length);
      clouds[key] = q;
      const old = L.clouds[key];
      if (old) delta.set(id, { x: q.x - old.x, y: q.y - old.y });
    } else if (L.nodes[id]) {
      nodes[id] = { ...L.nodes[id], x: q.x, y: q.y };
      delta.set(id, { x: q.x - L.nodes[id].x, y: q.y - L.nodes[id].y });
    }
  }
  const set: LayoutSet = { nodes, clouds };
  // pipes with stored points
  const flows: NonNullable<LayoutSet["flows"]> = {};
  for (const [f, e] of flowEnds(vars.values())) {
    const pipe = L.flows[f];
    if (!pipe?.points.length) continue;
    const dSource = delta.get(e.source ?? CLOUD_PREFIX + cloudKey(f, "source"));
    const dSink = delta.get(e.sink ?? CLOUD_PREFIX + cloudKey(f, "sink"));
    const dValve = delta.get(f);
    if (!dSource && !dSink && !dValve) continue;
    const n = pipe.points.length;
    flows[f] = { points: pipe.points.map((q, i) => shift(q, i === 0 ? dSource : i === n - 1 ? dSink : dValve)) };
  }
  if (Object.keys(flows).length) set.flows = flows;
  // stored regions: grow to hold the members that moved (a box drawn smaller than its symbols, as an
  // imported sketch's, is left as it is otherwise)
  const regions: NonNullable<LayoutSet["regions"]> = {};
  const movedIn = new Map<string, ReturnType<typeof varRect>[]>();
  for (const [id, q] of Object.entries(nodes)) {
    const v = vars.get(id);
    const key = v && regionOf(v, L);
    if (!v || !key || !L.regions[key] || !q) continue;
    const m = movedIn.get(key) ?? [];
    m.push(varRect(v, q, L));
    movedIn.set(key, m);
  }
  for (const [key, ms] of movedIn) {
    const b = bounds(ms)!;
    const r = L.regions[key];
    const need = { x: b.x - REGION_PAD, y: b.y - REGION_PAD - REGION_TITLE, x1: b.x + b.w + REGION_PAD, y1: b.y + b.h + REGION_PAD };
    if (need.x >= r.x && need.y >= r.y && need.x1 <= r.x + r.w && need.y1 <= r.y + r.h) continue;
    const x = Math.min(r.x, need.x), y = Math.min(r.y, need.y);
    regions[key] = { ...r, x: Math.round(x), y: Math.round(y),
      w: Math.round(Math.max(r.x + r.w, need.x1) - x), h: Math.round(Math.max(r.y + r.h, need.y1) - y) };
  }
  if (Object.keys(regions).length) set.regions = regions;
  return set;
}

// ---- the solver, in a web worker when the browser has them ----------------------------------------

let worker: Worker | null = null;

/** New centres for the boxes (see removeOverlaps), computed off the page's thread when possible. */
export async function solveOverlaps(boxes: OBox[], gap = OVERLAP_GAP): Promise<Map<string, OPoint>> {
  const inBrowser = typeof Worker !== "undefined" && typeof window !== "undefined" && !import.meta.env.VITEST;
  if (!inBrowser) return removeOverlaps(boxes, gap);
  worker ??= new Worker(new URL("./overlaps.worker.ts", import.meta.url), { type: "module" });
  const w = worker;
  return new Promise((resolve, reject) => {
    w.onmessage = (e: MessageEvent<[string, OPoint][]>) => resolve(new Map(e.data));
    w.onerror = (e) => { worker = null; reject(new Error(e.message)); };
    w.postMessage({ boxes, gap });
  });
}

export interface TidyResult { moved: number; overlaps: number; distance: number }

/**
 * Remove the overlaps in `scope`: one layout operation (undoable), nothing when there are none.
 * Returns how many variables and clouds moved, how many overlapping pairs there were and how far
 * they moved in all.
 */
export async function tidyOverlaps(p: Project, vars: Map<string, Variable>, scope: OverlapScope): Promise<TidyResult> {
  const boxes = overlapBoxes(p, vars, scope);
  const overlaps = countOverlaps(boxes);
  if (!overlaps) return { moved: 0, overlaps, distance: 0 };
  const moves = await solveOverlaps(boxes);
  if (!moves.size) return { moved: 0, overlaps, distance: 0 };
  const set = planFromMoves(p, vars, moves);
  await useProject.getState().send([{ op: "layout", set }]);
  return { moved: moves.size, overlaps, distance: Math.round(displacement(boxes, moves)) };
}

/** The scope a selection asks for: its region, or its variables. Null: nothing to tidy. */
export function scopeOf(selection: string[], vars: Map<string, Variable>): OverlapScope | null {
  const region = selection.find((s) => s.startsWith("region:"));
  if (region) return { region: region.slice("region:".length) };
  const ids = selection.filter((id) => vars.has(id));
  return ids.length ? { ids } : null;
}
