// Parameters on the map: shown, faded or hidden (a view setting, not part of the model), and
// "Tuck parameters": each one moved close beside the variable that uses it.
import type { NodeLayout, Point, Project, Variable } from "../doc/types";
import { extraWidth, nodeSize, type Rect } from "./geometry";
import { cloudKey, flowEnds, regionOf } from "./model";

export type ParamView = "shown" | "faded" | "hidden";
export const PARAM_VIEW_KEY = "pysdstudio-params";

export function parseParamView(s: string | null | undefined): ParamView {
  return s === "faded" || s === "hidden" ? s : "shown";
}

/** A parameter: a constant of the model (its own kind), drawn as a small pill. */
export const isParameter = (v: Variable | undefined): boolean => v?.kind === "parameter";

/** The variables that use `id` in their equations (parameters among them left out). */
export function usersOf(id: string, vars: Map<string, Variable>): Variable[] {
  const out: Variable[] = [];
  for (const w of vars.values()) if (w.id !== id && !isParameter(w) && w.deps?.includes(id)) out.push(w);
  return out.sort((a, b) => a.id.localeCompare(b.id));
}

const overlap = (a: Rect, b: Rect, gap: number) =>
  Math.abs(a.x - b.x) < (a.w + b.w) / 2 + gap && Math.abs(a.y - b.y) < (a.h + b.h) / 2 + gap;

/** New positions for the parameters among `ids` (every parameter when omitted): each one beside the
 *  first variable of its own region that uses it, on the side away from that variable's other
 *  neighbours, clear of every other symbol, pipe and cloud of the region. Parameters used by nothing in their region
 *  stay where they are. */
export function tuckParameters(p: Project, vars: Map<string, Variable>, pos: (id: string) => Point | undefined,
  ids?: Iterable<string>): Record<string, NodeLayout> {
  const L = p.layout;
  const wanted = ids ? new Set(ids) : null;
  const region = (v: Variable) => regionOf(v, L);
  const size = (v: Variable) => { const s = nodeSize(v, L.nodes[v.id]); return { w: s.w + extraWidth(v), h: s.h }; };
  const rect = (v: Variable, q: Point): Rect => ({ x: q.x, y: q.y, ...size(v) });
  const params = [...vars.values()].filter((v) => isParameter(v) && (!wanted || wanted.has(v.id)) && pos(v.id))
    .sort((a, b) => a.id.localeCompare(b.id));
  const moving = new Set(params.map((v) => v.id));
  // the region's symbols that stay put, then the parameters as they are placed
  const placed = new Map<string, Rect[]>();
  for (const v of vars.values()) {
    const q = pos(v.id);
    if (!q || moving.has(v.id)) continue;
    const r = region(v);
    let xs = placed.get(r);
    if (!xs) placed.set(r, (xs = []));
    xs.push(rect(v, q));
  }
  // pipes (each stretch as a box) and their clouds are in the way too
  const add = (r: string, x: Rect) => { let xs = placed.get(r); if (!xs) placed.set(r, (xs = [])); xs.push(x); };
  for (const [f, e] of flowEnds(vars.values())) {
    const valve = pos(f), fv = vars.get(f);
    if (!valve || !fv) continue;
    const r = region(fv);
    const endAt = (end: "source" | "sink") => { const id = e[end]; return id ? pos(id) : L.clouds[cloudKey(f, end)]; };
    for (const end of ["source", "sink"] as const) {
      const c = !e[end] ? L.clouds[cloudKey(f, end)] : undefined;
      if (c) add(r, { x: c.x, y: c.y, w: 40, h: 40 });
    }
    const a = endAt("source"), b = endAt("sink");
    const pts = L.flows[f]?.points ?? [a, valve, b].filter((q): q is Point => !!q);
    for (let i = 0; i + 1 < pts.length; i++) {
      const p0 = pts[i], p1 = pts[i + 1];
      add(r, { x: (p0.x + p1.x) / 2, y: (p0.y + p1.y) / 2, w: Math.abs(p1.x - p0.x) + 14, h: Math.abs(p1.y - p0.y) + 14 });
    }
  }
  const out: Record<string, NodeLayout> = {};
  for (const prm of params) {
    const r = region(prm);
    const user = usersOf(prm.id, vars).find((u) => region(u) === r && pos(u.id));
    if (!user) continue;
    const u = rect(user, pos(user.id)!);
    const me = size(prm);
    // away from the user's other neighbours (what it uses and what uses it, parameters left out)
    let ax = 0, ay = 0;
    const around = [...(user.deps ?? []), ...[...vars.values()].filter((w) => w.deps?.includes(user.id)).map((w) => w.id)];
    for (const id of around) {
      if (id === prm.id || isParameter(vars.get(id))) continue;
      const q = pos(id);
      if (q) { const l = Math.hypot(q.x - u.x, q.y - u.y) || 1; ax -= (q.x - u.x) / l; ay -= (q.y - u.y) / l; }
    }
    if (!ax && !ay) ay = -1;                                  // nothing around: above it
    const dirs: Point[] = [];
    for (let k = 0; k < 8; k++) { const a = (k * Math.PI) / 4; dirs.push({ x: Math.cos(a), y: Math.sin(a) }); }
    dirs.sort((a, b) => (b.x * ax + b.y * ay) - (a.x * ax + a.y * ay));
    const others = placed.get(r) ?? [];
    let best: Rect | null = null;
    for (let ring = 0; ring < 6 && !best; ring++) {
      for (const d of dirs) {
        // just off the user's box along d, one ring further each time round
        const gx = (u.w + me.w) / 2 + 24 + ring * 40, gy = (u.h + me.h) / 2 + 20 + ring * 30;
        const s = Math.min(Math.abs(d.x) > 1e-9 ? gx / Math.abs(d.x) : Infinity, Math.abs(d.y) > 1e-9 ? gy / Math.abs(d.y) : Infinity);
        const c: Rect = { x: Math.round(u.x + d.x * s), y: Math.round(u.y + d.y * s), ...me };
        if (!others.some((o) => overlap(c, o, 8))) { best = c; break; }
      }
    }
    if (!best) continue;
    others.push(best);
    placed.set(r, others);
    out[prm.id] = { ...(L.nodes[prm.id] ?? {}), x: best.x, y: best.y };
  }
  return out;
}

/** The parameters "Tuck parameters" moves for a selection: those of a selected region, or the
 *  selected parameters and those the selected variables use; every parameter (undefined) when
 *  nothing is selected. */
export function tuckScope(selection: string[], vars: Map<string, Variable>, regionOfVar: Map<string, string>): string[] | undefined {
  const region = selection.find((s) => s.startsWith("region:"))?.slice("region:".length);
  if (region) return [...vars.values()].filter((v) => isParameter(v) && regionOfVar.get(v.id) === region).map((v) => v.id);
  const ids = selection.filter((id) => vars.has(id));
  if (!ids.length) return undefined;
  const out = new Set<string>();
  for (const id of ids) {
    const v = vars.get(id)!;
    if (isParameter(v)) out.add(id);
    else for (const d of v.deps ?? []) if (isParameter(vars.get(d))) out.add(d);
  }
  return [...out];
}
