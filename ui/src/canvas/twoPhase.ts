// Two-phase automatic layout of a stock-and-flow diagram, for models without a sketch.
//
// Phase 1, the backbone: stocks, flows and clouds, laid out by ELK's layered algorithm with the
// pipes as edges (material runs left to right, valves level with their stocks).
// Phase 2, the rest: auxiliaries, parameters, lookups, data… placed around the fixed backbone by
// WebCoLa's constrained stress majorization (Dwyer, Koren & Marriott), with the information links
// as springs of a set length and non-overlap constraints, so links stay short and stocks stay
// where phase 1 put them. VPSC (overlaps.ts) then guarantees no two boxes overlap.
//
// The diagram is cut into blocks: each material chain (a connected set of stocks and flows) with
// the variables closest to it, and each group of variables that touches no stock. Blocks are laid
// out one by one and then arranged by ELK (layered, top to bottom, so linked blocks sit together).
//
// For lenses (LOptions): the focus of a block with no stock goes in the middle, and a small graph is
// also drawn with the plain layered layout (layeredDrawing), the one with fewer crossings kept.
//
// Pure (no DOM, no store): it runs in a web worker (layout.worker.ts) or, in tests, in the page.
import type { ELK, ElkExtendedEdge, ElkNode } from "elkjs/lib/elk-api";
import { Layout as Cola, type InputNode, type Link } from "webcola/dist/src/layout";
import { pipeRoute } from "./geometry";
import { countCrossings, DETOUR_MIN, pipeDetour } from "./layoutMetrics";
import { legTies, overlappingPairs, removeOverlaps, type OBox, type OTie } from "./overlaps";

export interface LNode { id: string; w: number; h: number; kind: "stock" | "flow" | "cloud" | "aux" }
/** A pipe: the flow's valve and the node ids at its ends (a stock or a cloud). */
export interface LPipe { flow: string; source: string; sink: string }
export interface LLink { from: string; to: string }
/** What to lay out: node sizes, pipes and information links. The order of `nodes` decides ties. */
export interface LGraph { nodes: LNode[]; pipes: LPipe[]; links: LLink[] }
export interface LPoint { x: number; y: number }
/** Options, for lenses: `focus`, the variables a lens is about (one in a block with no stock goes
 *  in the middle of it); `compare`, also draw the graph with the plain layered layout (overlaps
 *  removed) and keep that drawing when it crosses fewer lines (small graphs only, see COMPARE_MAX);
 *  `loop`, a feedback loop in order, drawn as a circle (loopLayout.ts, run through layoutJob.ts). */
export interface LOptions { focus?: string[]; compare?: boolean; loop?: string[] }
/** Centres, relative to the top-left of the drawing, and the drawing's size. A loop drawing
 *  (loopLayout.ts) also gives its circle and the bends of the links along it (by linkKey). */
export interface LResult {
  positions: Map<string, LPoint>; w: number; h: number;
  circle?: { x: number; y: number; r: number }; bends?: Record<string, number>;
}

/** Phase 2 runs stress majorization on batches of at most this many variables (its cost grows
 *  with the square of the number). */
export const STRESS_MAX = 250;
/** …and only in blocks of at most this many variables. */
export const STRESS_BLOCK_MAX = 750;
const GAP = 14;                  // room kept between boxes
const BLOCK_GAP = 70;
const VALVE_HALF = 13;
const ROOM_PER = 34, ROOM_MAX = 6;   // phase 1: room left above and below a backbone node per variable near it
const LINK_BASE = 70;
const ITER_FREE = 10, ITER_NO_OVERLAP = 25;   // stress majorization rounds: without, then with non-overlap constraints           // ideal length of an information link, plus a little per label width

const LAYERED = {
  "elk.algorithm": "layered",
  "elk.direction": "RIGHT",
  "elk.edgeRouting": "POLYLINE",
  "elk.spacing.nodeNode": "40",
  "elk.layered.spacing.nodeNodeBetweenLayers": "70",
  "elk.layered.nodePlacement.strategy": "BRANDES_KOEPF",
  "elk.layered.thoroughness": "4",
  "elk.layered.cycleBreaking.strategy": "GREEDY",
  "elk.separateConnectedComponents": "true",
  "elk.spacing.componentComponent": "60",
  "elk.randomSeed": "1",
};
// the plain layered layout of a whole graph (layeredDrawing): tighter, as the map used to draw it
const FLAT = { ...LAYERED, "elk.spacing.nodeNode": "24", "elk.layered.spacing.nodeNodeBetweenLayers": "50", "elk.layered.thoroughness": "2" };
// pipes: drawn straight and left to right; most of all those between two stocks (a chain)
const PIPE_EDGE = { "elk.layered.priority.straightness": "10", "elk.layered.priority.direction": "10" };
const CHAIN_EDGE = { "elk.layered.priority.straightness": "40", "elk.layered.priority.direction": "10" };
// (merged edges: all pipes touch a node at its middle, so a straight pipe means level centres)
// (network simplex lines up more chains than Brandes-Köpf, but its time grows fast: small backbones only)
const BACKBONE = { ...LAYERED, "elk.layered.mergeEdges": "true" };
const BACKBONE_NS = { ...BACKBONE, "elk.layered.nodePlacement.strategy": "NETWORK_SIMPLEX" };
const NS_MAX = 200;

/** A connected part of the diagram: its backbone (stocks, flows, clouds) and the other variables;
 *  `affinity`: one edge per pair of chains that information links join (for phase 1);
 *  `attached`: how many variables are nearest to each backbone node (room phase 1 leaves). */
interface Block {
  backbone: string[]; others: string[]; affinity: { from: string; to: string }[]; attached: Map<string, number>;
  /** the material chain of each backbone node */
  chain: Map<string, number>;
  /** the chain each other variable is nearest to */
  near: Map<string, number>;
  /** variables linked to nothing, drawn in rows */
  loose?: boolean;
}

/** Cut the graph into blocks (see the file's header). Deterministic: follows the node order. */
export function blocksOf(g: LGraph): Block[] {
  const index = new Map(g.nodes.map((n, i) => [n.id, i]));
  const n = g.nodes.length;
  const parent = g.nodes.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  const unite = (a: number, b: number) => { const x = find(a), y = find(b); if (x !== y) parent[Math.max(x, y)] = Math.min(x, y); };
  for (const p of g.pipes) {
    const f = index.get(p.flow), s = index.get(p.source), t = index.get(p.sink);
    if (f === undefined) continue;
    if (s !== undefined) unite(f, s);
    if (t !== undefined) unite(f, t);
  }
  const chain = g.nodes.map((_, i) => find(i));          // material chains, before the links join them
  const isBackbone = (i: number) => g.nodes[i].kind !== "aux";
  // undirected info neighbours, in node order
  const nb: number[][] = g.nodes.map(() => []);
  const links: [number, number][] = [];
  for (const l of g.links) {
    const a = index.get(l.from), b = index.get(l.to);
    if (a === undefined || b === undefined || a === b) continue;
    nb[a].push(b); nb[b].push(a);
    links.push([a, b]);
    unite(a, b);
  }
  for (const xs of nb) xs.sort((a, b) => a - b);
  // anchor of each variable: the nearest backbone node over information links (breadth first; a
  // variable reached from several in the same round takes the one most of its neighbours lead to)
  const anchor = new Array<number>(n).fill(-1);
  let frontier: number[] = [];
  g.nodes.forEach((_, i) => { if (isBackbone(i)) { anchor[i] = i; frontier.push(i); } });
  while (frontier.length) {
    const votes = new Map<number, Map<number, number>>();
    for (const i of frontier) for (const j of nb[i]) {
      if (anchor[j] !== -1) continue;
      let m = votes.get(j);
      if (!m) votes.set(j, (m = new Map()));
      m.set(anchor[i], (m.get(anchor[i]) ?? 0) + 1);
    }
    for (const [j, m] of votes) anchor[j] = [...m].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0][0];
    frontier = [...votes.keys()].sort((a, b) => a - b);
  }
  const blocks = new Map<number, Block>();
  const blockOf = (i: number) => {
    let b = blocks.get(find(i));
    if (!b) blocks.set(find(i), (b = { backbone: [], others: [], affinity: [], attached: new Map(), chain: new Map(), near: new Map() }));
    return b;
  };
  g.nodes.forEach((x, i) => {
    const b = blockOf(i);
    (isBackbone(i) ? b.backbone : b.others).push(x.id);
    if (isBackbone(i)) b.chain.set(x.id, chain[i]);
    if (!isBackbone(i) && anchor[i] >= 0) {
      const a = g.nodes[anchor[i]].id;
      b.attached.set(a, (b.attached.get(a) ?? 0) + 1);
      b.near.set(x.id, chain[anchor[i]]);
    }
  });
  const seen = new Set<string>();
  for (const [a, c] of links) {
    if (anchor[a] < 0 || anchor[c] < 0) continue;
    const ca = chain[anchor[a]], cc = chain[anchor[c]];
    if (ca === cc || seen.has(`${ca}>${cc}`) || seen.has(`${cc}>${ca}`)) continue;
    seen.add(`${ca}>${cc}`);
    blockOf(a).affinity.push({ from: g.nodes[anchor[a]].id, to: g.nodes[anchor[c]].id });
  }
  // variables linked to nothing: together in one block, in rows
  const all = [...blocks.values()];
  const alone = all.filter((b) => !b.backbone.length && b.others.length === 1 && !nb[index.get(b.others[0])!].length);
  if (alone.length < 2) return all;
  const rest = all.filter((b) => !alone.includes(b));
  return [...rest, { backbone: [], others: alone.map((b) => b.others[0]), affinity: [], attached: new Map(), chain: new Map(), near: new Map(), loose: true }];
}

/** Boxes in rows, in their order, the block about twice as wide as tall. */
function rows(ids: string[], size: Map<string, LNode>): Map<string, LPoint> {
  const area = ids.reduce((a, id) => a + (size.get(id)!.w + GAP * 2) * (size.get(id)!.h + GAP * 2), 0);
  const width = Math.max(400, Math.sqrt(area * 3));
  const pos = new Map<string, LPoint>();
  let x = 0, y = 0, rowH = 0;
  for (const id of ids) {
    const s = size.get(id)!;
    if (x > 0 && x + s.w > width) { x = 0; y += rowH + GAP * 2; rowH = 0; }
    pos.set(id, { x: x + s.w / 2, y: y + s.h / 2 });
    x += s.w + GAP * 2; rowH = Math.max(rowH, s.h);
  }
  return pos;
}

/** ELK layered layout of `ids`; returns centres relative to the drawing's top-left. */
async function layered(elk: ELK, ids: string[], size: Map<string, LNode>, edges: { from: string; to: string; pipe?: boolean; chain?: boolean }[],
  options: Record<string, string> = LAYERED): Promise<LResult> {
  const set = new Set(ids);
  const children: ElkNode[] = ids.map((id) => ({ id, width: size.get(id)!.w, height: size.get(id)!.h }));
  const es: ElkExtendedEdge[] = [];
  edges.forEach((e, k) => {
    if (set.has(e.from) && set.has(e.to) && e.from !== e.to) es.push({ id: `e${k}`, sources: [e.from], targets: [e.to], ...(e.chain ? { layoutOptions: CHAIN_EDGE } : e.pipe ? { layoutOptions: PIPE_EDGE } : {}) });
  });
  const root: ElkNode = { id: "root", layoutOptions: options, children, edges: es };
  const out = await elk.layout(root);
  const positions = new Map<string, LPoint>();
  for (const c of out.children ?? []) positions.set(c.id, { x: c.x! + c.width! / 2, y: c.y! + c.height! / 2 });
  return { positions, w: out.width ?? 0, h: out.height ?? 0 };
}

/** Pull each valve level with its stocks and its clouds level with the valve, so pipes run straight. */
function straighten(pos: Map<string, LPoint>, pipes: LPipe[], kind: (id: string) => LNode["kind"] | undefined) {
  for (const p of pipes) {
    const valve = pos.get(p.flow);
    if (!valve) continue;
    const stocks = [p.source, p.sink].filter((s) => kind(s) === "stock").map((s) => pos.get(s)).filter((q): q is LPoint => !!q);
    if (stocks.length === 2 && Math.abs(stocks[0].y - stocks[1].y) < 80) valve.y = (stocks[0].y + stocks[1].y) / 2;
    else if (stocks.length === 1 && Math.abs(stocks[0].y - valve.y) < 120) valve.y = stocks[0].y;
    for (const end of [p.source, p.sink]) {
      const c = kind(end) === "cloud" ? pos.get(end) : undefined;
      if (c) c.y = valve.y;
    }
  }
}

/** Thin boxes along the pipes (end → valve, the way the map routes them), so nothing is placed
 *  across a pipe. */
function pipeBoxes(pos: Map<string, LPoint>, size: Map<string, LNode>, pipes: LPipe[]): OBox[] {
  const out: OBox[] = [];
  const T = 18;
  for (const p of pipes) {
    const v = pos.get(p.flow);
    if (!v) continue;
    const vw = size.get(p.flow)!.w / 2;
    for (const end of [p.source, p.sink]) {
      const e = pos.get(end);
      if (!e) continue;
      const ew = size.get(end)!.w / 2;
      const dir = Math.sign(v.x - e.x) || 1;
      const x0 = e.x + dir * ew, x1 = v.x - dir * vw;
      if ((x1 - x0) * dir > 4) out.push({ id: `pipe:${p.flow}:${end}:h`, x: (x0 + x1) / 2, y: e.y, w: Math.abs(x1 - x0), h: T, group: "", fixed: true });
      const s = Math.sign(v.y - e.y);
      // the vertical part: from the end's level (or its top/bottom when the valve is above it) to the valve
      const y0 = Math.abs(v.x - e.x) < ew ? e.y + s * size.get(end)!.h / 2 : e.y, y1 = v.y - s * VALVE_HALF;
      if ((y1 - y0) * s > 4) out.push({ id: `pipe:${p.flow}:${end}:v`, x: v.x, y: (y0 + y1) / 2, w: T, h: Math.abs(y1 - y0), group: "", fixed: true });
    }
  }
  return out;
}

/** First guess for the movable variables, nearest the backbone first: the mean of the neighbours
 *  already placed, nudged outwards along a deterministic spiral (above and below the chain). */
function initialGuess(others: string[], pos: Map<string, LPoint>, nb: Map<string, string[]>, origin: LPoint) {
  const left = new Set(others);
  let k = 0;
  while (left.size) {
    // those with the most placed neighbours first; ties in input order
    let best: string | null = null, bestN = 0;
    for (const id of left) {
      const n = (nb.get(id) ?? []).filter((x) => pos.has(x)).length;
      if (n > bestN) { best = id; bestN = n; }
    }
    if (!best) {
      // nothing placed around: start below the drawing
      best = left.values().next().value!;
      pos.set(best, { x: origin.x + (k % 6) * 160, y: origin.y + 90 + Math.floor(k / 6) * 60 });
    } else {
      const ps = (nb.get(best) ?? []).map((x) => pos.get(x)).filter((q): q is LPoint => !!q);
      const c = { x: ps.reduce((s, q) => s + q.x, 0) / ps.length, y: ps.reduce((s, q) => s + q.y, 0) / ps.length };
      const a = k * 2.39996323;   // golden angle
      const r = ps.length === 1 ? 110 : 40;
      pos.set(best, { x: c.x + Math.cos(a) * r * 1.4, y: c.y + Math.sin(a) * r });
    }
    left.delete(best);
    k++;
  }
}

/** The block's variables in batches of at most STRESS_MAX, those near the same chain together. */
export function batches(b: Pick<Block, "others" | "near">, max = STRESS_MAX): string[][] {
  const byChain = new Map<number, string[]>();
  for (const id of b.others) {
    const c = b.near.get(id) ?? -1;
    const xs = byChain.get(c);
    if (xs) xs.push(id); else byChain.set(c, [id]);
  }
  const out: string[][] = [];
  let cur: string[] = [];
  for (const c of [...byChain.keys()].sort((a, b2) => a - b2)) {
    for (const id of byChain.get(c)!) {
      if (cur.length >= max) { out.push(cur); cur = []; }
      cur.push(id);
    }
  }
  if (cur.length) out.push(cur);
  return out;
}

/** Phase 2: stress majorization of `others` around the fixed backbone, then VPSC for overlaps. */
function placeOthers(b: Block, pos: Map<string, LPoint>, size: Map<string, LNode>, g: LGraph, pipes: LPipe[]) {
  const inBlock = new Set([...b.backbone, ...b.others]);
  const links = g.links.filter((l) => inBlock.has(l.from) && inBlock.has(l.to) && l.from !== l.to);
  const nb = new Map<string, string[]>();
  for (const l of links) {
    if (!nb.has(l.from)) nb.set(l.from, []);
    if (!nb.has(l.to)) nb.set(l.to, []);
    nb.get(l.from)!.push(l.to); nb.get(l.to)!.push(l.from);
  }
  const bb = [...b.backbone].map((id) => pos.get(id)!);
  const origin = bb.length ? { x: Math.min(...bb.map((q) => q.x)), y: Math.max(...bb.map((q) => q.y)) } : { x: 0, y: 0 };
  initialGuess(b.others, pos, nb, origin);
  const obstacles = pipeBoxes(pos, size, pipes);
  const movable = new Set(b.others);
  // in batches of variables near the same chains, each around what it links to, held still
  // (a very large block keeps its first guess: stress majorization would take too long)
  for (const batch of b.others.length <= STRESS_BLOCK_MAX ? batches(b) : []) {
    const moving = new Set(batch);
    const held = new Set<string>();
    for (const l of links) {
      if (moving.has(l.from) && !moving.has(l.to)) held.add(l.to);
      if (moving.has(l.to) && !moving.has(l.from)) held.add(l.from);
    }
    const ids = [...batch, ...[...inBlock].filter((x) => held.has(x))];
    const idx = new Map(ids.map((id, i) => [id, i]));
    const nodes: InputNode[] = ids.map((id) => ({
      x: pos.get(id)!.x, y: pos.get(id)!.y, width: size.get(id)!.w + GAP, height: size.get(id)!.h + GAP,
      ...(moving.has(id) ? {} : { fixed: 1 }),
    }));
    const colaLinks: Link<number>[] = links.filter((l) => idx.has(l.from) && idx.has(l.to) && (moving.has(l.from) || moving.has(l.to)))
      .map((l) => ({ source: idx.get(l.from)!, target: idx.get(l.to)!, length: LINK_BASE + (size.get(l.from)!.w + size.get(l.to)!.w) * 0.12 }));
    if (!colaLinks.length) continue;
    const cola = new Cola().nodes(nodes).links(colaLinks as Link<never>[]).linkDistance((l) => (l as Link<number>).length!)
      .avoidOverlaps(true).handleDisconnected(false).convergenceThreshold(1e-3);
    cola.start(ITER_FREE, 0, ITER_NO_OVERLAP, 0, false, false);
    cola.nodes().forEach((n, i) => { if (moving.has(ids[i])) pos.set(ids[i], { x: n.x, y: n.y }); });
  }
  settle([...b.backbone, ...b.others], movable, pos, size, obstacles);
}

/** No overlaps among `ids` (and the obstacles): VPSC moves the movable ones as little as it can,
 *  keeping `ties` in line; any left over (when only fixed boxes could make room) go to the nearest
 *  free spot. */
export function settle(ids: string[], movable: Set<string>, pos: Map<string, LPoint>, size: Map<string, { w: number; h: number }>, obstacles: OBox[] = [],
  ties: OTie[] = []) {
  const box = (id: string): OBox => ({ id, x: pos.get(id)!.x, y: pos.get(id)!.y, w: size.get(id)!.w, h: size.get(id)!.h, group: "", ...(movable.has(id) ? {} : { fixed: true }) });
  const boxes = () => [...ids.map(box), ...obstacles];
  if (!overlappingPairs(boxes(), GAP / 2).length) return;
  for (const [id, q] of removeOverlaps(boxes(), GAP, ties)) if (movable.has(id)) pos.set(id, q);
  const rest = overlappingPairs(boxes(), 0);
  if (!rest.length) return;
  const bad = new Set(rest.flatMap((p) => p).filter((id) => movable.has(id)));
  const others = boxes().filter((b) => !bad.has(b.id));
  for (const id of ids) {
    if (!bad.has(id)) continue;
    const q = freeSpot(pos.get(id)!, size.get(id)!, others);
    pos.set(id, q);
    others.push({ ...box(id), x: q.x, y: q.y });
  }
}

const hits = (r: OBox, others: OBox[], m: number) =>
  others.some((o) => Math.abs(r.x - o.x) < (r.w + o.w) / 2 + m && Math.abs(r.y - o.y) < (r.h + o.h) / 2 + m);

/** The nearest spot to `c` where a box of `size` overlaps none of `others` (a spiral search). */
export function freeSpot(c: LPoint, size: { w: number; h: number }, others: OBox[], margin = GAP / 2): LPoint {
  const r: OBox = { id: "", x: c.x, y: c.y, ...size, group: "" };
  if (!hits(r, others, margin)) return c;
  for (let ring = 1; ring < 200; ring++) {
    const rad = ring * 30, steps = 8 * ring;
    for (let i = 0; i < steps; i++) {
      const a = (i / steps) * 2 * Math.PI + Math.PI / 2;
      const q = { x: c.x + Math.cos(a) * rad * 1.6, y: c.y + Math.sin(a) * rad };
      if (!hits({ ...r, ...q }, others, margin)) return q;
    }
  }
  return { x: c.x, y: c.y + 30 * 200 };
}

/** Lay out one block: the chain (phase 1), then the rest around it (phase 2). Centres relative to
 *  the block's top-left. `focus`: a variable of a block with no stock that a lens is about: it goes
 *  in the middle, the rest around it by stress majorization (what it links to nearest, a ring
 *  further out for the next step), instead of a layered drawing that puts it at one side. */
async function layoutBlock(elk: ELK, b: Block, g: LGraph, size: Map<string, LNode>, focus?: string): Promise<LResult> {
  const inBlock = new Set([...b.backbone, ...b.others]);
  const pipes = g.pipes.filter((p) => inBlock.has(p.flow));
  let pos: Map<string, LPoint>;
  if (b.loose) pos = rows(b.others, size);
  else if (b.backbone.length) {
    const isStock = (id: string) => size.get(id)!.kind === "stock";
    const edges = [...pipes.flatMap((p) => {
      const chain = isStock(p.source) && isStock(p.sink);
      return [{ from: p.source, to: p.flow, pipe: true, chain }, { from: p.flow, to: p.sink, pipe: true, chain }];
    }), ...b.affinity];
    // room for the variables each backbone node will have around it, above and below; the same
    // height along a chain, so that ELK, lining up the pipes, also lines up the centres
    const chainH = new Map<number, number>();
    for (const id of b.backbone) {
      const c = b.chain.get(id)!;
      chainH.set(c, Math.max(chainH.get(c) ?? 0, size.get(id)!.h + Math.min(ROOM_MAX, b.attached.get(id) ?? 0) * ROOM_PER));
    }
    const roomy = new Map(b.backbone.map((id) => [id, { ...size.get(id)!, h: chainH.get(b.chain.get(id)!)! }] as [string, LNode]));
    pos = (await layered(elk, b.backbone, roomy, edges, b.backbone.length <= NS_MAX ? BACKBONE_NS : BACKBONE)).positions
    straighten(pos, pipes, (id) => size.get(id)?.kind);
    // a cloud pulled level with its valve, or two valves between the same stocks, may land on a
    // neighbour: move them clear (stocks stay)
    settle(b.backbone, new Set(b.backbone.filter((id) => size.get(id)!.kind !== "stock")), pos, size);
    placeOthers(b, pos, size, g, pipes);
  } else if (focus && b.others.length > 2) {
    pos = new Map([[focus, { x: 0, y: 0 }]]);
    placeOthers({ ...b, backbone: [focus], others: b.others.filter((id) => id !== focus) }, pos, size, g, []);
  } else {
    // no stock: a plain layered drawing of the information links
    pos = (await layered(elk, b.others, size, g.links.map((l) => ({ from: l.from, to: l.to })))).positions;
  }
  return normalise(pos, size, [...inBlock]);
}

export function normalise(pos: Map<string, LPoint>, size: Map<string, { w: number; h: number }>, ids: string[]): LResult {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const id of ids) {
    const q = pos.get(id), s = size.get(id);
    if (!q || !s) continue;
    x0 = Math.min(x0, q.x - s.w / 2); y0 = Math.min(y0, q.y - s.h / 2);
    x1 = Math.max(x1, q.x + s.w / 2); y1 = Math.max(y1, q.y + s.h / 2);
  }
  if (!isFinite(x0)) return { positions: new Map(), w: 0, h: 0 };
  const positions = new Map<string, LPoint>();
  for (const id of ids) { const q = pos.get(id); if (q) positions.set(id, { x: q.x - x0, y: q.y - y0 }); }
  return { positions, w: x1 - x0, h: y1 - y0 };
}

/** Measures of a drawing of `g` (as layoutMetrics takes them on a project): lines that cross (pipe
 *  legs and information links, straight centre to centre), pairs of stocks joined by a pipe that
 *  aren't level, pipes that go round (pipeDetour) and the total length of the links. */
export function graphMetrics(g: LGraph, pos: Map<string, LPoint>): { crossings: number; unlevel: number; detours: number; linkLength: number } {
  const size = new Map(g.nodes.map((n) => [n.id, n]));
  const segs: [LPoint, LPoint, string, string][] = [];
  let unlevel = 0, detours = 0, length = 0;
  const rect = (id: string) => ({ ...pos.get(id)!, w: size.get(id)!.w, h: size.get(id)!.h });
  for (const p of g.pipes) {
    const v = pos.get(p.flow);
    if (!v || !pos.has(p.source) || !pos.has(p.sink)) continue;
    for (const end of [p.source, p.sink]) segs.push([pos.get(end)!, v, end, p.flow]);
    if (size.get(p.source)?.kind === "stock" && size.get(p.sink)?.kind === "stock" && Math.abs(pos.get(p.source)!.y - pos.get(p.sink)!.y) >= 1) unlevel++;
    if (pipeDetour(pipeRoute(rect(p.source), v, rect(p.sink))) > DETOUR_MIN) detours++;
  }
  for (const l of g.links) {
    const a = pos.get(l.from), b = pos.get(l.to);
    if (!a || !b || l.from === l.to) continue;
    segs.push([a, b, l.from, l.to]);
    length += Math.hypot(a.x - b.x, a.y - b.y);
  }
  return { crossings: countCrossings(segs), unlevel, detours, linkLength: length };
}

/** Graphs of at most this many nodes are drawn both ways when `compare` is asked for. */
export const COMPARE_MAX = 300;

/** The plain layered layout (ELK over every node, pipes and links as edges, the way the map laid out
 *  everything before the two-phase layout), pipes straightened where that lands on nothing, then
 *  any overlap left removed with the straight pipe legs kept in line. */
export async function layeredDrawing(g: LGraph, elk: ELK): Promise<LResult> {
  const size = new Map(g.nodes.map((n) => [n.id, n]));
  const ids = g.nodes.map((n) => n.id);
  const edges = [...g.pipes.flatMap((p) => [{ from: p.source, to: p.flow, pipe: true }, { from: p.flow, to: p.sink, pipe: true }]), ...g.links];
  const pos = (await layered(elk, ids, size, edges, FLAT)).positions;
  // pipes straightened, but a valve or cloud that would land on something stays where ELK put it
  const was = new Map([...pos].map(([id, q]) => [id, { ...q }]));
  straighten(pos, g.pipes, (id) => size.get(id)?.kind);
  const boxes = () => ids.map((id): OBox => ({ id, ...pos.get(id)!, w: size.get(id)!.w, h: size.get(id)!.h, group: "" }));
  for (const id of new Set(overlappingPairs(boxes(), GAP / 2).flat())) if (pos.get(id)!.y !== was.get(id)!.y) pos.set(id, was.get(id)!);
  settle(ids, new Set(ids), pos, size, [], legTies(boxes(), g.pipes.flatMap((p) => [[p.source, p.flow], [p.sink, p.flow]] as [string, string][])));
  return normalise(pos, size, ids);
}

/**
 * The two-phase layout of a graph (see the file's header). Same graph, same drawing: ELK is run
 * with a fixed seed and WebCoLa's random numbers are seeded.
 */
export async function twoPhaseLayout(g: LGraph, elk: ELK, opts: LOptions = {}): Promise<LResult> {
  const two = await twoPhase(g, elk, opts);
  if (!opts.compare || g.nodes.length > COMPARE_MAX || g.nodes.length < 3) return two;
  // fewer crossings, stocks out of level and pipes going round wins; on a tie, shorter links
  const flat = await layeredDrawing(g, elk);
  const score = (r: LResult) => { const m = graphMetrics(g, r.positions); return [m.crossings + m.unlevel + 2 * m.detours, m.linkLength]; };
  const [a, b] = [score(two), score(flat)];
  return b[0] < a[0] || (b[0] === a[0] && b[1] < a[1]) ? flat : two;
}

async function twoPhase(g: LGraph, elk: ELK, opts: LOptions): Promise<LResult> {
  const size = new Map(g.nodes.map((n) => [n.id, n]));
  const blocks = blocksOf(g);
  const focus = new Set(opts.focus ?? []);
  const laid: LResult[] = [];
  for (const b of blocks) laid.push(await layoutBlock(elk, b, g, size, b.others.find((id) => focus.has(id))));
  if (laid.length === 1) return laid[0];
  // arrange the blocks: a layered layout of blocks as boxes, links between blocks as edges
  const owner = new Map<string, number>();
  blocks.forEach((b, i) => { for (const id of [...b.backbone, ...b.others]) owner.set(id, i); });
  const bsize = new Map<string, LNode>(laid.map((r, i) => [`b${i}`, { id: `b${i}`, w: r.w, h: r.h, kind: "aux" }]));
  const seen = new Set<string>();
  const edges: { from: string; to: string }[] = [];
  for (const l of g.links) {
    const a = owner.get(l.from), c = owner.get(l.to);
    if (a === undefined || c === undefined || a === c || seen.has(`${a}>${c}`)) continue;
    seen.add(`${a}>${c}`);
    edges.push({ from: `b${a}`, to: `b${c}` });
  }
  const arranged = await layered(elk, [...bsize.keys()], bsize, edges, {
    ...LAYERED, "elk.direction": "DOWN", "elk.spacing.nodeNode": String(BLOCK_GAP),
    "elk.layered.spacing.nodeNodeBetweenLayers": String(BLOCK_GAP), "elk.spacing.componentComponent": String(BLOCK_GAP),
  });
  const positions = new Map<string, LPoint>();
  laid.forEach((r, i) => {
    const c = arranged.positions.get(`b${i}`)!;
    const ox = c.x - r.w / 2, oy = c.y - r.h / 2;
    for (const [id, q] of r.positions) positions.set(id, { x: q.x + ox, y: q.y + oy });
  });
  return normalise(positions, size, g.nodes.map((n) => n.id));
}
