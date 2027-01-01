// Turns the document into React Flow nodes and edges, incrementally: node and edge objects are
// reused while what they show is unchanged, so a patch touching one variable re-renders one node.
import type { Layout, Point, Project, Variable } from "../doc/types";
import type { CloudNode, MapNode, RegionNode, VarNode } from "./nodes";
import type { AggEdge, LinkEdge, MapEdge, PipeEdge, PortEdge } from "./edges";
import {
  cloudKey, cloudNodeId, flowEnds, infoLinksInto, linkKey, regionKeys, regionNodeId, regionOf, regionTitle,
  type FlowEnds,
} from "./model";
import { buildHierarchy, isModule, type Hierarchy } from "./hierarchy";
import { isParameter, type ParamView } from "./params";
import { bounds, CLOUD, DEFAULT_BEND, directionAt, nodeSize, pipeRoute, type Rect } from "./geometry";

export const REGION_PAD = 28;
export const REGION_TITLE = 30;
export const MODULE_PAD = 40;
export const MODULE_TITLE = 46;

export interface RegionBox { key: string; x: number; y: number; w: number; h: number } // top-left

export interface Scene {
  ends: Map<string, FlowEnds>;
  regionOfVar: Map<string, string>;
  /** boxes of leaf regions and modules */
  regionBoxes: Map<string, RegionBox>;
  hier: Hierarchy;
}

/** Default spot for a cloud with no saved position: opposite the flow's other end, or to the side. */
export function defaultCloud(valve: Point, other: Point | undefined, end: "source" | "sink"): Point {
  if (other) {
    const dx = valve.x - other.x, dy = valve.y - other.y, l = Math.hypot(dx, dy) || 1;
    const d = Math.min(Math.max(l, 90), 160);
    return { x: valve.x + (dx / l) * d, y: valve.y + (dy / l) * d };
  }
  return { x: valve.x + (end === "source" ? -110 : 110), y: valve.y };
}

export function varRect(v: Variable, p: Point, layout?: Layout): Rect {
  const s = nodeSize(v, layout?.nodes[v.id]);
  return { x: p.x, y: p.y, w: s.w, h: s.h };
}

/** Where every visible thing is: positions of variables and clouds, regions' boxes. */
export function computeScene(
  p: Project, vars: Map<string, Variable>, pos: (id: string) => Point | undefined,
): Scene & { cloudPos: Map<string, Point> } {
  const ends = flowEnds(vars.values());
  const L = p.layout;
  const regionOfVar = new Map<string, string>();
  const members = new Map<string, Rect[]>();
  for (const v of vars.values()) {
    const r = regionOf(v, L);
    regionOfVar.set(v.id, r);
    const xy = pos(v.id);
    if (!xy) continue;
    let m = members.get(r);
    if (!m) members.set(r, (m = []));
    const rect = varRect(v, xy, L);
    m.push(rect);
  }
  const cloudPos = new Map<string, Point>();
  for (const [f, e] of ends) {
    const valve = pos(f);
    if (!valve) continue;
    for (const end of ["source", "sink"] as const) {
      if (e[end]) continue;
      const otherId = end === "source" ? e.sink : e.source;
      const c = L.clouds[cloudKey(f, end)] ?? pos(cloudNodeId(f, end)) ??
        defaultCloud(valve, otherId ? pos(otherId) : undefined, end);
      cloudPos.set(cloudNodeId(f, end), c);
      const r = regionOfVar.get(f);
      if (r) members.get(r)?.push({ ...c, ...CLOUD });
    }
  }
  const regionBoxes = new Map<string, RegionBox>();
  const grow = (key: string, stored: { x: number; y: number; w: number; h: number } | undefined, need: RegionBox | null) => {
    let box: RegionBox | null = stored ? { key, x: stored.x, y: stored.y, w: stored.w, h: stored.h } : null;
    if (need) {
      if (!box) box = need;
      else {
        const x0 = Math.min(box.x, need.x), y0 = Math.min(box.y, need.y);
        const x1 = Math.max(box.x + box.w, need.x + need.w), y1 = Math.max(box.y + box.h, need.y + need.h);
        box = { key, x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
      }
    }
    if (box) regionBoxes.set(key, box);
  };
  const leaves = regionKeys(p);
  // A saved box grows to fit its members. If growing by the full node sizes would run into another
  // saved region (an imported sketch's boxes fit its own, smaller symbols), it grows only for members
  // whose centre falls outside it. Without a saved box, the box fits the members.
  const union = (a: { x: number; y: number; w: number; h: number }, b: { x: number; y: number; w: number; h: number }) => {
    const x0 = Math.min(a.x, b.x), y0 = Math.min(a.y, b.y);
    return { x: x0, y: y0, w: Math.max(a.x + a.w, b.x + b.w) - x0, h: Math.max(a.y + a.h, b.y + b.h) - y0 };
  };
  const hits = (a: { x: number; y: number; w: number; h: number }, b: { x: number; y: number; w: number; h: number }) =>
    a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
  const storedLeaves = leaves.filter((k) => L.regions[k]);
  for (const key of leaves) {
    const stored = L.regions[key];
    const ms = members.get(key) ?? [];
    const full = bounds(ms);
    let box: RegionBox | null = null;
    if (!stored) {
      if (full) box = { key, x: full.x - REGION_PAD, y: full.y - REGION_PAD - REGION_TITLE, w: full.w + 2 * REGION_PAD, h: full.h + 2 * REGION_PAD + REGION_TITLE };
    } else {
      let b = { x: stored.x, y: stored.y, w: stored.w, h: stored.h };
      if (full) {
        const grown = union(b, { x: full.x - REGION_PAD, y: full.y - REGION_PAD - REGION_TITLE, w: full.w + 2 * REGION_PAD, h: full.h + 2 * REGION_PAD + REGION_TITLE });
        const g = p.doc.components.find((c) => c.id === key)?.group;
        const parentBox = L.regions[stored.parent ?? (g ? "group:" + g : "")];
        const outside = !!parentBox && !(grown.x >= parentBox.x && grown.y >= parentBox.y &&
          grown.x + grown.w <= parentBox.x + parentBox.w && grown.y + grown.h <= parentBox.y + parentBox.h);
        const clash = outside || storedLeaves.some((k) => k !== key && !hits(b, L.regions[k]) && hits(grown, L.regions[k]));
        if (!clash) b = grown;
        else {
          const c = bounds(ms.map((r) => ({ x: r.x, y: r.y, w: 24, h: 24 })));
          if (c) b = union(b, c);
        }
      }
      box = { key, ...b };
    }
    if (box) regionBoxes.set(key, box);
  }
  // modules enclose their children, deepest first
  const hier = buildHierarchy(p, leaves);
  for (const key of [...hier.modules].reverse()) {
    const kids = (hier.children.get(key) ?? []).map((k) => regionBoxes.get(k)).filter((b): b is RegionBox => !!b);
    let need: RegionBox | null = null;
    if (kids.length) {
      const x0 = Math.min(...kids.map((b) => b.x)), y0 = Math.min(...kids.map((b) => b.y));
      const x1 = Math.max(...kids.map((b) => b.x + b.w)), y1 = Math.max(...kids.map((b) => b.y + b.h));
      const st = L.regions[key];   // a saved module box only grows if a child sticks out of it
      const pad = st ? 0 : MODULE_PAD, title = st ? 0 : MODULE_TITLE;
      need = { key, x: x0 - pad, y: y0 - pad - title, w: x1 - x0 + 2 * pad, h: y1 - y0 + 2 * pad + title };
    }
    grow(key, L.regions[key], need);
  }
  return { ends, regionOfVar, regionBoxes, cloudPos, hier };
}

export interface BuildOptions {
  project: Project;
  vars: Map<string, Variable>;
  pos: (id: string) => Point | undefined;
  selection: Set<string>;
  /** semantic zoom: the card level shown (0 = top modules), or null = variables */
  level: number | null;
  /** semantic zoom by size (overrides level when given): the modules drawn open; the rest are cards.
   *  null = everything open, variables shown. */
  expanded?: Set<string> | null;
  /** a scene computed already for the same input (saves recomputing it) */
  scene?: Scene & { cloudPos: Map<string, Point> };
  /** lens: only these variables, no regions; ghost = drawn faded */
  only?: Set<string>;
  ghost?: (id: string) => boolean;
  withRegions: boolean;
  /** map: only regions near the viewport get their contents built (the rest stay out of React Flow) */
  regionVisible?: (key: string) => boolean;
  /** node data scope (lens views) */
  scope?: string;
  /** false: links can't be bent or reshaped (bends and via points are relative to the two ends, so
   *  they can be edited in a lens view as well as on the map) */
  editableBends?: boolean;
  /** intermediate zoom: information links between regions drawn as one thick bundle per pair of
   *  regions or modules (the two sides' outermost distinct regions, see bundleEnds), with how many
   *  links it stands for; links of the selected variables stay drawn one by one */
  bundle?: boolean;
  /** parameters: faded (drawn like ghosts, their links too) or hidden (with their links; a selected
   *  one is still drawn) */
  params?: ParamView;
}

/** The pair of regions a link from region `a` to region `b` is bundled between: their ancestors just
 *  under the innermost module that holds both (the top level when none does). Null within one. */
export function bundleEnds(h: Hierarchy, a: string, b: string): [string, string] | null {
  if (a === b) return null;
  const chain = (k: string) => { const out = [k]; for (let x = h.parent.get(k); x; x = h.parent.get(x)) out.unshift(x); return out; };
  const ca = chain(a), cb = chain(b);
  let i = 0;
  while (i < ca.length && i < cb.length && ca[i] === cb[i]) i++;
  if (i >= ca.length || i >= cb.length) return null;     // one inside the other
  return [ca[i], cb[i]];
}

/** Bundled links, one per unordered pair: `count` links in all, `back` of them from the second
 *  region to the first. */
export function bundleCounts(pairs: Iterable<[string, string]>): Map<string, { a: string; b: string; count: number; back: number }> {
  const out = new Map<string, { a: string; b: string; count: number; back: number }>();
  for (const [x, y] of pairs) {
    const [a, b] = x < y ? [x, y] : [y, x];
    const k = `${a}\u0000${b}`;
    let e = out.get(k);
    if (!e) out.set(k, (e = { a, b, count: 0, back: 0 }));
    e.count++;
    if (x !== a) e.back++;
  }
  return out;
}

function sameData(a: Record<string, unknown>, b: Record<string, unknown>): boolean {
  const ka = Object.keys(a), kb = Object.keys(b);
  if (ka.length !== kb.length) return false;
  for (const k of ka) if (a[k] !== b[k]) return false;
  return true;
}

/** Keeps the previous build's objects to reuse them. One builder per React Flow instance. */
export class SceneBuilder {
  private nodeCache = new Map<string, MapNode>();
  private edgeCache = new Map<string, MapEdge>();
  scene: (Scene & { cloudPos: Map<string, Point> }) | null = null;

  private reuseNode<N extends MapNode>(n: N): N {
    const old = this.nodeCache.get(n.id) as N | undefined;
    if (old && old.type === n.type && old.position.x === n.position.x && old.position.y === n.position.y &&
      !!old.selected === !!n.selected && old.width === n.width && old.height === n.height &&
      old.zIndex === n.zIndex && old.className === n.className && sameData(old.data, n.data)) return old;
    // keep the measured size: React Flow re-measures only when the DOM size changes
    if (old?.measured && old.type === n.type) return { ...n, measured: old.measured };
    return n;
  }

  /** Take React Flow's current node objects (with measured sizes, drag positions) as the cache. */
  adopt(nodes: MapNode[]) {
    this.nodeCache = new Map(nodes.map((n) => [n.id, n]));
  }

  private reuseEdge<E extends MapEdge>(e: E): E {
    const old = this.edgeCache.get(e.id) as E | undefined;
    if (old && old.type === e.type && old.source === e.source && old.target === e.target &&
      !!old.selected === !!e.selected && old.hidden === e.hidden && sameData(old.data ?? {}, e.data ?? {})) return old;
    return e;
  }

  build(o: BuildOptions): { nodes: MapNode[]; edges: MapEdge[] } {
    const { project: p, vars, pos, selection, level } = o;
    const L = p.layout;
    const scene = o.scene ?? computeScene(p, vars, (id) => (o.only && !o.only.has(id) && !id.startsWith("cloud:") ? undefined : pos(id)));
    this.scene = scene;
    const hh = scene.hier;
    // which modules are open: by size (expanded) or by depth (level)
    const open: Set<string> | null = o.expanded !== undefined ? o.expanded
      : level === null ? null : new Set(hh.modules.filter((m) => (hh.depth.get(m) ?? 0) < level));
    const collapsed = open !== null;
    const shown = (k: string) => { for (let a = hh.parent.get(k); a; a = hh.parent.get(a)) if (!open!.has(a)) return false; return true; };
    const cardOfLeaf = (leaf: string) => {
      const chain: string[] = [];
      for (let a = hh.parent.get(leaf); a; a = hh.parent.get(a)) chain.unshift(a);
      for (const a of chain) if (!open!.has(a)) return a;
      return leaf;
    };
    const rv = o.regionVisible;
    const paramHidden = (id: string) => o.params === "hidden" && !selection.has(id) && isParameter(vars.get(id));
    const paramFaded = (id: string) => o.params === "faded" && isParameter(vars.get(id));
    const included = (id: string) => (!o.only || o.only.has(id)) && !!pos(id) && !paramHidden(id) &&
      (!rv || rv(scene.regionOfVar.get(id) ?? ""));
    const nodes: MapNode[] = [];
    const edges: MapEdge[] = [];
    let ports = new Map<string, Ports>();

    if (o.withRegions) {
      const h = scene.hier;
      // counts per region, summed up the hierarchy
      const counts = new Map<string, { stocks: number; flows: number; vars: number; components: number }>();
      const cnt = (k: string) => { let c = counts.get(k); if (!c) counts.set(k, (c = { stocks: 0, flows: 0, vars: 0, components: 0 })); return c; };
      const up = (k: string, f: (c: ReturnType<typeof cnt>) => void) => {
        for (let r: string | undefined = k, guard = 0; r && guard < 20; r = h.parent.get(r), guard++) f(cnt(r));
      };
      for (const [id, r] of scene.regionOfVar) {
        const kind = vars.get(id)!.kind;
        up(r, (c) => { if (kind === "stock") c.stocks++; else if (kind === "flow") c.flows++; else c.vars++; });
      }
      for (const k of h.leaves) { const pk = h.parent.get(k); if (pk) up(pk, (c) => c.components++); }
      ports = componentPorts(p, vars, scene.regionOfVar);
      for (const [key, box] of scene.regionBoxes) {
        const isMod = isModule(key);
        const d = h.depth.get(key) ?? 0;
        const vis = !collapsed || shown(key);
        const card = collapsed && vis && !(isMod && open!.has(key));
        const island = !collapsed || (vis && isMod && open!.has(key));
        if (!card && !island) continue;
        const c = counts.get(key) ?? { stocks: 0, flows: 0, vars: 0, components: 0 };
        const pr = ports.get(key);
        const id = regionNodeId(key);
        const n: RegionNode = {
          id, type: "region", position: { x: box.x, y: box.y }, origin: [0, 0],
          width: box.w, height: box.h, zIndex: card ? 1 : -100 + 2 * d,
          className: card ? "sf-region-node collapsed" : "sf-region-node",
          dragHandle: card ? undefined : ".sf-region-handle",
          selected: selection.has(id),
          data: {
            key, title: regionTitle(p, key), collapsed: card, stocks: c.stocks, flows: c.flows, vars: c.vars,
            color: L.regions[key]?.color, isComponent: p.doc.components.some((x) => x.id === key),
            isModule: isMod, depth: d, components: c.components,
            submodules: (h.children.get(key) ?? []).filter(isModule).length,
            ...(pr && !card ? { inputs: pr.inputs.join("|"), outputs: pr.outputs.join("|") } : {}),
          },
        };
        nodes.push(this.reuseNode(n));
      }
    }

    if (collapsed && o.withRegions) {
      // one edge per pair of cards, as thick as the number of links and pipes it stands for, with
      // an arrowhead at each end that links go to
      const pairs: [string, string][] = [];
      const cardCache = new Map<string, string>();
      const card = (leaf: string) => {
        let c = cardCache.get(leaf);
        if (c === undefined) cardCache.set(leaf, (c = cardOfLeaf(leaf)));
        return c;
      };
      const bump = (a0: string, b0: string) => {
        const a = card(a0), b = card(b0);
        if (a !== b) pairs.push([a, b]);
      };
      for (const v of vars.values()) {
        const rv = scene.regionOfVar.get(v.id)!;
        for (const l of infoLinksInto(v, vars)) bump(scene.regionOfVar.get(l.from)!, rv);
      }
      for (const [f, e] of scene.ends) {
        const rf = scene.regionOfVar.get(f)!;
        if (e.source) bump(scene.regionOfVar.get(e.source)!, rf);
        if (e.sink) bump(rf, scene.regionOfVar.get(e.sink)!);
      }
      for (const { a, b, count, back } of bundleCounts(pairs).values()) {
        if (!scene.regionBoxes.has(a) || !scene.regionBoxes.has(b)) continue;
        const e: AggEdge = { id: `agg:${a}->${b}`, type: "agg", source: regionNodeId(a), target: regionNodeId(b), data: { count, back }, selectable: false };
        edges.push(this.reuseEdge(e));
      }
      this.remember(nodes, edges);
      return { nodes, edges };
    }

    for (const v of vars.values()) {
      if (!included(v.id)) continue;
      const xy = pos(v.id)!;
      const type = v.kind === "stock" ? "stock" : v.kind === "flow" ? "flow" : "var";
      const data: VarNode["data"] = { v };
      if (o.scope) data.scope = o.scope;
      if (o.ghost?.(v.id) || paramFaded(v.id)) data.ghost = true;
      if (v.kind === "flow") data.angle = valveAngle(v.id, scene, vars, pos, L);
      const n: VarNode = {
        id: v.id, type, position: { x: xy.x, y: xy.y }, selected: selection.has(v.id), data,
        className: v.kind === "stock" ? "sf-node-stock" : undefined,
        zIndex: v.kind === "flow" ? 2 : undefined,   // the valve pill sits over tanks it touches
        width: v.kind === "stock" ? nodeSize(v, L.nodes[v.id]).w : undefined,
        height: v.kind === "stock" ? nodeSize(v, L.nodes[v.id]).h : undefined,
      };
      nodes.push(this.reuseNode(n));
    }

    for (const [f, e] of scene.ends) {
      if (!included(f)) continue;
      const ends = { source: e.source, sink: e.sink };
      for (const end of ["source", "sink"] as const) {
        const sid = ends[end];
        if (sid && included(sid)) continue;
        const cid = cloudNodeId(f, end);
        let c = scene.cloudPos.get(cid);
        if (sid) {
          // lens: the stock isn't shown; stand a cloud in for it
          c = pos(cid) ?? defaultCloud(pos(f)!, undefined, end);
        }
        if (!c) continue;
        const cn: CloudNode = { id: cid, type: "cloud", position: c, data: { flow: f }, selected: selection.has(cid) };
        nodes.push(this.reuseNode(cn));
      }
      const src = e.source && included(e.source) ? e.source : cloudNodeId(f, "source");
      const dst = e.sink && included(e.sink) ? e.sink : cloudNodeId(f, "sink");
      const pe: PipeEdge = {
        id: `pipe:${f}`, type: "pipe", source: src, target: dst, selected: selection.has(f),
        data: { flow: f, points: o.only ? undefined : L.flows[f]?.points, ...(o.only ? {} : { editable: true }) }, zIndex: 0,
      };
      edges.push(this.reuseEdge(pe));
    }

    // connections between real components: output port → input port
    const isConnection = (from: string, to: string) => {
      const a = scene.regionOfVar.get(from), b = scene.regionOfVar.get(to);
      return a !== b && !!ports.get(a ?? "")?.outputs.includes(from) && !!ports.get(b ?? "")?.inputs.includes(to);
    };
    if (o.withRegions) for (const v of vars.values()) {
      for (const l of infoLinksInto(v, vars)) {
        if (!isConnection(l.from, l.to)) continue;
        const a = scene.regionOfVar.get(l.from)!, b = scene.regionOfVar.get(l.to)!;
        const pe: PortEdge = {
          id: `port:${l.from}->${l.to}`, type: "port", source: regionNodeId(a), target: regionNodeId(b), zIndex: 0,
          data: { from: l.from, to: l.to, fromIndex: ports.get(a)!.outputs.indexOf(l.from), toIndex: ports.get(b)!.inputs.indexOf(l.to),
            hl: selection.has(l.from) || selection.has(l.to) },
        };
        edges.push(this.reuseEdge(pe));
      }
    }

    // intermediate zoom: links between regions bundled (not those of the selection)
    const bundled: [string, string][] = [];
    const bundleOf = (from: string, to: string): [string, string] | null => {
      if (!o.bundle || !o.withRegions || selection.has(from) || selection.has(to)) return null;
      const a = scene.regionOfVar.get(from), b = scene.regionOfVar.get(to);
      return a && b ? bundleEnds(hh, a, b) : null;
    };
    for (const v of vars.values()) {
      if (!o.bundle && !included(v.id)) continue;
      for (const l of infoLinksInto(v, vars)) {
        if (o.withRegions && isConnection(l.from, l.to)) continue;
        if (paramHidden(l.from)) continue;
        // (every link counts, drawn or not: a bundle stands for them all, whatever is in view)
        const pair = bundleOf(l.from, l.to);
        if (pair) { bundled.push(pair); continue; }
        if (!included(v.id) || !included(l.from)) continue;
        const key = linkKey(l.from, l.to);
        const via = L.links[key]?.via;
        const le: LinkEdge = {
          id: `link:${key}`, type: "link", source: l.from, target: l.to,
          data: {
            key, bend: L.links[key]?.bend ?? defaultBend(l.from, l.to, vars),
            ...(via?.length ? { via } : {}),
            ghost: !!(o.ghost?.(l.from) || o.ghost?.(l.to) || paramFaded(l.from)),
            editable: o.editableBends !== false,
            cross: o.withRegions && scene.regionOfVar.get(l.from) !== scene.regionOfVar.get(l.to),
            hl: selection.has(l.from) || selection.has(l.to),
          },
        };
        edges.push(this.reuseEdge(le));
      }
    }
    for (const { a, b, count, back } of bundleCounts(bundled).values()) {
      const e: AggEdge = { id: `bundle:${a}->${b}`, type: "agg", source: regionNodeId(a), target: regionNodeId(b), data: { count, back, bundle: true }, selectable: false, zIndex: 0 };
      edges.push(this.reuseEdge(e));
    }
    this.remember(nodes, edges);
    return { nodes, edges };
  }

  private remember(nodes: MapNode[], edges: MapEdge[]) {
    this.nodeCache = new Map(nodes.map((n) => [n.id, n]));
    this.edgeCache = new Map(edges.map((e) => [e.id, e]));
  }
}

export interface Ports { inputs: string[]; outputs: string[] }

/** Input and output variables of the real (named) components, by region, sorted by name. */
export function componentPorts(p: Project, vars: Map<string, Variable>, regionOfVar: Map<string, string>): Map<string, Ports> {
  const named = new Set(p.doc.components.filter((c) => c.name).map((c) => c.id));
  const out = new Map<string, Ports>();
  for (const v of vars.values()) {
    if (!named.has(v.component) || !(v.input || v.output)) continue;
    const r = regionOfVar.get(v.id)!;
    let x = out.get(r);
    if (!x) out.set(r, (x = { inputs: [], outputs: [] }));
    if (v.input) x.inputs.push(v.id);
    if (v.output) x.outputs.push(v.id);
  }
  for (const x of out.values()) { x.inputs.sort(); x.outputs.sort(); }
  return out;
}

/** Where a port sits on its region's edge (flow coordinates). */
export const PORT_TOP = 58, PORT_STEP = 30;
export function portPoint(box: { x: number; y: number; w: number }, side: "in" | "out", index: number) {
  return { x: side === "in" ? box.x : box.x + box.w, y: box.y + PORT_TOP + index * PORT_STEP };
}

/** Default curvature: a stock's link to its own flow arcs clear of the pipe. */
export function defaultBend(from: string, to: string, vars: Map<string, Variable>): number {
  const s = vars.get(from);
  if (s?.kind === "stock" && (s.inflows?.includes(to) || s.outflows?.includes(to))) return s.outflows?.includes(to) ? -0.8 : 0.8;
  return DEFAULT_BEND;
}

function valveAngle(
  f: string, scene: Scene & { cloudPos: Map<string, Point> }, vars: Map<string, Variable>,
  pos: (id: string) => Point | undefined, L: Layout,
): number {
  const e = scene.ends.get(f);
  const valve = pos(f);
  if (!e || !valve) return 0;
  const endRect = (end: "source" | "sink"): Rect | null => {
    const id = e[end];
    if (id) { const p = pos(id); const v = vars.get(id); return p && v ? varRect(v, p, L) : null; }
    const c = scene.cloudPos.get(cloudNodeId(f, end));
    return c ? { ...c, ...CLOUD } : null;
  };
  const s = endRect("source"), t = endRect("sink");
  if (!s || !t) return 0;
  const route = pipeRoute(s, valve, t, L.flows[f]?.points);
  return Math.round(directionAt(route, valve) * 100) / 100;
}
