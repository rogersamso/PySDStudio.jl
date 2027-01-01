// Reshaping by hand: information links through points of their own, pipes by moving their segments.
import type { Point, Via } from "../doc/types";
import { clipToRect, onRoute, type LinkGeom, type Rect } from "./geometry";

/** Where a via point is, for a link from the centre `a` to the centre `b`. */
export function viaPoint(a: Point, b: Point, v: Via): Point {
  const dx = b.x - a.x, dy = b.y - a.y, len = Math.hypot(dx, dy) || 1;
  const nx = -dy / len, ny = dx / len;
  return { x: a.x + dx * v.t + nx * v.n * len, y: a.y + dy * v.t + ny * v.n * len };
}

/** The via of a point (inverse of viaPoint), rounded to 3 decimals. */
export function toVia(a: Point, b: Point, p: Point): Via {
  const dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy || 1;
  const px = p.x - a.x, py = p.y - a.y;
  const r = (x: number) => Math.round(x * 1000) / 1000 || 0;
  return { t: r((px * dx + py * dy) / l2), n: r((dx * py - dy * px) / l2) };
}

const pad = (r: Rect, d: number): Rect => ({ x: r.x, y: r.y, w: r.w + 2 * d, h: r.h + 2 * d });
const f = (p: Point) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`;

/** A link through its via points: a smooth curve (Catmull-Rom) from the source's edge through each
 *  point to the target's edge. `points` are the via points on the map. */
export function linkThrough(from: Rect, to: Rect, via: Via[]): LinkGeom & { points: Point[] } {
  const points = via.map((v) => viaPoint(from, to, v));
  const start = clipToRect(pad(from, 2), points[0]);
  const end = clipToRect(pad(to, 4), points[points.length - 1]);
  const P = [start, ...points, end];
  let d = `M${f(start)}`;
  let c2 = start;
  for (let i = 0; i + 1 < P.length; i++) {
    const p0 = P[Math.max(0, i - 1)], p1 = P[i], p2 = P[i + 1], p3 = P[Math.min(P.length - 1, i + 2)];
    const c1 = { x: p1.x + (p2.x - p0.x) / 6, y: p1.y + (p2.y - p0.y) / 6 };
    c2 = { x: p2.x - (p3.x - p1.x) / 6, y: p2.y - (p3.y - p1.y) / 6 };
    d += ` C${f(c1)} ${f(c2)} ${f(p2)}`;
  }
  // the arrowhead follows the curve's last tangent (the last control point, or the last via point
  // when that control point sits on the end)
  const last = Math.hypot(end.x - c2.x, end.y - c2.y) > 0.5 ? c2 : points[points.length - 1];
  const mid = points[Math.floor((points.length - 1) / 2)];
  return { path: d, start, end, control: last, mid, handle: mid, angle: Math.atan2(end.y - last.y, end.x - last.x), points };
}

/** Where a new via point at p goes in the list: after the point before the nearest stretch of the
 *  polyline start → points → end. */
export function viaIndex(start: Point, points: Point[], end: Point, p: Point): number {
  const P = [start, ...points, end];
  let best = 0, bd = Infinity;
  for (let i = 0; i + 1 < P.length; i++) {
    const a = P[i], b = P[i + 1];
    const dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy;
    const t = l2 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2)) : 0;
    const dd = Math.hypot(a.x + t * dx - p.x, a.y + t * dy - p.y);
    if (dd < bd) { bd = dd; best = i; }
  }
  return best;
}

// ---- pipes -----------------------------------------------------------------

export interface SegmentHandle { index: number; at: Point; axis: "x" | "y" }   // axis: the coordinate a drag changes

/** The segments of a pipe that can be moved: straight across (horizontal or vertical) and without
 *  the valve on them (the valve is moved by dragging it). */
export function segmentHandles(pts: Point[], valve: Point): SegmentHandle[] {
  const out: SegmentHandle[] = [];
  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i], b = pts[i + 1];
    const horizontal = Math.abs(a.y - b.y) < 0.5, vertical = Math.abs(a.x - b.x) < 0.5;
    if (horizontal === vertical) continue;              // diagonal, or a point
    if (Math.hypot(b.x - a.x, b.y - a.y) < 12) continue;
    if (onRoute([a, b], valve, 6)) continue;
    out.push({ index: i, at: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, axis: horizontal ? "y" : "x" });
  }
  return out;
}

const inside = (r: Rect, p: Point, d = 0) => Math.abs(p.x - r.x) <= r.w / 2 + d && Math.abs(p.y - r.y) <= r.h / 2 + d;

/** The pipe with segment `index` moved across to `value` (on the handle's axis). A first or last
 *  segment slides its end along the side of its stock or cloud, and stops at its corners; null when
 *  the move would take the valve off its pipe or leave the valve's segment too short for it. */
export function moveSegment(pts: Point[], h: SegmentHandle, value: number, src: Rect, dst: Rect, valve: Point): Point[] | null {
  const k = h.axis;
  const out = pts.map((p) => ({ ...p }));
  const i = h.index;
  let v = value;
  const clampTo = (r: Rect) => { const half = (k === "x" ? r.w : r.h) / 2 - 4; v = Math.max(r[k] - half, Math.min(r[k] + half, v)); };
  if (i === 0) clampTo(src);
  if (i + 1 === pts.length - 1) clampTo(dst);
  out[i][k] = v; out[i + 1][k] = v;
  if (!inside(src, out[0], 6) || !inside(dst, out[out.length - 1], 6)) return null;
  if (!onRoute(out, valve, 6)) return null;
  // the valve's pill needs room on its segment
  for (let j = 0; j + 1 < out.length; j++) {
    if (!onRoute([out[j], out[j + 1]], valve, 6)) continue;
    const a = out[j], b = out[j + 1];
    const room = Math.min(Math.hypot(valve.x - a.x, valve.y - a.y), Math.hypot(valve.x - b.x, valve.y - b.y));
    const atEnd = j === 0 || j + 1 === out.length - 1;   // an end segment may be short: it enters its stock
    if (room < 14 && !atEnd) return null;
  }
  return out;
}
