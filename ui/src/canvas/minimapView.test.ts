// When the minimap shows: the model's bounds, whether they are on screen, the remembered switch.
import { describe, expect, it } from "vitest";
import type { Point, Project } from "../doc/types";
import { atLeastZoom, fitsView, initialMinimap, modelBounds, openZoomFloor, SMALL_MODEL } from "./minimapView";

const project = (ids: string[], clouds: string[] = []) => ({
  doc: { variables: ids.map((id) => ({ id })) },
  layout: { clouds: Object.fromEntries(clouds.map((k) => [k, { x: 0, y: 0 }])) },
}) as unknown as Project;

describe("minimap view", () => {
  it("bounds: regions, variables with room for their symbol, clouds; nothing placed = null", () => {
    const at: Record<string, Point> = { a: { x: 0, y: 0 }, b: { x: 1000, y: 500 }, "cloud:f:sink": { x: 1200, y: 500 } };
    const pos = (id: string) => at[id];
    expect(modelBounds(project(["a", "b", "ghost"], ["f:sink"]), [], pos)).toEqual({ x: -90, y: -45, w: 1320, h: 590 });
    expect(modelBounds(project([]), [{ x: -500, y: -500, w: 100, h: 100 }], pos)).toEqual({ x: -500, y: -500, w: 100, h: 100 });
    // with regions, a variable counts as its position (its region has the margin)
    expect(modelBounds(project(["b"]), [{ x: 0, y: 0, w: 100, h: 100 }], pos)).toEqual({ x: 0, y: 0, w: 1000, h: 500 });
    expect(modelBounds(project(["ghost"]), [], pos)).toBeNull();
  });

  it("fits: the whole box on screen (a few pixels of slack); no box fits; an unsized pane doesn't", () => {
    const b = { x: 0, y: 0, w: 1000, h: 500 };
    expect(fitsView(b, [0, 0, 1], 1000, 500)).toBe(true);
    expect(fitsView(b, [-3, 0, 1], 1000, 500)).toBe(true);
    expect(fitsView(b, [-10, 0, 1], 1000, 500)).toBe(false);
    expect(fitsView(b, [0, 0, 2], 1000, 500)).toBe(false);
    expect(fitsView(b, [100, 50, 0.5], 1000, 500)).toBe(true);
    expect(fitsView(b, [0, 0, 0.5], 1000, 200)).toBe(false);
    expect(fitsView(null, [0, 0, 1], 0, 0)).toBe(true);
    expect(fitsView(b, [0, 0, 1], 0, 0)).toBe(false);
  });

  it("the switch starts on unless turned off", () => {
    expect(initialMinimap(null)).toBe(true);
    expect(initialMinimap("on")).toBe(true);
    expect(initialMinimap("off")).toBe(false);
  });

  it("opening: a small model without modules is fitted no further out than the zoom that draws its variables", () => {
    const ids = (n: number) => Array.from({ length: n }, (_, i) => `v${i}`);
    expect(openZoomFloor(project(ids(25)), false, 0.45)).toBe(0.45);
    expect(openZoomFloor(project(ids(SMALL_MODEL + 1)), false, 0.45)).toBeNull();   // a big model opens as cards
    expect(openZoomFloor(project(ids(25)), true, 0.45)).toBeNull();                 // modules: their cards are the overview
  });

  it("at least a zoom: about the pane's centre, the model keeps its centre; closer views and no floor unchanged", () => {
    const v = { x: 100, y: 20, zoom: 0.3 };
    const w = atLeastZoom(v, 0.45, 1000, 400);
    expect(w.zoom).toBe(0.45);
    // the map point at the centre of the pane stays there
    const centre = (c: { x: number; y: number; zoom: number }) => [(500 - c.x) / c.zoom, (200 - c.y) / c.zoom];
    expect(centre(w)[0]).toBeCloseTo(centre(v)[0]);
    expect(centre(w)[1]).toBeCloseTo(centre(v)[1]);
    const close = { x: 0, y: 0, zoom: 0.6 };
    expect(atLeastZoom(close, 0.45, 1000, 400)).toBe(close);
    expect(atLeastZoom(v, null, 1000, 400)).toBe(v);
    expect(atLeastZoom(v, 0.45, 0, 0)).toBe(v);                                     // not laid out yet
  });
});
