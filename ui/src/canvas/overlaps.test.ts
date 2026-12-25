// Overlap removal (pure geometry): no overlaps after, little movement, fixed boxes stay, groups apart.
import { describe, expect, it } from "vitest";
import { displacement, OVERLAP_GAP, overlappingPairs, removeOverlaps, type OBox, type OTie } from "./overlaps";

const box = (id: string, x: number, y: number, w = 100, h = 28, extra: Partial<OBox> = {}): OBox =>
  ({ id, x, y, w, h, group: "g", ...extra });

/** The boxes at their new centres. */
const apply = (bs: OBox[], moves: Map<string, { x: number; y: number }>) =>
  bs.map((b) => ({ ...b, ...(moves.get(b.id) ?? {}) }));

// a deterministic pseudo-random sequence
function rng(seed: number) {
  let s = seed;
  return () => ((s = (s * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
}

describe("overlappingPairs", () => {
  it("finds overlaps within a group; touching is not overlapping; gap widens boxes", () => {
    const bs = [box("a", 0, 0), box("b", 60, 10), box("c", 100, 0), box("d", 60, 10, 100, 28, { group: "other" })];
    expect(overlappingPairs(bs)).toEqual([["a", "b"], ["b", "c"]]);        // a and c touch: fine
    expect(overlappingPairs(bs, 1)).toContainEqual(["a", "c"]);
    expect(overlappingPairs([])).toEqual([]);
  });
});

describe("removeOverlaps", () => {
  it("two boxes: each moves half of the overlap (plus the gap), along the shorter way", () => {
    const bs = [box("a", 0, 0), box("b", 0, 20)];                  // stacked, 8 px of 28 apart: y is shorter
    const m = removeOverlaps(bs);
    const after = apply(bs, m);
    expect(overlappingPairs(after, OVERLAP_GAP - 1)).toEqual([]);
    expect(after[0].x).toBe(0);
    expect(after[1].x).toBe(0);                                     // moved along y only
    const need = 28 + OVERLAP_GAP - 20;                             // 16 px in all
    expect(displacement(bs, m)).toBeGreaterThanOrEqual(need - 1);
    expect(displacement(bs, m)).toBeLessThanOrEqual(need + 1);
    expect(Math.abs(after[0].y + 8)).toBeLessThanOrEqual(1);        // split evenly
  });

  it("side by side boxes move along x", () => {
    const bs = [box("a", 0, 0, 100, 60), box("b", 90, 0, 100, 60)];
    const after = apply(bs, removeOverlaps(bs));
    expect(after.map((b) => b.y)).toEqual([0, 0]);
    expect(after[1].x - after[0].x).toBeGreaterThanOrEqual(100 + OVERLAP_GAP - 1);
  });

  it("boxes that don't overlap stay put and are left out", () => {
    const bs = [box("a", 0, 0), box("b", 300, 0), box("c", 0, 200)];
    expect(removeOverlaps(bs).size).toBe(0);
    const some = [...bs, box("d", 10, 5)];
    const m = removeOverlaps(some);
    expect([...m.keys()].sort()).toEqual(["a", "d"]);              // only the pair that overlapped
  });

  it("a crowded diagram: no overlaps after, and far less movement than starting over", () => {
    const r = rng(7);
    const bs: OBox[] = Array.from({ length: 120 }, (_, i) =>
      box(`v${i}`, Math.round(r() * 1400), Math.round(r() * 900), 60 + Math.round(r() * 120), 28));
    const before = overlappingPairs(bs).length;
    expect(before).toBeGreaterThan(20);
    const m = removeOverlaps(bs);
    const after = apply(bs, m);
    expect(overlappingPairs(after)).toEqual([]);
    // movement: on average well under a box's size per box moved, and the order kept on the whole
    const avg = displacement(bs, m) / m.size;
    expect(avg).toBeLessThan(80);
    const left = (i: number, j: number) => bs[i].x < bs[j].x;
    let kept = 0, pairs = 0;
    for (let i = 0; i < bs.length; i += 3) for (let j = i + 1; j < bs.length; j += 5) {
      if (Math.abs(bs[i].x - bs[j].x) < 150) continue;
      pairs++;
      if (left(i, j) === (after[i].x < after[j].x)) kept++;
    }
    expect(kept / pairs).toBeGreaterThan(0.95);                   // the layout stays recognisable
  });

  it("fixed boxes don't move: the others make room", () => {
    const bs = [box("wall", 0, 0, 200, 100, { fixed: true }), box("a", 50, 20), box("b", -50, 30)];
    const m = removeOverlaps(bs);
    expect(m.has("wall")).toBe(false);
    expect(overlappingPairs(apply(bs, m), OVERLAP_GAP - 1)).toEqual([]);
    expect(removeOverlaps([box("x", 0, 0, 100, 28, { fixed: true }), box("y", 5, 5, 100, 28, { fixed: true })]).size).toBe(0);
  });

  it("groups (regions) are solved apart: boxes of two regions never push each other", () => {
    const bs = [box("a", 0, 0), box("b", 10, 0, 100, 28, { group: "h" })];
    expect(removeOverlaps(bs).size).toBe(0);
    expect(removeOverlaps([box("only", 0, 0)]).size).toBe(0);
  });

  it("a gap of 0: just apart; positions are whole pixels", () => {
    const bs = [box("a", 0, 0), box("b", 30.4, 3.3)];
    const m = removeOverlaps(bs, 0);
    for (const q of m.values()) expect([Number.isInteger(q.x), Number.isInteger(q.y)]).toEqual([true, true]);
    expect(overlappingPairs(apply(bs, m), 0).length).toBe(0);
  });
});

describe("removeOverlaps with ties (straight pipe legs)", () => {
  it("a valve on its stock, tied along x: pushed out sideways, never above or below, the offset kept", () => {
    const stock = box("s", 0, 0, 160, 84), valve = box("v", 50, 5, 150, 26);
    const free = apply([stock, valve], removeOverlaps([stock, valve]));
    expect(free[1].y).not.toBe(5);                                    // without the tie: the short way, in y
    const tie: OTie = { a: "s", b: "v", axis: "x" };
    const m = apply([stock, valve], removeOverlaps([stock, valve], OVERLAP_GAP, [tie]));
    expect(m[1].y - m[0].y).toBe(5);
    expect(m[1].x - m[0].x).toBeGreaterThanOrEqual((160 + 150) / 2 + OVERLAP_GAP - 1);
    expect(overlappingPairs(m, OVERLAP_GAP - 1)).toEqual([]);
  });

  it("the order along the tie is kept: a valve left of its stock stays left", () => {
    const bs = [box("s", 0, 0, 160, 84), box("v", -20, 0, 150, 26)];
    const m = apply(bs, removeOverlaps(bs, OVERLAP_GAP, [{ a: "v", b: "s", axis: "x" }]));
    expect(m[1].x).toBeLessThan(m[0].x);
    expect(m[1].y).toBe(m[0].y);
  });

  it("tied along y (a vertical pipe): pushed apart up or down, the x offset kept", () => {
    const bs = [box("s", 0, 0, 160, 84), box("v", 3, 30, 60, 26)];
    const m = apply(bs, removeOverlaps(bs, OVERLAP_GAP, [{ a: "s", b: "v", axis: "y" }]));
    expect(m[1].x - m[0].x).toBe(3);
    expect(m[1].y).toBeGreaterThan(m[0].y);
    expect(overlappingPairs(m, OVERLAP_GAP - 1)).toEqual([]);
  });

  it("a fixed stock holds its valve level; a third box pushing the valve moves the valve along, not across", () => {
    const bs = [box("s", 0, 0, 160, 84, { fixed: true }), box("v", 160, 0, 120, 26), box("a", 170, 10, 100, 28)];
    const m = apply(bs, removeOverlaps(bs, OVERLAP_GAP, [{ a: "s", b: "v", axis: "x" }]));
    expect(m[0]).toEqual(bs[0]);
    expect(m[1].y).toBe(0);
    expect(overlappingPairs(m, OVERLAP_GAP - 1)).toEqual([]);
  });

  it("ties to boxes of another group, unknown ids or a box itself are ignored", () => {
    const bs = [box("s", 0, 0, 160, 84), box("v", 50, 5, 150, 26), box("o", 50, 5, 100, 28, { group: "h" })];
    const ties: OTie[] = [{ a: "s", b: "o", axis: "x" }, { a: "s", b: "nope", axis: "x" }, { a: "v", b: "v", axis: "y" }];
    expect(removeOverlaps(bs, OVERLAP_GAP, ties)).toEqual(removeOverlaps(bs));
  });
});
