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
  // drop collinear middle points
  return out.filter((p, i) => {
    if (i === 0 || i === out.length - 1) return true;
    const a = out[i - 1], b = out[i + 1];
    return !((near(a.x, p.x, 0.5) && near(p.x, b.x, 0.5)) || (near(a.y, p.y, 0.5) && near(p.y, b.y, 0.5)));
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
  const a = leg(src, valve);
  const b = leg(dst, valve).reverse();
  return dedupe([...a, ...b.slice(1)]);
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
