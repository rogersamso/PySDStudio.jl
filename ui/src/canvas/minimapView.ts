// When the minimap shows: the user's switch (remembered), and never while the whole model is in view,
// where it would only cover part of a small map (tablets, a projector at a large zoom).
import type { Point, Project } from "../doc/types";
import type { Rect } from "./geometry";

/** Room around a variable's position for its symbol and label (half a large stock, a long name). */
const PAD_X = 90, PAD_Y = 45;
/** A model sticking out of the view by at most this many screen pixels still counts as in view. */
const SLACK = 4;

/** Where the whole model lies on the map: every region, variable and cloud, not only those drawn
 *  (the minimap hides while it is all in view; fitting the view uses it too). */
export function modelBounds(
  project: Project, regionBoxes: Iterable<{ x: number; y: number; w: number; h: number }>, pos: (id: string) => Point | undefined,
): Rect | null {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const add = (ax: number, ay: number, bx: number, by: number) => {
    if (ax < x0) x0 = ax;
    if (ay < y0) y0 = ay;
    if (bx > x1) x1 = bx;
    if (by > y1) y1 = by;
  };
  for (const b of regionBoxes) add(b.x, b.y, b.x + b.w, b.y + b.h);
  // regions already hold their variables with a margin; a model without regions needs room for the symbols
  const pad = x0 === Infinity ? 1 : 0;
  for (const v of project.doc.variables) {
    const p = pos(v.id);
    if (p) add(p.x - PAD_X * pad, p.y - PAD_Y * pad, p.x + PAD_X * pad, p.y + PAD_Y * pad);
  }
  for (const k of Object.keys(project.layout.clouds)) {
    const p = pos("cloud:" + k);
    if (p) add(p.x - 30, p.y - 30, p.x + 30, p.y + 30);
  }
  return x0 === Infinity ? null : { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

/** Whether `b` (map coordinates) is fully on screen with the camera `[tx, ty, zoom]` on a w × h pane. */
export function fitsView(b: Rect | null, transform: readonly [number, number, number], w: number, h: number): boolean {
  if (!b) return true;                       // an empty model: nothing to give an overview of
  if (w <= 0 || h <= 0) return false;        // not laid out yet: no opinion, keep the user's choice
  const [tx, ty, z] = transform;
  const left = b.x * z + tx, top = b.y * z + ty, right = (b.x + b.w) * z + tx, bottom = (b.y + b.h) * z + ty;
  return left >= -SLACK && top >= -SLACK && right <= w + SLACK && bottom <= h + SLACK;
}

export const MINIMAP_KEY = "pysdstudio-minimap";

/** The minimap switch at start: the remembered choice, else on. */
export function initialMinimap(saved: string | null): boolean {
  return saved !== "off";
}

/** A small model (no modules, at most this many variables) is never fitted so far out that its
 *  region turns into a card: on a laptop screen a 25-variable model showed only "View 1, 3 stocks…". */
export const SMALL_MODEL = 80;

/** The least zoom for fitting `project` when it is opened: `full` (the zoom from which variables
 *  are drawn) for a small model without modules, else none (big models open as cards). */
export function openZoomFloor(project: Project, hasModules: boolean, full: number): number | null {
  return !hasModules && project.doc.variables.length <= SMALL_MODEL ? full : null;
}

/** The camera `v` zoomed in to `floor` about the centre of a w × h pane (unchanged when it is
 *  already at least that close): the model keeps its centre and may stick out a little. */
export function atLeastZoom(v: { x: number; y: number; zoom: number }, floor: number | null, w: number, h: number) {
  if (floor === null || v.zoom >= floor || w <= 0 || h <= 0) return v;
  const cx = (w / 2 - v.x) / v.zoom, cy = (h / 2 - v.y) / v.zoom;
  return { x: w / 2 - cx * floor, y: h / 2 - cy * floor, zoom: floor };
}
