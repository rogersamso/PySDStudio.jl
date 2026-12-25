// The module overview: how regions (components) and modules are arranged on the map, by the links
// between them. Siblings (the regions and submodules of one module, or the top-level ones) are
// either laid out in layers, those that feed others to the left (ELK layered), or, when few of
// them are linked, packed as rectangles (ELK rectpacking): with few links an arrangement by links
// would only spread the cards out. Modules are arranged inside out: a module's size is that of its
// arranged children, plus its title band.
//
// Pure (no DOM, no store): ELK runs in its web workers in the browser (getElk, autolayout.ts).
import type { ELK, ElkNode } from "elkjs/lib/elk-api";
import type { Point, Variable } from "../doc/types";
import { MODULE_PAD, MODULE_TITLE } from "./build";
import { isModule, type Hierarchy } from "./hierarchy";
import { flowEnds } from "./model";

/** Links from one region (or module) to another, with how many information links and pipes they
 *  stand for. */
export interface OEdge { from: string; to: string; count: number }
export type Arrangement = "layered" | "packed";
export interface OBox { key: string; x: number; y: number; w: number; h: number }

/** The links between regions: every dependency and pipe whose two ends are in different regions
 *  (`regionOf` → undefined: left out), one entry per ordered pair. */
export function regionEdges(vars: Map<string, Variable>, regionOf: (id: string) => string | undefined): OEdge[] {
  const counts = new Map<string, number>();
  const bump = (a?: string, b?: string) => {
    if (!a || !b || a === b) return;
    const k = `${a}\u0000${b}`;
    counts.set(k, (counts.get(k) ?? 0) + 1);
  };
  for (const v of vars.values()) {
    const pipes = new Set([...(v.inflows ?? []), ...(v.outflows ?? [])]);
    for (const d of v.deps ?? []) if (d !== v.id && !pipes.has(d) && vars.has(d)) bump(regionOf(d), regionOf(v.id));
  }
  for (const [f, e] of flowEnds(vars.values())) {
    if (e.source) bump(regionOf(e.source), regionOf(f));
    if (e.sink) bump(regionOf(f), regionOf(e.sink));
  }
  return [...counts].map(([k, count]) => { const [from, to] = k.split("\u0000"); return { from, to, count }; });
}

/** The edges between `keys` (siblings) that `edges` between leaves add up to: each leaf counts
 *  for the sibling it is inside (`up`: the leaf's ancestor among the siblings, or undefined). */
export function liftEdges(edges: OEdge[], up: (leaf: string) => string | undefined): OEdge[] {
  const counts = new Map<string, number>();
  for (const e of edges) {
    const a = up(e.from), b = up(e.to);
    if (!a || !b || a === b) continue;
    const k = `${a}\u0000${b}`;
    counts.set(k, (counts.get(k) ?? 0) + e.count);
  }
  return [...counts].map(([k, count]) => { const [from, to] = k.split("\u0000"); return { from, to, count }; });
}

/** Layers when at least half the boxes (rounded up, less one) are linked pairs; else packing.
 *  One box: packed. */
export function chooseArrangement(n: number, edges: OEdge[]): Arrangement {
  if (n < 2) return "packed";
  const pairs = new Set(edges.filter((e) => e.from !== e.to).map((e) => [e.from, e.to].sort().join("\u0000")));
  return pairs.size >= Math.max(1, Math.ceil((n - 1) / 2)) ? "layered" : "packed";
}

const NO_PAD = "[top=0,left=0,bottom=0,right=0]";
/** A layered arrangement of more than WRAP_MIN boxes, WRAP_RATIO times wider than tall or more, is
 *  wrapped into rows (wrapLayers). */
export const WRAP_RATIO = 2, WRAP_MIN = 3;

/**
 * Top-left positions for boxes of the given sizes, `gap` apart, and the size of the whole: layered
 * left to right by `edges` (of each pair of boxes only the direction with more links counts, so
 * what feeds the other is on its left; wrapped into rows when that is much wider than tall: see
 * WRAP_RATIO), or rectangle packing (about 1.6 times as wide as tall).
 * Deterministic: the order of `boxes` breaks ties.
 */
export async function arrangeBoxes(elk: ELK, boxes: { key: string; w: number; h: number }[], edges: OEdge[], gap: number,
  how: Arrangement = chooseArrangement(boxes.length, edges)): Promise<{ at: Map<string, Point>; w: number; h: number; how: Arrangement }> {
  if (!boxes.length) return { at: new Map(), w: 0, h: 0, how };
  if (boxes.length === 1) return { at: new Map([[boxes[0].key, { x: 0, y: 0 }]]), w: boxes[0].w, h: boxes[0].h, how };
  const keys = new Set(boxes.map((b) => b.key));
  const children: ElkNode[] = boxes.map((b) => ({ id: b.key, width: b.w, height: b.h }));
  let root: ElkNode;
  if (how === "layered") {
    const net = new Map<string, number>();
    for (const e of edges) if (keys.has(e.from) && keys.has(e.to) && e.from !== e.to) net.set(`${e.from}\u0000${e.to}`, (net.get(`${e.from}\u0000${e.to}`) ?? 0) + e.count);
    const es = [...net].filter(([k, c]) => { const [a, b] = k.split("\u0000"); const back = net.get(`${b}\u0000${a}`) ?? 0; return c > back || (c === back && a < b); })
      .map(([k], i) => { const [a, b] = k.split("\u0000"); return { id: `e${i}`, sources: [a], targets: [b] }; });
    root = {
      id: "root", children, edges: es, layoutOptions: {
        "elk.algorithm": "layered", "elk.direction": "RIGHT", "elk.padding": NO_PAD,
        "elk.spacing.nodeNode": String(gap), "elk.layered.spacing.nodeNodeBetweenLayers": String(gap),
        "elk.spacing.componentComponent": String(gap), "elk.separateConnectedComponents": "true",
        "elk.layered.nodePlacement.strategy": "NETWORK_SIMPLEX", "elk.layered.cycleBreaking.strategy": "GREEDY",
        "elk.layered.considerModelOrder.strategy": "NODES_AND_EDGES", "elk.randomSeed": "1",
      },
    };
  } else {
    root = { id: "root", children, layoutOptions: { "elk.algorithm": "rectpacking", "elk.padding": NO_PAD, "elk.spacing.nodeNode": String(gap), "elk.aspectRatio": "1.6" } };
  }
  const g = await elk.layout(root);
  const at = new Map<string, Point>();
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const c of g.children ?? []) {
    at.set(c.id, { x: c.x ?? 0, y: c.y ?? 0 });
    x0 = Math.min(x0, c.x ?? 0); y0 = Math.min(y0, c.y ?? 0);
    x1 = Math.max(x1, (c.x ?? 0) + (c.width ?? 0)); y1 = Math.max(y1, (c.y ?? 0) + (c.height ?? 0));
  }
  for (const q of at.values()) { q.x = Math.round(q.x - x0); q.y = Math.round(q.y - y0); }
  const out = { at, w: Math.round(x1 - x0), h: Math.round(y1 - y0), how };
  // a long chain of layers, much wider than tall, wraps into rows (so the overview fits a screen)
  return how === "layered" && boxes.length > WRAP_MIN && out.w > WRAP_RATIO * out.h ? { ...wrapLayers(out.at, boxes, gap), how } : out;
}

/**
 * Layers (the columns of a layered arrangement, left to right) cut into rows read like text: the
 * first layers in the top row, the next below, each layer's boxes stacked in their order. The
 * number of rows is the one that brings the whole closest to 1.6 times as wide as tall.
 */
export function wrapLayers(at: Map<string, Point>, boxes: { key: string; w: number; h: number }[], gap: number): { at: Map<string, Point>; w: number; h: number } {
  const size = new Map(boxes.map((b) => [b.key, b]));
  // layers: boxes whose left edges are within a gap of each other, left to right
  const byX = [...at].sort((a, b) => a[1].x - b[1].x || a[1].y - b[1].y);
  const layers: string[][] = [];
  let lastX = -Infinity;
  for (const [k, q] of byX) {
    if (q.x - lastX > gap / 2) layers.push([]);
    layers[layers.length - 1].push(k);
    lastX = q.x;
  }
  for (const l of layers) l.sort((a, b) => at.get(a)!.y - at.get(b)!.y);
  const lw = layers.map((l) => Math.max(...l.map((k) => size.get(k)!.w)));
  const lh = layers.map((l) => l.reduce((s, k) => s + size.get(k)!.h, 0) + gap * (l.length - 1));
  /** rows of consecutive layers, each about `width` wide */
  const cut = (width: number) => {
    const rows: number[][] = [[]];
    let x = 0;
    layers.forEach((_, i) => {
      if (rows[rows.length - 1].length && x + lw[i] > width) { rows.push([]); x = 0; }
      rows[rows.length - 1].push(i);
      x += lw[i] + gap;
    });
    return rows;
  };
  const measure = (rows: number[][]) => ({
    w: Math.max(...rows.map((r) => r.reduce((s, i) => s + lw[i], 0) + gap * (r.length - 1))),
    h: rows.reduce((s, r) => s + Math.max(...r.map((i) => lh[i])), 0) + gap * (rows.length - 1),
  });
  const total = lw.reduce((s, w) => s + w, 0) + gap * (layers.length - 1);
  let best: number[][] = [layers.map((_, i) => i)], bestCost = Infinity;
  for (let k = 1; k <= layers.length; k++) {
    const rows = cut(Math.max(...lw, total / k));
    const m = measure(rows);
    const cost = Math.abs(Math.log(m.w / m.h / 1.6));
    if (cost < bestCost - 1e-9) { best = rows; bestCost = cost; }
  }
  const out = new Map<string, Point>();
  let y = 0;
  for (const r of best) {
    let x = 0;
    for (const i of r) {
      let yy = y;
      for (const k of layers[i]) { out.set(k, { x, y: yy }); yy += size.get(k)!.h + gap; }
      x += lw[i] + gap;
    }
    y += Math.max(...r.map((i) => lh[i])) + gap;
  }
  return { at: out, ...measure(best) };
}

export interface Nested { w: number; h: number; place: (x: number, y: number) => void; /** how each module (and "" the top) was arranged */ how: Map<string, Arrangement> }

/**
 * Nested arrangement (the dependency-aware counterpart of packNested): every module is its
 * children arranged by the links between them (arrangeBoxes) inside its padding and title band,
 * the roots likewise. `edges`: links between leaves. Same callbacks as packNested.
 */
export async function arrangeNested(
  elk: ELK, h: Hierarchy, roots: string[], include: (leaf: string) => boolean,
  leafSize: (k: string) => { w: number; h: number },
  placeLeaf: (k: string, x: number, y: number) => void,
  placeModule: (k: string, box: { x: number; y: number; w: number; h: number }) => void,
  order: (a: string, b: string) => number, edges: OEdge[], gaps = { module: 160, top: 320 },
): Promise<Nested> {
  const has = (k: string): boolean => (isModule(k) ? (h.children.get(k) ?? []).some(has) : include(k));
  const sortKeys = (ks: string[]) => ks.sort((a, b) => (isModule(a) === isModule(b) ? order(a, b) : isModule(a) ? -1 : 1));
  const how = new Map<string, Arrangement>();
  interface Box { key: string; w: number; h: number; place: (x: number, y: number) => void }
  /** the ancestor of `leaf` among the children of `parent` (undefined: not inside it) */
  const under = (parent: string | undefined, leaf: string): string | undefined => {
    let k: string | undefined = leaf;
    for (let guard = 0; k && guard < 50; guard++) {
      const pk = h.parent.get(k);
      if (pk === parent) return k;
      k = pk;
    }
    return undefined;
  };
  const group = async (parent: string | undefined, kids: string[], gap: number) => {
    const boxes = await Promise.all(kids.map(boxOf));
    const set = new Set(kids);
    const lifted = liftEdges(edges, (leaf) => { const k = under(parent, leaf); return k && set.has(k) ? k : undefined; });
    const r = await arrangeBoxes(elk, boxes, lifted, gap);
    how.set(parent ?? "", r.how);
    return { w: r.w, h: r.h, place: (x: number, y: number) => boxes.forEach((b) => { const q = r.at.get(b.key)!; b.place(x + q.x, y + q.y); }) };
  };
  async function boxOf(k: string): Promise<Box> {
    if (!isModule(k)) { const s = leafSize(k); return { key: k, ...s, place: (x, y) => placeLeaf(k, x, y) }; }
    const g = await group(k, sortKeys((h.children.get(k) ?? []).filter(has)), gaps.module);
    const w = g.w + 2 * MODULE_PAD, hh = g.h + 2 * MODULE_PAD + MODULE_TITLE;
    return { key: k, w, h: hh, place: (x, y) => { g.place(x + MODULE_PAD, y + MODULE_PAD + MODULE_TITLE); placeModule(k, { x, y, w, h: hh }); } };
  }
  const top = await group(undefined, sortKeys(roots.filter(has)), gaps.top);
  // roots may sit inside a module (a part of the tree): their siblings are those roots
  return { ...top, how };
}

export interface OverviewMetrics {
  /** sibling boxes compared */
  boxes: number;
  /** pairs of sibling boxes that overlap */
  overlaps: number;
  /** pairs of links between siblings (one line per linked pair, centre to centre) that cross */
  crossings: number;
  /** links × distance between the centres of their boxes, in px (shorter = related boxes closer) */
  length: number;
  /** links that go against the reading order: into a box above the source's row, or in its row
   *  (the boxes overlap in height) and further left */
  backward: number;
  /** links in all */
  links: number;
}

/** Measures of an overview: each module's children (and the top level) with the links between them. */
export function overviewMetrics(h: Hierarchy, boxes: Map<string, OBox>, edges: OEdge[]): OverviewMetrics {
  const m: OverviewMetrics = { boxes: 0, overlaps: 0, crossings: 0, length: 0, backward: 0, links: 0 };
  const parents = [undefined, ...h.modules];
  for (const parent of parents) {
    const kids = (parent ? h.children.get(parent) ?? [] : [...boxes.keys()].filter((k) => !h.parent.get(k))).filter((k) => boxes.has(k));
    if (kids.length < 2) continue;
    m.boxes += kids.length;
    const set = new Set(kids);
    const up = (leaf: string) => { let k: string | undefined = leaf; while (k && !set.has(k)) k = h.parent.get(k); return k; };
    const lifted = liftEdges(edges, up);
    const c = (k: string) => { const b = boxes.get(k)!; return { x: b.x + b.w / 2, y: b.y + b.h / 2 }; };
    for (let i = 0; i < kids.length; i++) for (let j = i + 1; j < kids.length; j++) {
      const a = boxes.get(kids[i])!, b = boxes.get(kids[j])!;
      if (a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h) m.overlaps++;
    }
    const pairs = new Map<string, [string, string]>();
    for (const e of lifted) {
      const p = c(e.from), q = c(e.to);
      m.length += e.count * Math.hypot(q.x - p.x, q.y - p.y);
      m.links += e.count;
      // reading order: a box above the source's row, or in it (overlapping heights) and to the left
      const a = boxes.get(e.from)!, b = boxes.get(e.to)!;
      if (b.y + b.h <= a.y || (b.y < a.y + a.h && q.x < p.x - 1)) m.backward += e.count;
      pairs.set([e.from, e.to].sort().join("\u0000"), [e.from, e.to]);
    }
    const segs = [...pairs.values()];
    for (let i = 0; i < segs.length; i++) for (let j = i + 1; j < segs.length; j++) {
      const [a, b] = segs[i], [cc, d] = segs[j];
      if (a === cc || a === d || b === cc || b === d) continue;
      const p1 = c(a), p2 = c(b), p3 = c(cc), p4 = c(d);
      const o = (p: Point, q: Point, r: Point) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
      if (o(p3, p4, p1) * o(p3, p4, p2) < 0 && o(p1, p2, p3) * o(p1, p2, p4) < 0) m.crossings++;
    }
  }
  m.length = Math.round(m.length);
  return m;
}
