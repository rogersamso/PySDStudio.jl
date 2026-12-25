// When the minimap shows: the model's bounds, whether they are on screen, the remembered switch.
import { describe, expect, it } from "vitest";
import type { Point, Project } from "../doc/types";
import { fitsView, initialMinimap, modelBounds } from "./minimapView";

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
});
