import { describe, expect, it } from "vitest";
import { beyondSlop, boxSelection, menuPosition, nodesInBox, pinchViewport, toggleInSelection } from "./touch";

describe("touch gestures", () => {
  it("pinch: spreading the fingers zooms in around their midpoint", () => {
    const vp0 = { x: 0, y: 0, zoom: 1 };
    const vp = pinchViewport(vp0, { x: 90, y: 100 }, { x: 110, y: 100 }, { x: 80, y: 100 }, { x: 120, y: 100 }, 0.1, 4);
    expect(vp.zoom).toBeCloseTo(2);
    // the flow point (100, 100) under the midpoint stays there
    expect(100 * vp.zoom + vp.x).toBeCloseTo(100);
    expect(100 * vp.zoom + vp.y).toBeCloseTo(100);
  });
  it("pinch: moving both fingers pans; the zoom is clamped", () => {
    const vp0 = { x: 10, y: 20, zoom: 0.5 };
    const pan = pinchViewport(vp0, { x: 0, y: 0 }, { x: 10, y: 0 }, { x: 30, y: 40 }, { x: 40, y: 40 }, 0.1, 4);
    expect(pan).toEqual({ x: 40, y: 60, zoom: 0.5 });
    expect(pinchViewport(vp0, { x: 0, y: 0 }, { x: 10, y: 0 }, { x: 0, y: 0 }, { x: 1000, y: 0 }, 0.1, 4).zoom).toBe(4);
    expect(pinchViewport(vp0, { x: 0, y: 0 }, { x: 10, y: 0 }, { x: 0, y: 0 }, { x: 0.01, y: 0 }, 0.1, 4).zoom).toBe(0.1);
  });
  it("long-press slop", () => {
    expect(beyondSlop({ x: 0, y: 0 }, { x: 6, y: 6 })).toBe(false);
    expect(beyondSlop({ x: 0, y: 0 }, { x: 9, y: 9 })).toBe(true);
  });
  it("a box takes variables by their centre, never clouds or regions", () => {
    const nodes = [
      { id: "a", type: "stock", position: { x: 10, y: 10 } },
      { id: "b", type: "var", position: { x: 50, y: 60 } },
      { id: "c", type: "var", position: { x: 200, y: 10 } },
      { id: "cloud:f:sink", type: "cloud", position: { x: 20, y: 20 } },
      { id: "region:r", type: "region", position: { x: 30, y: 30 } },
    ];
    expect(nodesInBox(nodes, { x: 100, y: 100 }, { x: 0, y: 0 })).toEqual(["a", "b"]);
    expect(boxSelection(["c"], ["a", "b"], false)).toEqual(["a", "b"]);
    expect(boxSelection(["c", "a"], ["a", "b"], true)).toEqual(["c", "a", "b"]);
  });
  it("menu: add/remove from the selection, and it stays on screen", () => {
    expect(toggleInSelection(["a"], "b")).toEqual(["a", "b"]);
    expect(toggleInSelection(["a", "b"], "a")).toEqual(["b"]);
    expect(menuPosition({ x: 700, y: 400 }, 200, 150, 780, 450)).toEqual({ x: 576, y: 296 });
    expect(menuPosition({ x: 10, y: 10 }, 200, 150, 780, 450)).toEqual({ x: 10, y: 10 });
  });
});
