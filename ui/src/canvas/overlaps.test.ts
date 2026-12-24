// Overlap removal (pure geometry): no overlaps after, little movement, fixed boxes stay, groups apart.
import { describe, expect, it } from "vitest";
import { displacement, OVERLAP_GAP, overlappingPairs, removeOverlaps, type OBox } from "./overlaps";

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
