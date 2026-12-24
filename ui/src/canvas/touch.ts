// Touch gestures on the map and in lenses (pure parts; the hook is in useTouch.ts).
//
//   one finger, Select tool      React Flow: tap selects, drag moves a node or pans the map
//   two fingers, any tool        pinch to zoom, move to pan (React Flow does it in the Select tool, we in the others)
//   long-press a node            its action menu (rename, add to selection, slide a valve, delete...)
//   long-press empty space, drag a selection box (Select tool)

export interface Pt { x: number; y: number }
export interface Viewport { x: number; y: number; zoom: number }

/** How long a finger must rest for a long-press, and how far it may wander meanwhile. */
export const LONG_PRESS_MS = 500;
export const LONG_PRESS_SLOP = 10;
/** A tap within this time after a two-finger gesture is part of it (no stock placed by a pinch). */
export const AFTER_PINCH_MS = 400;

const dist = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y);
const mid = (a: Pt, b: Pt): Pt => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

/** Did a resting finger move too far to still be a long-press? */
export function beyondSlop(start: Pt, now: Pt, slop = LONG_PRESS_SLOP): boolean {
  return dist(start, now) > slop;
}

/**
 * The viewport during a pinch: the flow point under the fingers' first midpoint stays under their current
 * midpoint, and the zoom follows the change of distance between them. Points are relative to the pane.
 */
export function pinchViewport(vp0: Viewport, a0: Pt, b0: Pt, a1: Pt, b1: Pt, minZoom: number, maxZoom: number): Viewport {
  const d0 = Math.max(1, dist(a0, b0));
  const zoom = Math.min(maxZoom, Math.max(minZoom, vp0.zoom * (dist(a1, b1) / d0)));
  const m0 = mid(a0, b0), m1 = mid(a1, b1);
  const fx = (m0.x - vp0.x) / vp0.zoom, fy = (m0.y - vp0.y) / vp0.zoom;
  return { x: m1.x - fx * zoom, y: m1.y - fy * zoom, zoom };
}

export interface BoxNode { id: string; type?: string; position: Pt; data?: Record<string, unknown> }

/**
 * The variables a selection box (two corners, flow coordinates) takes: those whose centre lies inside
 * (node positions are centres: node origin 0.5). Clouds are not variables; regions are taken by
 * selecting their title, not by a box.
 */
export function nodesInBox(nodes: Iterable<BoxNode>, a: Pt, b: Pt): string[] {
  const x0 = Math.min(a.x, b.x), x1 = Math.max(a.x, b.x), y0 = Math.min(a.y, b.y), y1 = Math.max(a.y, b.y);
  const out: string[] = [];
  for (const n of nodes) {
    if (n.type === "cloud" || n.type === "region") continue;
    const p = n.position;
    if (p.x >= x0 && p.x <= x1 && p.y >= y0 && p.y <= y1) out.push(n.id);
  }
  return out;
}

/** Selection after a box: the box's variables, added to the current ones when `add`. */
export function boxSelection(cur: string[], inBox: string[], add: boolean): string[] {
  return add ? [...new Set([...cur, ...inBox])] : inBox;
}

/** Selection after "Add to selection" / "Remove from selection" on a node. */
export function toggleInSelection(cur: string[], id: string): string[] {
  return cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id];
}

/** Where to open a menu of size (w, h) at p inside a pane of size (W, H): fully visible. */
export function menuPosition(p: Pt, w: number, h: number, W: number, H: number): Pt {
  return { x: Math.max(4, Math.min(p.x, W - w - 4)), y: Math.max(4, Math.min(p.y, H - h - 4)) };
}
