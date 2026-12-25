// Measures of a diagram's layout, for tests and for comparing layout methods: overlapping boxes,
// crossing lines, total length of the information links, stocks level along their chains.
import type { Point, Variable } from "../doc/types";
import { CLOUD, extraWidth, nodeSize } from "./geometry";
import { cloudNodeId, flowEnds, infoLinksInto } from "./model";
import { overlappingPairs, type OBox } from "./overlaps";

export interface LayoutMetrics {
  /** variables and clouds measured */
  nodes: number;
  /** pairs of boxes (as drawn, with a parameter's value and the badges) that overlap */
  overlaps: number;
  /** pairs of straight lines (information links and pipe legs) that cross */
  crossings: number;
  /** sum of the information links' lengths, centre to centre, in px */
  linkLength: number;
  /** stocks joined by a flow, and how many of those pairs are level (|Δy| < 1 px) */
  chains: number;
  aligned: number;
}

type Seg = [Point, Point, string, string];

function cross(a: Seg, b: Seg): boolean {
  if (a[2] === b[2] || a[2] === b[3] || a[3] === b[2] || a[3] === b[3]) return false;   // meet at a node
  const d = (p: Point, q: Point, r: Point) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
  const d1 = d(b[0], b[1], a[0]), d2 = d(b[0], b[1], a[1]), d3 = d(a[0], a[1], b[0]), d4 = d(a[0], a[1], b[1]);
  return d1 * d2 < 0 && d3 * d4 < 0;
}

/** Count the crossing pairs among segments (a sweep along x, then the exact test). */
export function countCrossings(segs: Seg[]): number {
  const s = segs.map((g) => ({ g, x0: Math.min(g[0].x, g[1].x), x1: Math.max(g[0].x, g[1].x) })).sort((a, b) => a.x0 - b.x0);
  let n = 0;
  for (let i = 0; i < s.length; i++) {
    for (let j = i + 1; j < s.length && s[j].x0 <= s[i].x1; j++) if (cross(s[i].g, s[j].g)) n++;
  }
  return n;
}

/**
 * The metrics of the variables `ids` drawn at `at(id)` (clouds: `at("cloud:<flow>:<end>")`, for
 * a flow end that is no stock of `ids`). Lines leaving `ids` are left out.
 */
export function layoutMetrics(vars: Map<string, Variable>, ids: string[], at: (id: string) => Point | undefined): LayoutMetrics {
  const set = new Set(ids.filter((id) => vars.has(id) && at(id)));
  const boxes: OBox[] = [];
  const centre = new Map<string, Point>();
  for (const id of set) {
    const q = at(id)!;
    centre.set(id, q);
    const v = vars.get(id)!, s = nodeSize(v);
    boxes.push({ id, ...q, w: s.w + extraWidth(v), h: s.h, group: "" });
  }
  const segs: Seg[] = [];
  let chains = 0, aligned = 0;
  for (const [f, e] of flowEnds([...set].map((id) => vars.get(id)!))) {
    const valve = centre.get(f);
    if (!valve) continue;
    const ends = (["source", "sink"] as const).map((end) => {
      const s = e[end];
      if (s && set.has(s)) return s;
      const c = cloudNodeId(f, end), q = at(c);
      if (!q) return null;
      centre.set(c, q);
      boxes.push({ id: c, ...q, ...CLOUD, group: "" });
      return c;
    });
    for (const end of ends) if (end) segs.push([centre.get(end)!, valve, end, f]);
    if (e.source && e.sink && set.has(e.source) && set.has(e.sink)) {
      chains++;
      if (Math.abs(centre.get(e.source)!.y - centre.get(e.sink)!.y) < 1) aligned++;
    }
  }
  let linkLength = 0;
  for (const id of set) {
    for (const l of infoLinksInto(vars.get(id)!, vars)) {
      const a = centre.get(l.from), b = centre.get(l.to);
      if (!a || !b || !set.has(l.from)) continue;
      linkLength += Math.hypot(a.x - b.x, a.y - b.y);
      segs.push([a, b, l.from, l.to]);
    }
  }
  return {
    nodes: boxes.length, overlaps: overlappingPairs(boxes, 0).length, crossings: countCrossings(segs),
    linkLength: Math.round(linkLength), chains, aligned,
  };
}
