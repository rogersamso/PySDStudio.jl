// Automatic placement: ELK layered layout for whole regions (new models, imports without a sketch,
// lenses) and a local "near its dependencies" placement for a few new variables.
import type { ELK, ElkNode, ElkExtendedEdge } from "elkjs/lib/elk-api";
import type { Layout, Point, Project, Variable } from "../doc/types";
import { cloudKey, cloudNodeId, flowEnds, infoLinksInto, regionOf } from "./model";
import { CLOUD, layoutSize, nodeSize, type Rect } from "./geometry";
import { REGION_PAD, REGION_TITLE, computeScene } from "./build";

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

export interface LayeredResult { positions: Map<string, Point>; w: number; h: number }

/** Layered layout of a set of variables (plus clouds for open flow ends). Positions are centres,
 *  relative to the top-left of the drawing. */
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
    const dy = v?.kind === "flow" ? -(c.height! - nodeSize(v).h) / 2 : 0;
    positions.set(c.id, { x: c.x! + c.width! / 2, y: c.y! + c.height! / 2 + dy });
  }
  straightenPipes(positions, ends, set);
  return { positions, w: g.width ?? 0, h: g.height ?? 0 };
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
  regions: Record<string, { x: number; y: number; w: number; h: number; title: string }>;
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
  const fresh: { key: string; res: LayeredResult; ids: string[] }[] = [];
  const placedRegions = new Set<string>();
  for (const v of vars.values()) if (pos(v.id)) placedRegions.add(out.nodeRegions[v.id] ?? regionOf(v, L));
  const jobs: Promise<void>[] = [];
  for (const [r, ids] of byRegion) {
    if (placedRegions.has(r)) continue;
    jobs.push(layeredLayout(ids, vars).then((res) => { fresh.push({ key: r, res, ids }); }));
    byRegion.delete(r);
  }
  await Promise.all(jobs);
  if (fresh.length) {
    // grid after the existing regions: start right of everything that exists
    let x0 = 0, y0 = 0;
    const boxes = [...scene.regionBoxes.values()].filter((b) => !fresh.some((f) => f.key === b.key) && L.regions[b.key]);
    const occupied = boxes.length > 0;
    if (occupied) { x0 = Math.max(...boxes.map((b) => b.x + b.w)) + 320; y0 = Math.min(...boxes.map((b) => b.y)); }
    const order = p.doc.components.map((c) => c.id);
    fresh.sort((a, b) => (order.indexOf(a.key) + 1 || 1e9) - (order.indexOf(b.key) + 1 || 1e9) || a.key.localeCompare(b.key));
    const cols = Math.max(1, Math.ceil(Math.sqrt(fresh.length)));
    const GAP = 320;
    const colW: number[] = [], rowH: number[] = [];
    fresh.forEach((f, i) => {
      const c = i % cols, r = Math.floor(i / cols);
      colW[c] = Math.max(colW[c] ?? 0, f.res.w + 2 * REGION_PAD);
      rowH[r] = Math.max(rowH[r] ?? 0, f.res.h + 2 * REGION_PAD + REGION_TITLE);
    });
    fresh.forEach((f, i) => {
      const c = i % cols, r = Math.floor(i / cols);
      const rx = x0 + colW.slice(0, c).reduce((a, b) => a + b + GAP, 0);
      const ry = y0 + rowH.slice(0, r).reduce((a, b) => a + b + GAP, 0);
      const ox = rx + REGION_PAD, oy = ry + REGION_PAD + REGION_TITLE;
      for (const [id, q] of f.res.positions) {
        const pt = { x: Math.round(ox + q.x), y: Math.round(oy + q.y) };
        if (id.startsWith("cloud:")) out.clouds[id.slice(6)] = pt;
        else out.nodes[id] = pt;
      }
      const title = L.regions[f.key]?.title ?? p.doc.components.find((x) => x.id === f.key)?.title ??
        (f.key.startsWith("view:") ? f.key.slice(5) : f.key);
      out.regions[f.key] = { x: Math.round(rx), y: Math.round(ry), w: Math.round(f.res.w + 2 * REGION_PAD), h: Math.round(f.res.h + 2 * REGION_PAD + REGION_TITLE), title };
    });
  }

  // a few new variables in regions that exist: near their neighbours
  const ends = flowEnds(vars.values());
  const rects: Rect[] = [];
  for (const v of vars.values()) {
    const q = pos(v.id) ?? out.nodes[v.id];
    if (q) rects.push({ ...q, ...nodeSize(v, L.nodes[v.id]) });
  }
  // stocks first, then flows (between their stocks), then the rest
  const rank = (id: string) => ({ stock: 0, flow: 1 } as Record<string, number>)[vars.get(id)!.kind] ?? 2;
  for (const [r, ids] of byRegion) {
    ids.sort((a, b) => rank(a) - rank(b));
    for (const id of ids) {
      const v = vars.get(id)!;
      const nb: Point[] = [];
      const add = (x: string | null | undefined) => {
        const q = x ? pos(x) ?? out.nodes[x] : undefined;
        if (q) nb.push(q);
      };
      for (const d of v.deps ?? []) add(d);
      for (const w of vars.values()) if (w.deps?.includes(id)) add(w.id);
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
      const size = nodeSize(v);
      const q = freeSpotNear(c, v.kind === "flow" ? { w: Math.max(size.w, 80), h: 60 } : size, rects);
      const pt = { x: Math.round(q.x), y: Math.round(q.y) };
      out.nodes[id] = pt;
      rects.push({ ...pt, ...size });
      if (e && v.kind === "flow") {
        // clouds for open ends, on either side of the valve
        if (!e.source && !L.clouds[cloudKey(id, "source")]) out.clouds[cloudKey(id, "source")] = { x: pt.x - 110, y: pt.y };
        if (!e.sink && !L.clouds[cloudKey(id, "sink")]) out.clouds[cloudKey(id, "sink")] = { x: pt.x + 110, y: pt.y };
      }
    }
  }
  return out;
}
