import { describe, expect, it } from "vitest";
import { clearOf, freshRoute, nearestOnPolyline, onRoute, pipeRoute, routeHits, type Rect } from "./geometry";
import type { Point } from "../doc/types";

const orth = (pts: Point[]) => pts.every((p, i) => i === 0 || p.x === pts[i - 1].x || p.y === pts[i - 1].y);
const inside = (r: Rect, p: Point) => Math.abs(p.x - r.x) <= r.w / 2 + 0.5 && Math.abs(p.y - r.y) <= r.h / 2 + 0.5;
/** the segment the valve sits on, and its direction */
function valveSegment(pts: Point[], v: Point) {
  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i], b = pts[i + 1];
    if (a.y === b.y && a.y === v.y && v.x >= Math.min(a.x, b.x) && v.x <= Math.max(a.x, b.x)) return { a, b, axis: "x" };
    if (a.x === b.x && a.x === v.x && v.y >= Math.min(a.y, b.y) && v.y <= Math.max(a.y, b.y)) return { a, b, axis: "y" };
  }
  return null;
}

const stock: Rect = { x: 360, y: 230, w: 162, h: 96 };
const cloud: Rect = { x: 860, y: 230, w: 40, h: 40 };

describe("pipe routes keep the valve on the pipe", () => {
  it.each([
    ["level", { x: 620, y: 230 }],
    ["valve dragged up", { x: 645, y: 140 }],
    ["valve dragged down", { x: 600, y: 420 }],
    ["valve near the sink", { x: 800, y: 120 }],
    ["valve above the stock", { x: 380, y: 40 }],
    ["valve left of everything", { x: 150, y: 300 }],
  ])("%s", (_name, v) => {
    const pill = { ...v, w: 140, h: 26 };
    const r = freshRoute(stock, pill, cloud);
    expect(orth(r)).toBe(true);
    expect(onRoute(r, v, 0.5)).toBe(true);
    expect(inside(stock, r[0])).toBe(true);
    expect(inside(cloud, r[r.length - 1])).toBe(true);
  });

  it("the valve sits on a horizontal run with room for its pill when the ends are left and right", () => {
    const v = { x: 645, y: 140, w: 140, h: 26 };
    const r = freshRoute(stock, v, cloud);
    const seg = valveSegment(r, v)!;
    expect(seg.axis).toBe("x");
    expect(Math.min(seg.a.x, seg.b.x)).toBeLessThanOrEqual(v.x - 70);
    expect(Math.max(seg.a.x, seg.b.x)).toBeGreaterThanOrEqual(v.x + 70);
  });

  it("a vertical run when the ends are above and below", () => {
    const top: Rect = { x: 300, y: 0, w: 120, h: 60 }, bottom: Rect = { x: 340, y: 600, w: 120, h: 60 };
    const v = { x: 500, y: 300 };
    const r = freshRoute(top, v, bottom);
    expect(valveSegment(r, v)!.axis).toBe("y");
  });

  it("a saved route is used only while the valve is on it", () => {
    const saved = [{ x: 441, y: 230 }, { x: 840, y: 230 }];
    expect(pipeRoute(stock, { x: 620, y: 230 }, cloud, saved)).toBe(saved);
    const r = pipeRoute(stock, { x: 645, y: 140 }, cloud, saved);
    expect(r).not.toBe(saved);
    expect(onRoute(r, { x: 645, y: 140 }, 0.5)).toBe(true);
  });

  it("goes around a node when it cheaply can", () => {
    const v = { x: 645, y: 140, w: 140, h: 26 };
    const plain = freshRoute(stock, v, cloud);
    // a pill right where the default left elbow climbs
    const seg = plain.find((p, i) => i > 0 && p.x === plain[i - 1].x)!;
    const obstacle: Rect = { x: seg.x, y: 185, w: 60, h: 28 };
    expect(routeHits(plain, [obstacle])).toBe(1);
    const avoided = freshRoute(stock, v, cloud, [obstacle]);
    expect(routeHits(avoided, [obstacle])).toBe(0);
    expect(onRoute(avoided, v, 0.5)).toBe(true);
  });

  it("never doubles back on itself (the valve at the tip of a spike)", () => {
    const cases: [Rect, Point, Rect][] = [
      [{ x: 407, y: 330, w: 162, h: 96 }, { x: 711, y: 155, w: 140, h: 26 } as Point, { x: 790, y: 322, w: 40, h: 40 }],
      [stock, { x: 380, y: 40, w: 140, h: 26 } as Point, cloud],
      [stock, { x: 860, y: 60, w: 140, h: 26 } as Point, cloud],
    ];
    for (const [a, v, b] of cases) {
      const r = freshRoute(a, v, b);
      expect(onRoute(r, v, 0.5)).toBe(true);
      for (let i = 1; i + 1 < r.length; i++) {
        const d1 = { x: Math.sign(r[i].x - r[i - 1].x), y: Math.sign(r[i].y - r[i - 1].y) };
        const d2 = { x: Math.sign(r[i + 1].x - r[i].x), y: Math.sign(r[i + 1].y - r[i].y) };
        expect(d1.x === -d2.x && d1.y === -d2.y).toBe(false);
      }
    }
  });

  it("slides along a polyline", () => {
    const pts = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }];
    expect(nearestOnPolyline(pts, { x: 40, y: 30 })).toEqual({ x: 40, y: 0 });
    expect(nearestOnPolyline(pts, { x: 130, y: 60 })).toEqual({ x: 100, y: 60 });
  });
});

describe("pipe limits", () => {
  const stock: Rect = { x: 300, y: 200, w: 140, h: 84 };
  it("a valve dropped onto a node moves just clear of it", () => {
    const v: Rect = { x: 320, y: 210, w: 100, h: 26 };
    const q = clearOf(v, [stock]);
    expect(Math.abs(q.y - stock.y) >= (stock.h + v.h) / 2 || Math.abs(q.x - stock.x) >= (stock.w + v.w) / 2).toBe(true);
    expect(q).toEqual({ x: 320, y: 200 + 42 + 13 + 10 });      // the nearest side: below
    expect(clearOf({ x: 600, y: 200, w: 100, h: 26 }, [stock])).toEqual({ x: 600, y: 200 });
  });
  it("a second pipe into the same side of a stock enters beside the first, not on its stub", () => {
    // two flows from the upper left both come down into the stock's top
    const first = freshRoute({ x: 0, y: 100, w: 40, h: 40 }, { x: 120, y: 100, w: 90, h: 26 } as Point, stock);
    const end = first[first.length - 1];
    expect(end.y).toBe(stock.y - stock.h / 2);
    const cloudB: Rect = { x: 0, y: 40, w: 40, h: 40 };
    const v2 = { x: 120, y: 40, w: 90, h: 26 } as Point;
    const plain = freshRoute(cloudB, v2, stock);
    expect(plain[plain.length - 1]).toEqual(end);             // the same stub
    const second = freshRoute(cloudB, v2, stock, [], [end]);
    const e2 = second[second.length - 1];
    expect(e2.y).toBe(end.y);                                 // still the top ...
    expect(Math.abs(e2.x - end.x)).toBeGreaterThanOrEqual(16); // ... beside the first
    expect(onRoute(second, v2, 0.5)).toBe(true);
    expect(orth(second)).toBe(true);
  });
  it("without taken entries routes are as before", () => {
    const v = { x: 120, y: 100, w: 90, h: 26 } as Point;
    const c: Rect = { x: 0, y: 100, w: 40, h: 40 };
    expect(freshRoute(c, v, stock, undefined, [])).toEqual(freshRoute(c, v, stock));
  });
});
