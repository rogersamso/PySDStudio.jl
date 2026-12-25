// Geometry of the notation: node sizes, pipe routes, curved info links. Pure functions.
import type { Point, Variable } from "../doc/types";

export interface Rect { x: number; y: number; w: number; h: number } // x,y = centre

export const VALVE_H = 26;          // the flow's pill, centred on the flow's position
export const CLOUD = { w: 40, h: 40 };
export const STOCK_H = 96;           // a tank
export const CHAR_W = 7;             // average label glyph width at 12.5px

export function labelWidth(text: string): number {
  return Math.ceil(text.length * CHAR_W);
}

/** Size of a variable's node box, as drawn (used by layout and as a fallback before measuring). */
export function nodeSize(v: Variable, saved?: { w?: number; h?: number }): { w: number; h: number } {
  const label = labelWidth(v.name);
  switch (v.kind) {
    case "stock":
      return { w: Math.max(saved?.w ?? 128, Math.min(label + 36, 260)), h: Math.max(saved?.h ?? STOCK_H, 84) };
    case "flow":
      return { w: label + 34, h: VALVE_H };
    default:
      return { w: label + 40, h: 28 };
  }
}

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

/** Extra room a node needs around its box for its label (flows draw their name below the valve). */
export function layoutSize(v: Variable): { w: number; h: number } {
  const s = nodeSize(v);
  if (v.kind === "flow") return { w: s.w + 30, h: s.h + 16 };   // room for the value shown after a run
  return s;
}

const near = (a: number, b: number, tol: number) => Math.abs(a - b) <= tol;

/** Point where a ray from the rect's centre towards p leaves the rect. */
export function clipToRect(r: Rect, p: Point): Point {
  const dx = p.x - r.x, dy = p.y - r.y;
  if (dx === 0 && dy === 0) return { x: r.x, y: r.y };
  const sx = dx !== 0 ? (r.w / 2) / Math.abs(dx) : Infinity;
  const sy = dy !== 0 ? (r.h / 2) / Math.abs(dy) : Infinity;
  const s = Math.min(sx, sy, 1);
  return { x: r.x + dx * s, y: r.y + dy * s };
}

function inside(r: Rect, p: Point, pad = 0): boolean {
  return Math.abs(p.x - r.x) <= r.w / 2 + pad && Math.abs(p.y - r.y) <= r.h / 2 + pad;
}

/** Leg from an end node to the valve, orthogonal: leaves the node horizontally unless the
 *  valve sits above/below the node, then vertically. Returns points from the node edge to the valve. */
function leg(r: Rect, v: Point): Point[] {
  const vertical = Math.abs(v.x - r.x) < r.w / 2;
  if (vertical) {
    const y = r.y + Math.sign(v.y - r.y || 1) * (r.h / 2);
    const pts = [{ x: v.x, y }];
    return near(v.y, y, 0.5) ? pts : [...pts, v];
  }
  if (near(v.y, r.y, r.h / 2 - 2)) {
    // valve level with the node: straight horizontal pipe at the valve's height
    const x = r.x + Math.sign(v.x - r.x) * (r.w / 2);
    return [{ x, y: v.y }, v];
  }
  const x = r.x + Math.sign(v.x - r.x) * (r.w / 2);
  return [{ x, y: r.y }, { x: v.x, y: r.y }, v];
}

function dedupe(pts: Point[]): Point[] {
  const out: Point[] = [];
  for (const p of pts) {
    const q = out[out.length - 1];
    if (!q || !near(p.x, q.x, 0.5) || !near(p.y, q.y, 0.5)) out.push(p);
  }
  // drop collinear middle points that lie between their neighbours (a point where the path turns
  // back, like a valve at the tip of a spike, is kept)
  const between = (a: number, p: number, b: number) => (p - a) * (b - p) >= 0;
  return out.filter((p, i) => {
    if (i === 0 || i === out.length - 1) return true;
    const a = out[i - 1], b = out[i + 1];
    if (near(a.x, p.x, 0.5) && near(p.x, b.x, 0.5)) return !between(a.y, p.y, b.y);
    if (near(a.y, p.y, 0.5) && near(p.y, b.y, 0.5)) return !between(a.x, p.x, b.x);
    return true;
  });
}

function onPolyline(pts: Point[], p: Point, tol: number): boolean {
  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i], b = pts[i + 1];
    const dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy;
    const t = l2 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2)) : 0;
    if (Math.hypot(a.x + t * dx - p.x, a.y + t * dy - p.y) <= tol) return true;
  }
  return false;
}

/** The pipe's polyline from the source node through the valve to the sink node.
 *  A saved route (FlowLayout.points) is kept while it still fits the nodes; otherwise a fresh
 *  orthogonal route is computed. */
export function pipeRoute(src: Rect, valve: Point, dst: Rect, saved?: Point[]): Point[] {
  if (saved && saved.length >= 2) {
    const a = saved[0], b = saved[saved.length - 1];
    if (inside(src, a, 6) && inside(dst, b, 6) && onPolyline(saved, valve, 6)) return saved;
  }
  return freshRoute(src, valve, dst);
}

/** Room the valve's pill needs on its straight segment, each side of its centre. */
const VALVE_ROOM = 34;

interface EndPath { pts: Point[]; cost: number; straight?: boolean }   // straight: enters the end level with the valve, no elbow

/** Ways an end can reach the valve's straight run along `axis`, listed from the end towards the
 *  valve (the last point is on the run), each with an extra cost for the less natural ones:
 *  from the side facing the valve (with an elbow when it isn't level with it), across the run (from
 *  its top or bottom when the run reaches its centre line), past the valve and back, or out of its
 *  far side and around. */
function endPaths(r: Rect, v: Point, axis: "x" | "y", pill: number, ts: number[]): EndPath[] {
  const o = axis === "x" ? "y" : "x";
  const half = (axis === "x" ? r.w : r.h) / 2, halfO = (axis === "x" ? r.h : r.w) / 2;
  const P = (a: number, b: number): Point => (axis === "x" ? { x: a, y: b } : { x: b, y: a });
  const out: EndPath[] = [];
  const side = v[axis] > r[axis] + half + 8 ? 1 : v[axis] < r[axis] - half - 8 ? -1 : 0;
  if (side) {
    const xs = r[axis] + side * half;
    const level = Math.abs(v[o] - r[o]) <= halfO - 6;
    if (level) out.push({ pts: [P(xs, v[o])], cost: 0, straight: true });
    else {
      const gap = Math.abs(v[axis] - xs);
      if (gap >= pill + 16) {
        const room = gap - pill - 12;
        for (const t of ts) {
          const e = xs + side * (12 + room * t);
          out.push({ pts: [P(xs, r[o]), P(e, r[o]), P(e, v[o])], cost: 0 });
        }
      }
      const e2 = v[axis] + side * (pill + 24);
      out.push({ pts: [P(xs, r[o]), P(e2, r[o]), P(e2, v[o])], cost: 120 });
    }
  }
  if (Math.abs(v[axis] - r[axis]) >= pill && Math.abs(v[o] - r[o]) > halfO + 8) {
    const edge = r[o] + Math.sign(v[o] - r[o]) * halfO;
    out.push({ pts: [P(r[axis], edge), P(r[axis], v[o])], cost: 0 });
  }
  // out of the far side and round to the run (the valve is close in front of this end)
  for (const away of [1, -1]) {
    if (side && away === side) continue;
    const xs = r[axis] + away * half, e = xs + away * 28;
    if (Math.abs(v[o] - r[o]) <= halfO + 8) continue;
    out.push({ pts: [P(xs, r[o]), P(e, r[o]), P(e, v[o])], cost: 160 });
  }
  return out;
}

/** Ribbons that run side by side too close (a hairpin) look like one fat pipe. */
function crowding(pts: Point[]): number {
  let n = 0;
  for (let i = 0; i + 1 < pts.length; i++) for (let j = i + 2; j + 1 < pts.length; j++) {
    const a = pts[i], b = pts[i + 1], c = pts[j], d = pts[j + 1];
    const va = a.x === b.x, vc = c.x === d.x;
    if (va !== vc) continue;
    const dist = va ? Math.abs(a.x - c.x) : Math.abs(a.y - c.y);
    const [a0, a1] = va ? [Math.min(a.y, b.y), Math.max(a.y, b.y)] : [Math.min(a.x, b.x), Math.max(a.x, b.x)];
    const [c0, c1] = va ? [Math.min(c.y, d.y), Math.max(c.y, d.y)] : [Math.min(c.x, d.x), Math.max(c.x, d.x)];
    if (dist < 40 && Math.min(a1, c1) - Math.max(a0, c0) > 0) n++;
  }
  return n;
}

/** Candidate routes with the valve on a straight run along `axis`, with their extra costs. */
function throughValve(src: Rect, v: Point, dst: Rect, axis: "x" | "y", ts: number[], taken?: Point[]): EndPath[] {
  const vr = v as Partial<Rect>;
  const len = axis === "x" ? vr.w : vr.h;
  const pill = len ? len / 2 + 6 : VALVE_ROOM;
  const out: EndPath[] = [];
  const P = (a: number, b: number): Point => (axis === "x" ? { x: a, y: b } : { x: b, y: a });
  const o = axis === "x" ? "y" : "x";
  // the pill is wider than tall: it reads best on a horizontal run
  const axisCost = axis === "y" && (vr.w ?? 0) > (vr.h ?? 0) ? 150 : 0;
  const ends = (r: Rect) => (taken?.length ? withShiftedEntries(r, endPaths(r, v, axis, pill, ts), taken, axis) : endPaths(r, v, axis, pill, ts));
  for (const a of ends(src)) for (const b of ends(dst)) {
    const ia = a.pts[a.pts.length - 1][axis], ib = b.pts[b.pts.length - 1][axis];
    if (Math.sign(v[axis] - ia) === Math.sign(v[axis] - ib)) continue;
    // room for the pill on a straight run: an elbow must stay clear of it; a run that goes straight
    // into its end may pass under the pill right up to the end's edge
    if ((!a.straight && Math.abs(v[axis] - ia) < pill) || (!b.straight && Math.abs(v[axis] - ib) < pill)) continue;
    if (Math.abs(v[axis] - ia) < 8 || Math.abs(v[axis] - ib) < 8) continue;
    const pts = dedupe([...a.pts, P(v[axis], v[o]), ...[...b.pts].reverse()]);
    out.push({ pts, cost: a.cost + b.cost + axisCost + crowding(pts) * 400 });
  }
  return out;
}

/** Does an axis-aligned segment cross a rect (shrunk a little)? */
function segmentHits(a: Point, b: Point, r: Rect): boolean {
  const x0 = Math.min(a.x, b.x), x1 = Math.max(a.x, b.x), y0 = Math.min(a.y, b.y), y1 = Math.max(a.y, b.y);
  const rx0 = r.x - r.w / 2 + 2, rx1 = r.x + r.w / 2 - 2, ry0 = r.y - r.h / 2 + 2, ry1 = r.y + r.h / 2 - 2;
  return x0 <= rx1 && x1 >= rx0 && y0 <= ry1 && y1 >= ry0;
}

/** How many obstacles a route runs over. */
export function routeHits(pts: Point[], obstacles: Rect[]): number {
  let n = 0;
  for (const r of obstacles) for (let i = 0; i + 1 < pts.length; i++) if (segmentHits(pts[i], pts[i + 1], r)) { n++; break; }
  return n;
}

function routeLength(pts: Point[]): number {
  let l = 0;
  for (let i = 0; i + 1 < pts.length; i++) l += Math.abs(pts[i + 1].x - pts[i].x) + Math.abs(pts[i + 1].y - pts[i].y);
  return l;
}

/** Entry shifts along a node's edge tried when another pipe already enters where this one would. */
const ENTRY_SHIFTS = [16, -16, 28, -28];
const TAKEN_TOL = 9, TAKEN_COST = 600;

/** The same path entering its node `k` px further along the edge it starts on (the leading points that
 *  share the entry's edge coordinate move together, so the path stays orthogonal), or null when the
 *  edge is too short. */
function shiftEntry(r: Rect, pts: Point[], k: number, axis: "x" | "y"): Point[] | null {
  const a = pts[0];
  const onSide = near(Math.abs(a.x - r.x), r.w / 2, 0.5);      // left or right edge: shift along y
  const c: "x" | "y" = onSide ? "y" : "x";
  const half = onSide ? r.h / 2 : r.w / 2;
  if (Math.abs(a[c] - r[c] + k) > half - 10) return null;
  const out = pts.map((p) => ({ ...p }));
  for (let i = 0; i < out.length && near(pts[i][c], a[c], 0.5); i++) {
    if (i === out.length - 1 && c !== axis) return null;        // the last point must stay on the valve's run
    out[i][c] += k;
  }
  return out;
}

/** With entries taken by other pipes: every end path also entering a little further along its edge. */
function withShiftedEntries(r: Rect, paths: EndPath[], taken: Point[], axis: "x" | "y"): EndPath[] {
  if (!taken.some((t) => inside(r, t, TAKEN_TOL))) return paths;
  const out = [...paths];
  for (const p of paths) {
    if (p.straight) continue;
    for (const k of ENTRY_SHIFTS) {
      const q = shiftEntry(r, p.pts, k, axis);
      if (q) out.push({ pts: q, cost: p.cost + Math.abs(k) });
    }
  }
  return out;
}

const takenHits = (pts: Point[], taken: Point[]) =>
  [pts[0], pts[pts.length - 1]].filter((e) => taken.some((t) => Math.hypot(t.x - e.x, t.y - e.y) <= TAKEN_TOL)).length;

/** A new orthogonal route source → valve → sink that passes through the valve on a straight segment.
 *  The valve sits on a horizontal run when the ends are left and right of it, a vertical one when they
 *  are above and below; elbows go between. With obstacles (other nodes), the cheapest candidate that
 *  avoids them is taken. `taken`: where other pipes already meet the two ends; this pipe then enters
 *  a little further along the edge rather than share their stub. */
export function freshRoute(src: Rect, valve: Point, dst: Rect, obstacles?: Rect[], taken?: Point[]): Point[] {
  const ts = obstacles?.length ? [0.5, 0.15, 0.85] : [0.5];
  const cands: EndPath[] = [];
  for (const axis of ["x", "y"] as const) cands.push(...throughValve(src, valve, dst, axis, ts, taken));
  if (!cands.length) return dedupe([...leg(src, valve), ...leg(dst, valve).reverse().slice(1)]);
  let best = cands[0].pts, score = Infinity;
  for (const c of cands) {
    const sc = (obstacles?.length ? routeHits(c.pts, obstacles) * 10000 : 0) + (taken?.length ? takenHits(c.pts, taken) * TAKEN_COST : 0) +
      c.cost + routeLength(c.pts) + (c.pts.length - 2) * 40;
    if (sc < score) { score = sc; best = c.pts; }
  }
  return best;
}

/** Where a dropped valve (or any box) goes so it doesn't sit on another node: where it is when it
 *  overlaps nothing, else the nearest spot just clear of what it overlaps (`gap` px away). */
export function clearOf(r: Rect, others: Rect[], gap = 10): Point {
  const hits = (q: Point) => others.some((o) => Math.abs(q.x - o.x) < (r.w + o.w) / 2 && Math.abs(q.y - o.y) < (r.h + o.h) / 2);
  if (!hits(r)) return { x: r.x, y: r.y };
  const cands: Point[] = [];
  for (const o of others) {
    if (Math.abs(r.x - o.x) >= (r.w + o.w) / 2 || Math.abs(r.y - o.y) >= (r.h + o.h) / 2) continue;
    cands.push({ x: o.x - (o.w + r.w) / 2 - gap, y: r.y }, { x: o.x + (o.w + r.w) / 2 + gap, y: r.y },
      { x: r.x, y: o.y - (o.h + r.h) / 2 - gap }, { x: r.x, y: o.y + (o.h + r.h) / 2 + gap });
  }
  cands.sort((a, b) => Math.hypot(a.x - r.x, a.y - r.y) - Math.hypot(b.x - r.x, b.y - r.y));
  return cands.find((q) => !hits(q)) ?? cands[0];
}

/** Nearest point on a polyline (for sliding a valve along its pipe). */
export function nearestOnPolyline(pts: Point[], p: Point): Point {
  let best = pts[0], bd = Infinity;
  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i], b = pts[i + 1];
    const dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy;
    const t = l2 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2)) : 0;
    const q = { x: a.x + t * dx, y: a.y + t * dy };
    const d = Math.hypot(q.x - p.x, q.y - p.y);
    if (d < bd) { bd = d; best = q; }
  }
  return best;
}

/** Is p on the polyline (within tol)? */
export function onRoute(pts: Point[], p: Point, tol = 6): boolean {
  return onPolyline(pts, p, tol);
}

export function polylinePath(pts: Point[]): string {
  return pts.map((p, i) => `${i ? "L" : "M"}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");
}

/** Offset a polyline sideways by d (positive = left of travel direction), for the pipe's two lines. */
export function offsetPolyline(pts: Point[], d: number): Point[] {
  const n = pts.length;
  if (n < 2) return pts;
  const normals: Point[] = [];
  for (let i = 0; i + 1 < n; i++) {
    const dx = pts[i + 1].x - pts[i].x, dy = pts[i + 1].y - pts[i].y, l = Math.hypot(dx, dy) || 1;
    normals.push({ x: -dy / l, y: dx / l });
  }
  return pts.map((p, i) => {
    const a = normals[Math.max(0, i - 1)], b = normals[Math.min(normals.length - 1, i)];
    let nx = a.x + b.x, ny = a.y + b.y;
    const l = Math.hypot(nx, ny) || 1;
    nx /= l; ny /= l;
    const cos = nx * b.x + ny * b.y || 1;
    return { x: p.x + (nx * d) / cos, y: p.y + (ny * d) / cos };
  });
}

/** Angle (radians) of the polyline at the point nearest p, for orienting the valve. */
export function directionAt(pts: Point[], p: Point): number {
  let best = 0, bd = Infinity;
  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i], b = pts[i + 1];
    const dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy;
    const t = l2 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2)) : 0;
    const d = Math.hypot(a.x + t * dx - p.x, a.y + t * dy - p.y);
    if (d < bd) { bd = d; best = Math.atan2(dy, dx); }
  }
  return best;
}

export const DEFAULT_BEND = 0.18;

export interface LinkGeom { path: string; start: Point; end: Point; control: Point; mid: Point; handle: Point; angle: number }

/** A curved info arrow between two node boxes. bend in -1..1: offset of the curve's control point,
 *  relative to the centre-to-centre distance. */
export function linkGeometry(from: Rect, to: Rect, bend: number): LinkGeom {
  const dx = to.x - from.x, dy = to.y - from.y, len = Math.hypot(dx, dy) || 1;
  const nx = -dy / len, ny = dx / len;
  const off = bend * len * 0.5;
  const control = { x: (from.x + to.x) / 2 + nx * off, y: (from.y + to.y) / 2 + ny * off };
  const start = clipToRect(pad(from, 2), control);
  const end = clipToRect(pad(to, 4), control);
  const mid = {
    x: 0.25 * start.x + 0.5 * control.x + 0.25 * end.x,
    y: 0.25 * start.y + 0.5 * control.y + 0.25 * end.y,
  };
  const angle = Math.atan2(end.y - control.y, end.x - control.x);
  const f = (p: Point) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`;
  // the bend handle: the curve midpoint between the centres (exact inverse of bendFromPoint)
  const handle = { x: (from.x + to.x) / 2 + nx * off / 2, y: (from.y + to.y) / 2 + ny * off / 2 };
  return { path: `M${f(start)} Q${f(control)} ${f(end)}`, start, end, control, mid, handle, angle };
}

function pad(r: Rect, d: number): Rect {
  return { x: r.x, y: r.y, w: r.w + 2 * d, h: r.h + 2 * d };
}

/** The bend that puts the curve's midpoint at p (inverse of linkGeometry for dragging). */
export function bendFromPoint(from: Point, to: Point, p: Point): number {
  const dx = to.x - from.x, dy = to.y - from.y, len = Math.hypot(dx, dy) || 1;
  const nx = -dy / len, ny = dx / len;
  const off = (p.x - (from.x + to.x) / 2) * nx + (p.y - (from.y + to.y) / 2) * ny;
  return Math.max(-1, Math.min(1, (4 * off) / len));
}

/** Union of rects (centre-based) as top-left box. */
export function bounds(rects: Rect[]): { x: number; y: number; w: number; h: number } | null {
  if (!rects.length) return null;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const r of rects) {
    x0 = Math.min(x0, r.x - r.w / 2); y0 = Math.min(y0, r.y - r.h / 2);
    x1 = Math.max(x1, r.x + r.w / 2); y1 = Math.max(y1, r.y + r.h / 2);
  }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}
