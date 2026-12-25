// Measures of a diagram's layout, for tests and for comparing layout methods: overlapping boxes,
// crossing lines, lines drawn over a name, total length of the information links, stocks level
// along their chains, pipes that bend or go round their ends.
import type { Point, Variable } from "../doc/types";
import { CLOUD, extraWidth, linkGeometry, nodeSize, pipeRoute, type Rect } from "./geometry";
import { cloudNodeId, flowEnds, infoLinksInto } from "./model";
import { overlappingPairs, type OBox } from "./overlaps";

export interface LayoutMetrics {
  /** variables and clouds measured */
  nodes: number;
  /** pairs of boxes (as drawn, with a parameter's value and the badges) that overlap */
  overlaps: number;
  /** pairs of straight lines (information links and pipe legs) that cross */
  crossings: number;
  /** lines (as for crossings) drawn over another variable's box, so over its name */
  labelOverlaps: number;
  /** sum of the information links' lengths, centre to centre, in px */
  linkLength: number;
  /** stocks joined by a flow, and how many of those pairs are level (|Δy| < 1 px) */
  chains: number;
  aligned: number;
  /** pipes drawn the long way round: back on themselves, round a stock (see pipeDetour) */
  detours: number;
  /** elbows in all the pipes, as drawn */
  bends: number;
}

/** How to see the drawing: node sizes (default: as drawn with no saved size) and a pipe's saved
 *  route (default: none, every pipe routed afresh). */
export interface MetricOptions {
  size?: (v: Variable) => { w: number; h: number };
  pipe?: (flow: string) => Point[] | undefined;
  /** the bend of an information link as drawn (linkGeometry's): a bent link is measured along its
   *  curve (in eight straight pieces) for crossings and lines over names; default: straight */
  bend?: (from: string, to: string) => number | undefined;
}

/** A link's curve (as linkGeometry draws it) in `n` straight pieces. */
export function curvePieces(from: Rect, to: Rect, bend: number, n = 8): Point[] {
  const g = linkGeometry(from, to, bend);
  const out: Point[] = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n, u = 1 - t;
    out.push({ x: u * u * g.start.x + 2 * u * t * g.control.x + t * t * g.end.x, y: u * u * g.start.y + 2 * u * t * g.control.y + t * t * g.end.y });
  }
  return out;
}

/** A pipe counts as a detour when it is this much longer than the shortest orthogonal line between
 *  its two ends. */
export const DETOUR_MIN = 20;

/** How much longer an orthogonal route is than the shortest one between its first and last points:
 *  0 for a straight pipe or one with elbows that always head the same way; more when it turns back
 *  (a pipe going round its stock, or out past its valve and back). */
export function pipeDetour(route: Point[]): number {
  if (route.length < 2) return 0;
  let l = 0;
  for (let i = 0; i + 1 < route.length; i++) l += Math.abs(route[i + 1].x - route[i].x) + Math.abs(route[i + 1].y - route[i].y);
  const a = route[0], b = route[route.length - 1];
  return l - Math.abs(b.x - a.x) - Math.abs(b.y - a.y);
}

type Seg = [Point, Point, string, string];

function cross(a: Seg, b: Seg): boolean {
  if (a[2] === b[2] || a[2] === b[3] || a[3] === b[2] || a[3] === b[3]) return false;   // meet at a node
  const d = (p: Point, q: Point, r: Point) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
  const d1 = d(b[0], b[1], a[0]), d2 = d(b[0], b[1], a[1]), d3 = d(a[0], a[1], b[0]), d4 = d(a[0], a[1], b[1]);
  return d1 * d2 < 0 && d3 * d4 < 0;
}

/** Does the segment a–b pass through the box (shrunk by 2 px, so a line along its edge doesn't count)? */
export function segmentCrossesBox(a: Point, b: Point, r: { x: number; y: number; w: number; h: number }): boolean {
  const x0 = r.x - r.w / 2 + 2, x1 = r.x + r.w / 2 - 2, y0 = r.y - r.h / 2 + 2, y1 = r.y + r.h / 2 - 2;
  if (x1 <= x0 || y1 <= y0) return false;
  // Liang–Barsky clipping of the segment against the box
  let t0 = 0, t1 = 1;
  const dx = b.x - a.x, dy = b.y - a.y;
  for (const [p, q] of [[-dx, a.x - x0], [dx, x1 - a.x], [-dy, a.y - y0], [dy, y1 - a.y]]) {
    if (p === 0) { if (q < 0) return false; continue; }
    const t = q / p;
    if (p < 0) { if (t > t1) return false; if (t > t0) t0 = t; } else { if (t < t0) return false; if (t < t1) t1 = t; }
  }
  return t1 - t0 > 1e-9;
}

/** How many (segment, box) pairs have the segment over the box, leaving out the boxes it joins. */
export function countLabelOverlaps(segs: Seg[], boxes: OBox[]): number {
  const s = boxes.map((b) => ({ b, x0: b.x - b.w / 2, x1: b.x + b.w / 2 })).sort((a, c) => a.x0 - c.x0);
  const starts = s.map((e) => e.x0);
  const maxW = Math.max(0, ...boxes.map((b) => b.w));
  const seen = new Set<string>();
  let n = 0;
  for (const g of segs) {
    const lo = Math.min(g[0].x, g[1].x) - maxW, hi = Math.max(g[0].x, g[1].x);
    // first box that may reach the segment (binary search on the left edges)
    let i = 0, j = starts.length;
    while (i < j) { const m = (i + j) >> 1; if (starts[m] < lo) i = m + 1; else j = m; }
    for (; i < s.length && s[i].x0 <= hi; i++) {
      const b = s[i].b;
      if (b.id === g[2] || b.id === g[3] || s[i].x1 < Math.min(g[0].x, g[1].x)) continue;
      // a curve in pieces counts once per box
      const key = `${g[2]}>${g[3]}|${b.id}`;
      if (!seen.has(key) && segmentCrossesBox(g[0], g[1], b)) { seen.add(key); n++; }
    }
  }
  return n;
}

/** Count the crossing pairs among segments (a sweep along x, then the exact test). */
export function countCrossings(segs: Seg[]): number {
  const s = segs.map((g) => ({ g, x0: Math.min(g[0].x, g[1].x), x1: Math.max(g[0].x, g[1].x) })).sort((a, b) => a.x0 - b.x0);
  let n = 0;
  for (let i = 0; i < s.length; i++) {
    for (let j = i + 1; j < s.length && s[j].x0 <= s[i].x1; j++) if (cross(s[i].g, s[j].g)) n++;
  }
  return n;
}

/**
 * The metrics of the variables `ids` drawn at `at(id)` (clouds: `at("cloud:<flow>:<end>")`, for
 * a flow end that is no stock of `ids`). Lines leaving `ids` are left out.
 */
export function layoutMetrics(vars: Map<string, Variable>, ids: string[], at: (id: string) => Point | undefined,
  opts: MetricOptions = {}): LayoutMetrics {
  const sizeOf = opts.size ?? ((v: Variable) => nodeSize(v));
  const set = new Set(ids.filter((id) => vars.has(id) && at(id)));
  const boxes: OBox[] = [];
  const centre = new Map<string, Point>();
  for (const id of set) {
    const q = at(id)!;
    centre.set(id, q);
    const v = vars.get(id)!, s = sizeOf(v);
    boxes.push({ id, ...q, w: s.w + extraWidth(v), h: s.h, group: "" });
  }
  const segs: Seg[] = [];
  let chains = 0, aligned = 0, detours = 0, bends = 0;
  const rect = (id: string): Rect => {
    const q = centre.get(id)!, v = vars.get(id);
    return { ...q, ...(v ? sizeOf(v) : CLOUD) };
  };
  for (const [f, e] of flowEnds([...set].map((id) => vars.get(id)!))) {
    const valve = centre.get(f);
    if (!valve) continue;
    const ends = (["source", "sink"] as const).map((end) => {
      const s = e[end];
      if (s && set.has(s)) return s;
      const c = cloudNodeId(f, end), q = at(c);
      if (!q) return null;
      centre.set(c, q);
      boxes.push({ id: c, ...q, ...CLOUD, group: "" });
      return c;
    });
    for (const end of ends) if (end) segs.push([centre.get(end)!, valve, end, f]);
    if (ends[0] && ends[1]) {
      const route = pipeRoute(rect(ends[0]), valve, rect(ends[1]), opts.pipe?.(f));
      if (pipeDetour(route) > DETOUR_MIN) detours++;
      bends += Math.max(0, route.length - 2);
    }
    if (e.source && e.sink && set.has(e.source) && set.has(e.sink)) {
      chains++;
      if (Math.abs(centre.get(e.source)!.y - centre.get(e.sink)!.y) < 1) aligned++;
    }
  }
  let linkLength = 0;
  for (const id of set) {
    for (const l of infoLinksInto(vars.get(id)!, vars)) {
      const a = centre.get(l.from), b = centre.get(l.to);
      if (!a || !b || !set.has(l.from)) continue;
      linkLength += Math.hypot(a.x - b.x, a.y - b.y);
      const bend = opts.bend?.(l.from, l.to);
      if (!bend) { segs.push([a, b, l.from, l.to]); continue; }
      const pts = curvePieces(rect(l.from), rect(l.to), bend);
      for (let i = 0; i + 1 < pts.length; i++) segs.push([pts[i], pts[i + 1], l.from, l.to]);
    }
  }
  return {
    nodes: boxes.length, overlaps: overlappingPairs(boxes, 0).length, crossings: countCrossings(segs),
    labelOverlaps: countLabelOverlaps(segs, boxes),
    linkLength: Math.round(linkLength), chains, aligned, detours, bends,
  };
}
