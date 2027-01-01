import { describe, expect, it } from "vitest";
import { linkThrough, moveSegment, segmentHandles, toVia, viaIndex, viaPoint } from "./reshape";
import type { Rect } from "./geometry";

const A: Rect = { x: 0, y: 0, w: 40, h: 20 }, B: Rect = { x: 200, y: 0, w: 40, h: 20 };

describe("via points of information links", () => {
  it("are relative to the two ends: they follow when an end moves", () => {
    expect(viaPoint(A, B, { t: 0.5, n: 0.25 })).toEqual({ x: 100, y: 50 });
    expect(toVia(A, B, { x: 100, y: 50 })).toEqual({ t: 0.5, n: 0.25 });
    // the target moved down: the point turns with the line
    const p = viaPoint(A, { ...B, x: 0, y: 200 }, { t: 0.5, n: 0.25 });
    expect(p.x).toBeCloseTo(-50); expect(p.y).toBeCloseTo(100);
    // round trip at any angle
    const C = { x: 30, y: -70 };
    expect(toVia(A, C, viaPoint(A, C, { t: 0.3, n: -0.4 }))).toEqual({ t: 0.3, n: -0.4 });
    expect(toVia(A, A, { x: 5, y: 5 })).toEqual({ t: 0, n: 0 });      // both ends at one spot
  });

  it("a curve from edge to edge through each point, the arrowhead along its last stretch", () => {
    const g = linkThrough(A, B, [{ t: 0.25, n: 0.25 }, { t: 0.75, n: -0.25 }]);
    expect(g.points).toEqual([{ x: 50, y: 50 }, { x: 150, y: -50 }]);
    expect(g.path.startsWith("M")).toBe(true);
    expect((g.path.match(/C/g) ?? []).length).toBe(3);
    expect(g.path).toContain("50.0,50.0");
    expect(g.path).toContain("150.0,-50.0");
    expect(g.start.x).toBeGreaterThan(0); expect(g.start.y).toBeGreaterThan(0);  // leaves A towards the first point
    expect(g.end.x).toBeLessThan(200);
    expect(Math.cos(g.angle)).toBeGreaterThan(0);                              // pointing into B
    expect(g.mid).toEqual({ x: 50, y: 50 });
  });

  it("a new point goes in the stretch nearest to it", () => {
    const s = { x: 0, y: 0 }, e = { x: 300, y: 0 };
    const pts = [{ x: 100, y: 0 }, { x: 200, y: 0 }];
    expect(viaIndex(s, pts, e, { x: 50, y: 5 })).toBe(0);
    expect(viaIndex(s, pts, e, { x: 150, y: -5 })).toBe(1);
    expect(viaIndex(s, pts, e, { x: 290, y: 5 })).toBe(2);
  });
});

describe("moving a pipe's segments", () => {
  // source stock at the left, the pipe goes down, right, then up into the sink; the valve on the bottom run
  const src: Rect = { x: 0, y: 0, w: 100, h: 80 }, dst: Rect = { x: 400, y: 0, w: 100, h: 80 };
  const pts = [{ x: 0, y: 40 }, { x: 0, y: 150 }, { x: 400, y: 150 }, { x: 400, y: 40 }];
  const valve = { x: 200, y: 150 };

  it("handles on straight segments without the valve", () => {
    const hs = segmentHandles(pts, valve);
    expect(hs.map((h) => [h.index, h.axis])).toEqual([[0, "x"], [2, "x"]]);
    expect(hs[0].at).toEqual({ x: 0, y: 95 });
    // a diagonal segment or a tiny one gets none
    expect(segmentHandles([{ x: 0, y: 0 }, { x: 50, y: 60 }, { x: 60, y: 60 }], { x: 500, y: 500 })).toEqual([]);
  });

  it("a first or last segment slides its end along its stock and stops at the corner", () => {
    const [h0] = segmentHandles(pts, valve);
    expect(moveSegment(pts, h0, 30, src, dst, valve)!.slice(0, 2)).toEqual([{ x: 30, y: 40 }, { x: 30, y: 150 }]);
    expect(moveSegment(pts, h0, 500, src, dst, valve)![0].x).toBe(46);       // the stock's half-width less 4
  });

  it("the valve stays on its pipe with room for its pill", () => {
    const valveNearEnd = { x: 20, y: 150 };
    const [h0] = segmentHandles(pts, valveNearEnd);
    expect(moveSegment(pts, h0, 46, src, dst, valveNearEnd)).toBeNull();     // 26 → 20: too close to the corner
    // an inner segment: the middle run of a five-segment pipe moved down
    const p5 = [{ x: 0, y: 40 }, { x: 0, y: 100 }, { x: 200, y: 100 }, { x: 200, y: 200 }, { x: 400, y: 200 }, { x: 400, y: 40 }];
    const v5 = { x: 300, y: 200 };
    const h = segmentHandles(p5, v5).find((x) => x.index === 1)!;
    expect(h.axis).toBe("y");
    expect(moveSegment(p5, h, 120, src, dst, v5)!.slice(1, 3)).toEqual([{ x: 0, y: 120 }, { x: 200, y: 120 }]);
    // moving the upright next to the valve's run past the valve takes it off the pipe
    const up = segmentHandles(p5, v5).find((x) => x.index === 2)!;
    expect(moveSegment(p5, up, 350, src, dst, v5)).toBeNull();
    expect(moveSegment(p5, up, 250, src, dst, v5)).not.toBeNull();
  });
});
