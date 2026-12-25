// Automatic placement: the two-phase layout (twoPhase.ts, in web workers) for whole regions (new
// models, imports without a sketch) and lenses (lensLayout.ts), and a local "near its dependencies"
// placement for a few new variables.
import type { ELK, ElkNode, ElkExtendedEdge } from "elkjs/lib/elk-api";
import type { Layout, Point, Project, Variable } from "../doc/types";
import { cloudKey, cloudNodeId, flowEnds, infoLinksInto, regionOf } from "./model";
import { CLOUD, extraWidth, layoutSize, nodeSize, type Rect } from "./geometry";
import { MODULE_PAD, MODULE_TITLE, REGION_PAD, REGION_TITLE, computeScene } from "./build";
import { descendants, isModule, moduleTitle, type Hierarchy } from "./hierarchy";
import { overlappingPairs, removeOverlaps, type OBox } from "./overlaps";
import { type LGraph, type LNode, type LOptions, type LResult } from "./twoPhase";
import { runLayout } from "./layoutJob";

let pool: Promise<ELK[]> | null = null;
let turn = 0;

/** ELK instances: a small pool of web workers in the browser (regions are laid out in parallel),
 *  in-process under tests. */
export async function getElk(): Promise<ELK> {
  if (!pool) {
    pool = (async () => {
      const inBrowser = typeof Worker !== "undefined" && typeof window !== "undefined" &&
        !(globalThis as { process?: { env?: Record<string, string> } }).process?.env?.VITEST;
      if (inBrowser) {
        const { default: ElkApi } = await import("elkjs/lib/elk-api");
        const { default: url } = await import("elkjs/lib/elk-worker.min.js?url");
        const n = Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 2) - 1));
        return Array.from({ length: n }, () => new ElkApi({ workerFactory: () => new Worker(url) }) as ELK);
      }
      const { default: Elk } = await import("elkjs/lib/elk.bundled.js");
      return [new Elk() as ELK];
    })();
  }
  const elks = await pool;
  return elks[turn++ % elks.length];
}

const LAYERED = {
  "elk.algorithm": "layered",
  "elk.direction": "RIGHT",
  "elk.edgeRouting": "POLYLINE",
  "elk.spacing.nodeNode": "24",
  "elk.layered.spacing.nodeNodeBetweenLayers": "50",
  "elk.layered.nodePlacement.strategy": "BRANDES_KOEPF",
  "elk.layered.thoroughness": "2",
  "elk.layered.cycleBreaking.strategy": "GREEDY",
  "elk.separateConnectedComponents": "true",
  "elk.spacing.componentComponent": "60",
};

export interface LayeredResult {
  positions: Map<string, Point>; w: number; h: number;
  /** a loop drawn as a circle (LOptions.loop): the circle and the bends of the links along it */
  circle?: { x: number; y: number; r: number }; bends?: Record<string, number>;
}

/** Layered layout of a set of variables (plus clouds for open flow ends): what the map and the lenses
 *  used before the two-phase layout, kept as the baseline of the layout quality tests. Positions are
 *  centres, relative to the top-left of the drawing. */
export async function layeredLayout(ids: string[], vars: Map<string, Variable>): Promise<LayeredResult> {
  const elk = await getElk();
  const set = new Set(ids);
  const children: ElkNode[] = [];
  const edges: ElkExtendedEdge[] = [];
  const ends = flowEnds([...set].map((id) => vars.get(id)!).filter(Boolean));
  for (const id of ids) {
    const v = vars.get(id);
    if (!v) continue;
    const s = layoutSize(v);
    children.push({ id, width: s.w, height: s.h });
  }
  let k = 0;
  for (const [f, e] of ends) {
    if (!set.has(f)) continue;
    const src = e.source && set.has(e.source) ? e.source : cloudNodeId(f, "source");
    const dst = e.sink && set.has(e.sink) ? e.sink : cloudNodeId(f, "sink");
    for (const c of [src, dst]) if (c.startsWith("cloud:")) children.push({ id: c, width: CLOUD.w, height: CLOUD.h });
    edges.push({ id: `p${k++}`, sources: [src], targets: [f], layoutOptions: { "elk.layered.priority.straightness": "10", "elk.layered.priority.direction": "10" } });
    edges.push({ id: `p${k++}`, sources: [f], targets: [dst], layoutOptions: { "elk.layered.priority.straightness": "10", "elk.layered.priority.direction": "10" } });
  }
  for (const id of ids) {
    const v = vars.get(id);
    if (!v) continue;
    for (const l of infoLinksInto(v, vars)) {
      if (!set.has(l.from)) continue;
      // a flow reading its own source stock goes against the pipe: let ELK reverse it
      edges.push({ id: `l${k++}`, sources: [l.from], targets: [l.to] });
    }
  }
  const root: ElkNode = { id: "root", layoutOptions: LAYERED, children, edges };
  const g = await elk.layout(root);
  const positions = new Map<string, Point>();
  for (const c of g.children ?? []) {
    const v = vars.get(c.id);
    // flows: ELK's box includes the label under the valve; the node position is the valve
    const dy = 0;
    void v;
    positions.set(c.id, { x: c.x! + c.width! / 2, y: c.y! + c.height! / 2 + dy });
  }
  straightenPipes(positions, ends, set);
  return { positions, w: g.width ?? 0, h: g.height ?? 0 };
}

/** The graph the two-phase layout works on: the variables `ids` (with the room each needs), a
 *  cloud for every pipe end that isn't a stock of `ids`, the pipes and the information links. */
export function layoutGraph(ids: string[], vars: Map<string, Variable>): LGraph {
  const set = new Set(ids.filter((id) => vars.has(id)));
  const nodes: LNode[] = [];
  for (const id of set) {
    const v = vars.get(id)!;
    const s = layoutSize(v);
    nodes.push({ id, w: s.w + extraWidth(v), h: s.h, kind: v.kind === "stock" ? "stock" : v.kind === "flow" ? "flow" : "aux" });
  }
  const pipes: LGraph["pipes"] = [];
  for (const [f, e] of flowEnds([...set].map((id) => vars.get(id)!))) {
    if (!set.has(f)) continue;
    const end = (k: "source" | "sink") => {
      const s = e[k];
      if (s && set.has(s)) return s;
      const c = cloudNodeId(f, k);
      nodes.push({ id: c, ...CLOUD, kind: "cloud" });
      return c;
    };
    pipes.push({ flow: f, source: end("source"), sink: end("sink") });
  }
  const links: LGraph["links"] = [];
  for (const id of set) for (const l of infoLinksInto(vars.get(id)!, vars)) if (set.has(l.from)) links.push(l);
  return { nodes, pipes, links };
}

let workers: Worker[] | null = null;
let nextJob = 0;
const jobs = new Map<number, { resolve: (r: LResult) => void; reject: (e: Error) => void }>();

/** The two-phase layout (twoPhase.ts) of the variables `ids`: in a small pool of web workers in
 *  the browser, so a large model keeps the page responsive; in the page under tests. `opts`: see
 *  LOptions (a lens's focus). */
export async function autoLayout(ids: string[], vars: Map<string, Variable>, opts: LOptions = {}): Promise<LayeredResult> {
  const g = layoutGraph(ids, vars);
  const inBrowser = typeof Worker !== "undefined" && typeof window !== "undefined" && !import.meta.env.VITEST;
  if (!inBrowser) return runLayout(g, await getElk(), opts);
  if (!workers) {
    const n = Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 2) - 1));
    workers = Array.from({ length: n }, () => {
      const w = new Worker(new URL("./layout.worker.ts", import.meta.url), { type: "module" });
      w.onmessage = (e: MessageEvent<{ id: number; result?: LResult; error?: string }>) => {
        const job = jobs.get(e.data.id);
        jobs.delete(e.data.id);
        if (e.data.result) job?.resolve(e.data.result); else job?.reject(new Error(e.data.error));
      };
      return w;
    });
  }
  const id = nextJob++;
  return new Promise((resolve, reject) => {
    jobs.set(id, { resolve, reject });
    workers![id % workers!.length].postMessage({ id, graph: g, opts });
  });
}

/** Pull each valve level with its stocks and its clouds level with the valve, so pipes run straight. */
function straightenPipes(positions: Map<string, Point>, ends: Map<string, { source: string | null; sink: string | null }>, set: Set<string>) {
  for (const [f, e] of ends) {
    const valve = positions.get(f);
    if (!valve) continue;
    const stocks = [e.source, e.sink].filter((s): s is string => !!s && set.has(s)).map((s) => positions.get(s)!).filter(Boolean);
    if (stocks.length === 2 && Math.abs(stocks[0].y - stocks[1].y) < 80) valve.y = (stocks[0].y + stocks[1].y) / 2;
    else if (stocks.length === 1 && Math.abs(stocks[0].y - valve.y) < 120) valve.y = stocks[0].y;
    for (const end of ["source", "sink"] as const) {
      const c = positions.get(cloudNodeId(f, end));
      if (c && !(e[end] && set.has(e[end]!))) c.y = valve.y;
    }
  }
}

export interface Placement {
  nodes: Record<string, Point>;
  /** for variables whose component isn't drawn as a region: the (view) region they go in */
  nodeRegions: Record<string, string>;
  clouds: Record<string, Point>;
  regions: Record<string, { x: number; y: number; w: number; h: number; title: string; parent?: string }>;
}

/** Variables with no position on the map. */
export function unplaced(p: Project, extra: Record<string, Point>): string[] {
  return p.doc.variables.filter((v) => !p.layout.nodes[v.id] && !extra[v.id]).map((v) => v.id);
}

function overlaps(r: Rect, others: Rect[], margin: number): boolean {
  for (const o of others) {
    if (Math.abs(r.x - o.x) < (r.w + o.w) / 2 + margin && Math.abs(r.y - o.y) < (r.h + o.h) / 2 + margin) return true;
  }
  return false;
}

/** Spot for a new variable near the given point that doesn't overlap the others (spiral search). */
export function freeSpotNear(c: Point, size: { w: number; h: number }, others: Rect[]): Point {
  const r: Rect = { x: c.x, y: c.y, ...size };
  if (!overlaps(r, others, 14)) return c;
  for (let ring = 1; ring < 40; ring++) {
    const rad = ring * 40;
    const steps = 8 * ring;
    for (let i = 0; i < steps; i++) {
      const a = (i / steps) * 2 * Math.PI + Math.PI / 2;
      const q = { x: c.x + Math.cos(a) * rad * 1.6, y: c.y + Math.sin(a) * rad };
      if (!overlaps({ ...r, ...q }, others, 14)) return q;
    }
  }
  return { x: c.x, y: c.y + 60 };
}

/** Plan positions for every unplaced variable. Regions with nothing placed get a layered layout and a
 *  spot in the grid of regions; others get each new variable near its placed neighbours, existing
 *  nodes never move. */
export async function planPlacement(p: Project, vars: Map<string, Variable>, extra: Record<string, Point>): Promise<Placement> {
  const L: Layout = p.layout;
  const pos = (id: string): Point | undefined => extra[id] ?? L.nodes[id];
  const todo = unplaced(p, extra);
  const out: Placement = { nodes: {}, nodeRegions: {}, clouds: {}, regions: {} };
  if (!todo.length) return out;

  const byRegion = new Map<string, string[]>();
  // a component that isn't drawn (imports with views): the region most of its neighbours are in
  const drawn = new Set<string>(Object.keys(L.regions));
  for (const v of vars.values()) if (L.nodes[v.id]) drawn.add(regionOf(v, L));
  const dependents = new Map<string, string[]>();
  for (const v of vars.values()) for (const d of v.deps ?? []) {
    if (!dependents.has(d)) dependents.set(d, []);
    dependents.get(d)!.push(v.id);
  }
  const regionFor = (v: Variable): string => {
    const r = regionOf(v, L);
    if (drawn.has(r) || !drawn.size) return r;
    const votes = new Map<string, number>();
    for (const n of [...(v.deps ?? []), ...(dependents.get(v.id) ?? [])]) {
      const w = vars.get(n);
      if (w && L.nodes[n]) { const k = regionOf(w, L); votes.set(k, (votes.get(k) ?? 0) + 1); }
    }
    const best = [...votes].sort((a, b) => b[1] - a[1])[0]?.[0];
    if (best && best !== r) { out.nodeRegions[v.id] = best; return best; }
    return r;
  };
  for (const id of todo) {
    const r = regionFor(vars.get(id)!);
    if (!byRegion.has(r)) byRegion.set(r, []);
    byRegion.get(r)!.push(id);
  }
  const scene = computeScene(p, vars, pos);

  // regions laid out from scratch
  const placedRegions = new Set<string>();
  for (const v of vars.values()) if (pos(v.id)) placedRegions.add(out.nodeRegions[v.id] ?? regionOf(v, L));
  // (in parallel: one web worker per region at a time)
  const freshKeys = [...byRegion.keys()].filter((r) => !placedRegions.has(r));
  const fresh = await Promise.all(freshKeys.map(async (key) => ({ key, res: await autoLayout(byRegion.get(key)!, vars), ids: byRegion.get(key)! })));
  for (const k of freshKeys) byRegion.delete(k);
  if (fresh.length) {
    // grid after the existing regions: start right of everything that exists
    let x0 = 0, y0 = 0;
    const boxes = [...scene.regionBoxes.values()].filter((b) => !fresh.some((f) => f.key === b.key) && L.regions[b.key]);
    const occupied = boxes.length > 0;
    if (occupied) { x0 = Math.max(...boxes.map((b) => b.x + b.w)) + 320; y0 = Math.min(...boxes.map((b) => b.y)); }
    const order = p.doc.components.map((c) => c.id);
    const byKey = new Map(fresh.map((f) => [f.key, f]));
    const h = scene.hier;
    const leafTitle = (k: string) => L.regions[k]?.title ?? p.doc.components.find((x) => x.id === k)?.title ??
      (k.startsWith("view:") ? k.slice(5) : k);
    // nested packing: each module is a grid of its children (submodules and fresh components)
    interface Box { key: string; w: number; h: number; place: (x: number, y: number) => void }
    const leafBox = (k: string): Box => {
      const f = byKey.get(k)!;
      const w = f.res.w + 2 * REGION_PAD, hh = f.res.h + 2 * REGION_PAD + REGION_TITLE;
      return {
        key: k, w, h: hh, place: (rx, ry) => {
          const ox = rx + REGION_PAD, oy = ry + REGION_PAD + REGION_TITLE;
          for (const [id, q] of f.res.positions) {
            const pt = { x: Math.round(ox + q.x), y: Math.round(oy + q.y) };
            if (id.startsWith("cloud:")) out.clouds[id.slice(6)] = pt;
            else out.nodes[id] = pt;
          }
          const parent = h.parent.get(k);
          out.regions[k] = { x: Math.round(rx), y: Math.round(ry), w: Math.round(w), h: Math.round(hh), title: leafTitle(k), ...(parent ? { parent } : {}) };
        },
      };
    };
    const grid = (items: Box[], gap: number) => {
      const cols = Math.max(1, Math.ceil(Math.sqrt(items.length * 0.8)));
      const colW: number[] = [], rowH: number[] = [];
      items.forEach((b, i) => {
        const c = i % cols, r = Math.floor(i / cols);
        colW[c] = Math.max(colW[c] ?? 0, b.w); rowH[r] = Math.max(rowH[r] ?? 0, b.h);
      });
      const w = colW.reduce((a, b) => a + b, 0) + gap * (colW.length - 1);
      const hh = rowH.reduce((a, b) => a + b, 0) + gap * (rowH.length - 1);
      return {
        w, h: hh, place: (x: number, y: number) => items.forEach((b, i) => {
          const c = i % cols, r = Math.floor(i / cols);
          b.place(x + colW.slice(0, c).reduce((a, v) => a + v + gap, 0), y + rowH.slice(0, r).reduce((a, v) => a + v + gap, 0));
        }),
      };
    };
    const sortKeys = (ks: string[]) => ks.sort((a, b) => {
      const ma = isModule(a), mb = isModule(b);
      if (ma !== mb) return ma ? -1 : 1;
      return (order.indexOf(a) + 1 || 1e9) - (order.indexOf(b) + 1 || 1e9) || a.localeCompare(b);
    });
    const hasFresh = (k: string): boolean => byKey.has(k) || (h.children.get(k) ?? []).some(hasFresh);
    const boxOf = (k: string): Box => {
      if (!isModule(k)) return leafBox(k);
      const kids = sortKeys((h.children.get(k) ?? []).filter(hasFresh)).map(boxOf);
      const g = grid(kids, 160);
      const w = g.w + 2 * MODULE_PAD, hh = g.h + 2 * MODULE_PAD + MODULE_TITLE;
      return {
        key: k, w, h: hh, place: (x, y) => {
          g.place(x + MODULE_PAD, y + MODULE_PAD + MODULE_TITLE);
          if (!L.regions[k]) {
            const parent = h.parent.get(k);
            out.regions[k] = { x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(hh), title: moduleTitle(k), ...(parent ? { parent } : {}) };
          }
        },
      };
    };
    const tops = sortKeys([...h.modules.filter((m) => !h.parent.get(m)), ...fresh.map((f) => f.key).filter((k) => !h.parent.get(k))].filter(hasFresh));
    // fresh leaves inside a module that already has placed content: put them in their own grid there too
    grid(tops.map(boxOf), h.modules.length ? 320 : 320).place(x0, y0);
    // leaves whose module isn't fresh and that the packing above didn't reach
    const missed = fresh.filter((f) => !out.regions[f.key]);
    if (missed.length) {
      const bx = Math.max(x0, ...Object.values(out.regions).map((r) => r.x + r.w)) + 320;
      grid(missed.map((f) => leafBox(f.key)), 320).place(bx, y0);
    }
  }

  // a few new variables in regions that exist: each near its neighbours, nothing else moves
  placeNear(p, vars, pos, byRegion, scene, out);
  return out;
}

/**
 * Incremental placement: each new variable at the barycentre of the variables it is linked to
 * (a flow between its stocks), then VPSC (overlaps.ts) nudges the new ones out of overlaps with the
 * boxes already there, which stay put; any still overlapping take the nearest free spot.
 */
function placeNear(p: Project, vars: Map<string, Variable>, pos: (id: string) => Point | undefined,
  byRegion: Map<string, string[]>, scene: ReturnType<typeof computeScene>, out: Placement) {
  if (!byRegion.size) return;
  const L = p.layout;
  const ends = flowEnds(vars.values());
  const at = (id: string) => pos(id) ?? out.nodes[id];
  const dependents = new Map<string, string[]>();
  for (const v of vars.values()) for (const d of v.deps ?? []) {
    const xs = dependents.get(d);
    if (xs) xs.push(v.id); else dependents.set(d, [v.id]);
  }
  // stocks first, then flows (between their stocks), then the rest
  const rank = (id: string) => ({ stock: 0, flow: 1 } as Record<string, number>)[vars.get(id)!.kind] ?? 2;
  for (const [r, ids] of byRegion) {
    ids.sort((a, b) => rank(a) - rank(b));
    // the boxes already in this region (variables and clouds): obstacles
    const boxes: OBox[] = [];
    for (const v of vars.values()) {
      const q = pos(v.id);
      if (!q || (out.nodeRegions[v.id] ?? scene.regionOfVar.get(v.id) ?? regionOf(v, L)) !== r) continue;
      const sz = nodeSize(v, L.nodes[v.id]);
      boxes.push({ id: v.id, ...q, w: sz.w + extraWidth(v), h: sz.h, group: r, fixed: true });
      const e = ends.get(v.id);
      if (e) for (const end of ["source", "sink"] as const) {
        const c = !e[end] ? L.clouds[cloudKey(v.id, end)] : undefined;
        if (c) boxes.push({ id: "cloud:" + cloudKey(v.id, end), ...c, ...CLOUD, group: r, fixed: true });
      }
    }
    const added: OBox[] = [];
    for (const id of ids) {
      const v = vars.get(id)!;
      const nb: Point[] = [];
      const add = (x: string | null | undefined) => { const q = x ? at(x) : undefined; if (q) nb.push(q); };
      for (const d of v.deps ?? []) add(d);
      for (const w of dependents.get(id) ?? []) add(w);
      const e = ends.get(id);
      if (e) { add(e.source); add(e.sink); }
      let c: Point;
      if (nb.length) {
        c = { x: nb.reduce((a, q) => a + q.x, 0) / nb.length, y: nb.reduce((a, q) => a + q.y, 0) / nb.length };
        if (!e && nb.length === 1) c = { x: c.x, y: c.y + 70 };
      } else {
        const box = scene.regionBoxes.get(r);
        c = box ? { x: box.x + REGION_PAD + 60, y: box.y + box.h + 10 } : { x: 0, y: 0 };
      }
      const size = v.kind === "flow" ? { w: Math.max(nodeSize(v).w, 80), h: 60 } : { w: nodeSize(v).w + extraWidth(v), h: nodeSize(v).h };
      out.nodes[id] = { x: Math.round(c.x), y: Math.round(c.y) };
      added.push({ id, ...out.nodes[id], ...size, group: r });
    }
    // nudge the new ones apart and off the others
    const all = [...boxes, ...added];
    for (const [id, q] of removeOverlaps(all)) if (out.nodes[id]) out.nodes[id] = q;
    const placed = added.map((b) => ({ ...b, ...out.nodes[b.id] }));
    const clash = new Set(overlappingPairs([...boxes, ...placed], 0).flat().filter((id) => out.nodes[id]));
    const settled = [...boxes, ...placed.filter((b) => !clash.has(b.id))];
    for (const b of placed) {
      if (!clash.has(b.id)) continue;
      const q = freeSpotNear(b, b, settled);
      out.nodes[b.id] = { x: Math.round(q.x), y: Math.round(q.y) };
      settled.push({ ...b, ...out.nodes[b.id] });
    }
    for (const id of ids) {
      const e = ends.get(id), pt = out.nodes[id];
      if (!e || vars.get(id)!.kind !== "flow") continue;
      // clouds for open ends, on either side of the valve
      if (!e.source && !L.clouds[cloudKey(id, "source")]) out.clouds[cloudKey(id, "source")] = { x: pt.x - 110, y: pt.y };
      if (!e.sink && !L.clouds[cloudKey(id, "sink")]) out.clouds[cloudKey(id, "sink")] = { x: pt.x + 110, y: pt.y };
    }
  }
}

type LayoutSet = Extract<import("../doc/types").Op, { op: "layout" }>["set"];

/** Module regions that the layout doesn't have yet (a component was given a group): create each
 *  around its children. When that box would overlap things outside the module, its children are
 *  gathered into a grid in free space to the right instead; nothing else moves. */
export function planModules(p: Project, vars: Map<string, Variable>, extra: Record<string, Point>): LayoutSet | null {
  const L = p.layout;
  const pos = (id: string): Point | undefined => extra[id] ?? L.nodes[id] ?? (id.startsWith("cloud:") ? L.clouds[id.slice(6)] : undefined);
  const scene = computeScene(p, vars, pos);
  const h = scene.hier;
  // modules the layout lacks, or whose saved box no longer holds its children (one joined from elsewhere)
  // (a child "is inside" when its centre is: drawn boxes grow a little past saved ones, imports included)
  const holds = (m: string) => {
    const r = L.regions[m];
    return !!r && (h.children.get(m) ?? []).every((k) => {
      const b = L.regions[k] ?? scene.regionBoxes.get(k);
      if (!b) return true;
      const cx = b.x + b.w / 2, cy = b.y + b.h / 2;
      return cx >= r.x && cy >= r.y && cx <= r.x + r.w && cy <= r.y + r.h;
    });
  };
  const missing = h.modules.filter((m) => scene.regionBoxes.has(m) && !holds(m));
  if (!missing.length) return null;
  const set: Required<Pick<LayoutSet, "nodes" | "clouds" | "flows" | "regions">> = { nodes: {}, clouds: {}, flows: {}, regions: {} };
  const occupied = [...scene.regionBoxes.values()];
  const overlaps2 = (a: { x: number; y: number; w: number; h: number }, b: { x: number; y: number; w: number; h: number }) =>
    a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
  const ancestors = (k: string) => { const out = new Set<string>(); for (let x = h.parent.get(k); x; x = h.parent.get(x)) out.add(x); return out; };
  let freeX = Math.max(...occupied.map((b) => b.x + b.w)) + 320;
  const top = Math.min(...occupied.map((b) => b.y));
  const moved = new Set<string>();
  for (const m of missing) {            // outermost first
    if (moved.has(m)) continue;
    const inside = descendants(h, m);
    const anc = ancestors(m);
    const box = scene.regionBoxes.get(m)!;
    // a clash: overlapping a region that is neither inside this module nor one of its ancestors
    const clash = occupied.some((b) => b.key !== m && !inside.has(b.key) && !anc.has(b.key) && overlaps2(box, b));
    const leaves = [...inside].filter((k) => !isModule(k) && scene.regionBoxes.has(k));
    const parent = h.parent.get(m);
    if (!clash || !leaves.length) {
      set.regions[m] = { x: box.x, y: box.y, w: box.w, h: box.h, title: moduleTitle(m), ...(parent ? { parent } : {}) };
    } else {
      // gather the module's components (nested by submodule) at the free spot
      let mbox = { x: 0, y: 0, w: 0, h: 0 };
      const packed = packNested(h, [m], (k) => leaves.includes(k), (k) => scene.regionBoxes.get(k)!,
        (k, nx, ny) => {
          const b = scene.regionBoxes.get(k)!;
          const dx = Math.round(nx - b.x), dy = Math.round(ny - b.y);
          for (const [vid, reg] of scene.regionOfVar) {
            if (reg !== k) continue;
            const q = pos(vid);
            if (q) set.nodes[vid] = { ...(L.nodes[vid] ?? {}), x: q.x + dx, y: q.y + dy };
            for (const end of ["source", "sink"] as const) {
              const c2 = scene.cloudPos.get(cloudNodeId(vid, end));
              if (c2 && L.clouds[cloudKey(vid, end)]) set.clouds[cloudKey(vid, end)] = { x: c2.x + dx, y: c2.y + dy };
            }
            const fl = L.flows[vid];
            if (fl) set.flows[vid] = { points: fl.points.map((q2) => ({ x: q2.x + dx, y: q2.y + dy })) };
          }
          const stored = L.regions[k];
          set.regions[k] = { ...(stored ?? { title: k }), x: Math.round(nx), y: Math.round(ny), w: b.w, h: b.h, ...(h.parent.get(k) ? { parent: h.parent.get(k) } : {}) };
        },
        (k, b) => {
          const pk = h.parent.get(k);
          set.regions[k] = { x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.w), h: Math.round(b.h), title: moduleTitle(k), ...(pk ? { parent: pk } : {}) };
          if (k === m) mbox = b;
        },
        (a, b) => a.localeCompare(b), { module: 120, top: 0 });
      // keep an existing module where it is when its gathered size fits there; else free space
      const w = packed.w, hh = packed.h;
      // the nearest free spot to where the module is (or its first child was), searching outwards
      const at = L.regions[m] ?? scene.regionBoxes.get(leaves[0])!;
      const free = (x: number, y: number) => !occupied.some((b) => b.key !== m && !inside.has(b.key) && !anc.has(b.key) &&
        overlaps2({ x: x - 60, y: y - 60, w: w + 120, h: hh + 120 }, b));
      let px = freeX, py = top;
      const fitsAt = free(at.x, at.y);
      if (fitsAt) { px = at.x; py = at.y; }
      else {
        const step = 400;
        search: for (let ring = 1; ring < 60; ring++) {
          for (let i = -ring; i <= ring; i++) for (const [dx, dy] of [[i, -ring], [i, ring], [-ring, i], [ring, i]]) {
            const x = at.x + dx * step, y = at.y + dy * step;
            if (free(x, y)) { px = x; py = y; break search; }
          }
        }
      }
      packed.place(px, py);
      void mbox;
      for (const k of inside) moved.add(k);
      occupied.push({ key: m, x: px, y: py, w, h: hh });
      if (px >= freeX) freeX = px + w + 320;
    }
    // components inside it record their parent
    for (const k of h.children.get(m) ?? []) {
      if (isModule(k) || set.regions[k]) continue;
      const stored = L.regions[k];
      const b = scene.regionBoxes.get(k);
      if (b && stored?.parent !== m) set.regions[k] = { ...(stored ?? { title: k }), x: b.x, y: b.y, w: b.w, h: b.h, parent: m };
    }
  }
  return set;
}

/** Nested grid packing: modules are grids of their children (submodules first), with a title band. */
export function packNested(
  h: Hierarchy, roots: string[], include: (leaf: string) => boolean,
  leafSize: (k: string) => { w: number; h: number },
  placeLeaf: (k: string, x: number, y: number) => void,
  placeModule: (k: string, box: { x: number; y: number; w: number; h: number }) => void,
  order: (a: string, b: string) => number, gaps = { module: 160, top: 320 },
): { w: number; h: number; place: (x: number, y: number) => void } {
  interface Box { w: number; h: number; place: (x: number, y: number) => void }
  const has = (k: string): boolean => (isModule(k) ? (h.children.get(k) ?? []).some(has) : include(k));
  const grid = (items: Box[], gap: number) => {
    const cols = Math.max(1, Math.ceil(Math.sqrt(items.length * 0.8)));
    const colW: number[] = [], rowH: number[] = [];
    items.forEach((b, i) => { const c = i % cols, r = Math.floor(i / cols); colW[c] = Math.max(colW[c] ?? 0, b.w); rowH[r] = Math.max(rowH[r] ?? 0, b.h); });
    return {
      w: colW.reduce((a, b) => a + b, 0) + gap * Math.max(0, colW.length - 1),
      h: rowH.reduce((a, b) => a + b, 0) + gap * Math.max(0, rowH.length - 1),
      place: (x: number, y: number) => items.forEach((b, i) => {
        const c = i % cols, r = Math.floor(i / cols);
        b.place(x + colW.slice(0, c).reduce((a, v) => a + v + gap, 0), y + rowH.slice(0, r).reduce((a, v) => a + v + gap, 0));
      }),
    };
  };
  const sortKeys = (ks: string[]) => ks.sort((a, b) => (isModule(a) === isModule(b) ? order(a, b) : isModule(a) ? -1 : 1));
  const boxOf = (k: string): Box => {
    if (!isModule(k)) { const sz = leafSize(k); return { ...sz, place: (x, y) => placeLeaf(k, x, y) }; }
    const g = grid(sortKeys((h.children.get(k) ?? []).filter(has)).map(boxOf), gaps.module);
    const w = g.w + 2 * MODULE_PAD, hh = g.h + 2 * MODULE_PAD + MODULE_TITLE;
    return { w, h: hh, place: (x, y) => { g.place(x + MODULE_PAD, y + MODULE_PAD + MODULE_TITLE); placeModule(k, { x, y, w, h: hh }); } };
  };
  return grid(sortKeys(roots.filter(has)).map(boxOf), gaps.top);
}
