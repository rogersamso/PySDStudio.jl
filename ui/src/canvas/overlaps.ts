// Overlap removal with the least movement, for imported diagrams whose labels overlap
// ("Tidy overlaps"). WebCoLa's VPSC solver (Dwyer, Marriott & Stuckey: separation constraints
// solved as a quadratic program) moves boxes apart so that no two overlap while the sum of the
// squared moves stays smallest, one axis after the other: the author's layout stays recognisable.
// Boxes that must not move (the rest of a region when only a selection is tidied) get a very large
// weight. Pure: runs in a web worker (overlaps.worker.ts) or, without workers, in the page.
import { generateXConstraints, generateYConstraints, Rectangle } from "webcola/dist/src/rectangle";
import { Constraint, Solver, Variable } from "webcola/dist/src/vpsc";

/** A box to separate: centre `x, y`, size `w, h`. Boxes of different `group`s never push each
 *  other (one group per region). `fixed` boxes stay where they are. */
export interface OBox { id: string; x: number; y: number; w: number; h: number; group: string; fixed?: boolean }
export interface OPoint { x: number; y: number }
/** Two boxes kept in line along `axis` (a straight pipe leg: a valve and the stock or cloud at that
 *  end, along x for a horizontal pipe): across `axis` they move together (their offset stays), along
 *  it they keep their order and are pushed apart there, never across. */
export interface OTie { a: string; b: string; axis: "x" | "y" }

/** Room kept between two boxes, in px. */
export const OVERLAP_GAP = 8;
const FIXED_WEIGHT = 1e6;

/** Room a pipe leg needs inside its end's edge to count as straight (as geometry.ts routes it). */
const LEVEL_IN = 6;

/**
 * Ties for the straight pipe legs among `legs` (pairs [end, valve]: the stock or cloud at one end of
 * a pipe and its valve), as boxes: level with each other (a horizontal leg, tied along x) or one
 * above the other (vertical, along y). Legs whose boxes are missing or in different groups, and
 * elbowed legs, get none.
 */
export function legTies(boxes: OBox[], legs: [string, string][]): OTie[] {
  const byId = new Map(boxes.map((b) => [b.id, b]));
  const ties: OTie[] = [];
  for (const [end, valve] of legs) {
    const b = byId.get(end), v = byId.get(valve);
    if (!b || !v || b.group !== v.group || end === valve) continue;
    if (Math.abs(v.y - b.y) <= b.h / 2 - LEVEL_IN) ties.push({ a: end, b: valve, axis: "x" });
    else if (Math.abs(v.x - b.x) <= b.w / 2 - LEVEL_IN) ties.push({ a: end, b: valve, axis: "y" });
  }
  return ties;
}

const overlap = (a: OBox, b: OBox, gap: number) =>
  Math.abs(a.x - b.x) * 2 < a.w + b.w + 2 * gap - 1e-6 && Math.abs(a.y - b.y) * 2 < a.h + b.h + 2 * gap - 1e-6;

/** Pairs of overlapping boxes of the same group (with `gap` around each box: 0 = touching is fine).
 *  A sweep along x: about n log n for a diagram. */
export function overlappingPairs(boxes: OBox[], gap = 0): [string, string][] {
  const out: [string, string][] = [];
  const byGroup = new Map<string, OBox[]>();
  for (const b of boxes) { const g = byGroup.get(b.group); if (g) g.push(b); else byGroup.set(b.group, [b]); }
  for (const g of byGroup.values()) {
    const s = [...g].sort((a, b) => a.x - a.w / 2 - (b.x - b.w / 2));
    for (let i = 0; i < s.length; i++) {
      const right = s[i].x + s[i].w / 2 + gap;
      for (let j = i + 1; j < s.length && s[j].x - s[j].w / 2 - gap < right; j++) {
        if (overlap(s[i], s[j], gap)) out.push([s[i].id, s[j].id]);
      }
    }
  }
  return out;
}

// one pass of VPSC along one axis, then the other; returns the new centres
function solve(bs: OBox[], gap: number, xFirst: boolean, ties: OTie[] = []): OPoint[] {
  const half = gap / 2;
  // boxes on the same line (equal centres) get no separation constraint from VPSC's scan: a
  // deterministic jitter of a hundredth of a pixel or so tells them apart
  const j = (i: number) => ((i * 7919) % 101) / 1000;
  const rs = bs.map((b, i) => new Rectangle(b.x + j(i) - b.w / 2 - half, b.x + j(i) + b.w / 2 + half,
    b.y + j(i + 50) - b.h / 2 - half, b.y + j(i + 50) + b.h / 2 + half));
  const weight = (b: OBox) => (b.fixed ? FIXED_WEIGHT : 1);
  const index = new Map(bs.map((b, i) => [b.id, i]));
  const pairs = ties.map((t) => [index.get(t.a), index.get(t.b), t.axis] as const)
    .filter((t): t is [number, number, "x" | "y"] => t[0] !== undefined && t[1] !== undefined && t[0] !== t[1]);
  const axis = (x: boolean) => {
    const vs = rs.map((r, i) => new Variable(x ? r.cx() : r.cy(), weight(bs[i])));
    let cs = (x ? generateXConstraints : generateYConstraints)(rs, vs);
    if (pairs.length) {
      const c = (r: Rectangle) => (x ? r.cx() : r.cy()), size = (r: Rectangle) => (x ? r.width() : r.height());
      // across a tie: no separation between the pair, they move as one
      const across = new Set<string>();
      for (const [a, b, ax] of pairs) if ((ax === "x") !== x) across.add(`${a},${b}`).add(`${b},${a}`);
      const vi = new Map(vs.map((v, i) => [v, i]));
      if (across.size) cs = cs.filter((k) => !across.has(`${vi.get(k.left)},${vi.get(k.right)}`));
      for (const [a, b, ax] of pairs) {
        const [l, r] = c(rs[a]) <= c(rs[b]) ? [a, b] : [b, a];
        if ((ax === "x") === x) cs.push(new Constraint(vs[l], vs[r], (size(rs[l]) + size(rs[r])) / 2));   // along: apart, in order
        else cs.push(new Constraint(vs[l], vs[r], c(rs[r]) - c(rs[l]), true));                               // across: offset kept
      }
    }
    new Solver(vs, cs).solve();
    vs.forEach((v, i) => (x ? rs[i].setXCentre(v.position()) : rs[i].setYCentre(v.position())));
  };
  axis(xFirst);
  axis(!xFirst);
  return rs.map((r) => ({ x: r.cx(), y: r.cy() }));
}

const moved2 = (bs: OBox[], ps: OPoint[]) => bs.reduce((s, b, i) => s + (ps[i].x - b.x) ** 2 + (ps[i].y - b.y) ** 2, 0);
const at = (bs: OBox[], ps: OPoint[]) => bs.map((b, i) => ({ ...b, x: ps[i].x, y: ps[i].y }));
// apart with the gap, give or take the rounding to whole pixels
const separated = (bs: OBox[], ps: OPoint[], gap: number) => !overlappingPairs(at(bs, ps), Math.max(0, gap - 1)).length;

/** New centres with no overlaps. VPSC's first axis only separates the pairs that are cheaper to
 *  separate along it and leaves the rest to the second, which separates every pair still
 *  overlapping; so x then y (as WebCoLa does) always works, and y then x is kept only when it does
 *  too and moves less. A rare leftover (boxes almost on top of each other) gets another round. */
function separate(bs: OBox[], gap: number, ties: OTie[] = []): OPoint[] {
  const xy = solve(bs, gap, true, ties), yx = solve(bs, gap, false, ties);
  const ok = [xy, yx].filter((ps) => separated(bs, ps, gap));
  if (ok.length) return ok.reduce((a, b) => (moved2(bs, b) < moved2(bs, a) ? b : a));
  let ps = xy;
  for (let round = 0; round < 3 && !separated(bs, ps, gap); round++) ps = solve(at(bs, ps), gap, true, ties);
  return ps;
}

/**
 * New centres for the movable boxes that overlap (with `gap`), so that none overlaps another of its
 * group. Each group is solved on its own, both axis orders are tried, and the one that moves the
 * boxes least wins. Boxes that don't move (by half a pixel or more) are left out of the result.
 * `ties`: pairs kept in line (see OTie), such as a valve and the stocks its straight pipe joins.
 */
export function removeOverlaps(boxes: OBox[], gap = OVERLAP_GAP, ties: OTie[] = []): Map<string, OPoint> {
  const out = new Map<string, OPoint>();
  const byGroup = new Map<string, OBox[]>();
  for (const b of boxes) { const g = byGroup.get(b.group); if (g) g.push(b); else byGroup.set(b.group, [b]); }
  for (const g of byGroup.values()) {
    if (g.length < 2 || g.every((b) => b.fixed) || !overlappingPairs(g, gap).length) continue;
    const ids = new Set(g.map((b) => b.id));
    const best = separate(g, gap, ties.filter((t) => ids.has(t.a) && ids.has(t.b)));
    g.forEach((box, i) => {
      if (box.fixed) return;
      const q = best[i];
      if (Math.hypot(q.x - box.x, q.y - box.y) >= 0.5) out.set(box.id, { x: Math.round(q.x), y: Math.round(q.y) });
    });
  }
  return out;
}

/** Total distance the boxes move to their new centres. */
export function displacement(boxes: OBox[], moves: Map<string, OPoint>): number {
  let d = 0;
  for (const b of boxes) { const q = moves.get(b.id); if (q) d += Math.hypot(q.x - b.x, q.y - b.y); }
  return d;
}
