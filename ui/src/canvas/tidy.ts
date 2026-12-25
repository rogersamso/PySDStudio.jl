// "Auto layout" asked for by the user: the two-phase layout (twoPhase.ts) of the whole map, of a
// region, or of some variables. One layout operation, undoable (not `auto`: the user asked).
import type { Op, Point, Project, Variable } from "../doc/types";
import { useProject } from "../store/project";
import { autoLayout, getElk } from "./autolayout";
import { arrangeNested, regionEdges } from "./overviewLayout";
import { MODULE_PAD, REGION_PAD, REGION_TITLE, varRect, type Scene } from "./build";
import { extraWidth } from "./geometry";
import { isModule, moduleTitle } from "./hierarchy";
import { cloudKey, flowEnds, regionOf, regionTitle } from "./model";
import { removeOverlaps, type OBox } from "./overlaps";

type LayoutSet = Extract<Op, { op: "layout" }>["set"];
type Nodes = NonNullable<LayoutSet["nodes"]>;

/** What to lay out again: everything, one region (its key), or some variables; or, `overview`,
 *  only the arrangement of the regions and modules (what is inside each moves with it). */
export type LayoutScope = { all: true } | { region: string } | { ids: string[] } | { overview: true };

/** The scope a selection asks for: its region, at least two variables, else null. */
export function layoutScopeOf(selection: string[], vars: Map<string, Variable>): LayoutScope | null {
  const region = selection.find((s) => s.startsWith("region:"));
  if (region) return { region: region.slice("region:".length) };
  const ids = selection.filter((id) => vars.has(id));
  return ids.length >= 2 ? { ids } : null;
}

/** Positions laid out at `origin` (top-left): variables into `nodes`, real clouds into `clouds`
 *  (a cloud standing in for a stock outside the laid-out set is dropped). */
function put(res: { positions: Map<string, Point> }, origin: Point, p: Project, vars: Map<string, Variable>, nodes: Nodes, clouds: Record<string, Point>) {
  const ends = flowEnds(vars.values());
  for (const [id, q] of res.positions) {
    const pt = { x: Math.round(origin.x + q.x), y: Math.round(origin.y + q.y) };
    if (id.startsWith("cloud:")) {
      const key = id.slice(6), cut = key.lastIndexOf(":");
      const f = key.slice(0, cut), end = key.slice(cut + 1) as "source" | "sink";
      if (ends.get(f) && !ends.get(f)![end]) clouds[cloudKey(f, end)] = pt;
    } else nodes[id] = { ...(p.layout.nodes[id] ?? {}), ...pt };
  }
}

/** Stored pipes of the flows touching `ids` are dropped: they are routed again. */
function dropPipes(p: Project, vars: Map<string, Variable>, ids: Set<string>): Record<string, null> {
  const flows: Record<string, null> = {};
  for (const [f, e] of flowEnds(vars.values())) {
    if (p.layout.flows[f] && (ids.has(f) || (e.source && ids.has(e.source)) || (e.sink && ids.has(e.sink)))) flows[f] = null;
  }
  return flows;
}

/** The layout operation's `set` for `scope`, or null with nothing to lay out. */
export async function planAutoLayout(p: Project, vars: Map<string, Variable>, scope: LayoutScope, sc: Scene): Promise<LayoutSet | null> {
  const L = p.layout;
  const members = (r: string) => [...sc.regionOfVar].filter(([id, k]) => k === r && vars.has(id)).map(([id]) => id);
  const nodes: Nodes = {}, clouds: Record<string, Point> = {};
  if ("all" in scope) {
    const leaves = [...sc.regionBoxes.keys()].filter((k) => !isModule(k) && members(k).length);
    if (!leaves.length) return null;
    const laid = new Map(await Promise.all(leaves.map(async (k) => [k, await autoLayout(members(k), vars)] as const)));
    const regions: NonNullable<LayoutSet["regions"]> = {};
    const h = sc.hier;
    const order = p.doc.components.map((c) => c.id);
    const roots = [...new Set(leaves.map((k) => { let r = k; while (h.parent.get(r)) r = h.parent.get(r)!; return r; }))];
    const top = Math.min(...[...sc.regionBoxes.values()].map((b) => b.y)), left = Math.min(...[...sc.regionBoxes.values()].map((b) => b.x));
    const edges = regionEdges(vars, (id) => sc.regionOfVar.get(id));
    (await arrangeNested(await getElk(), h, roots, (k) => laid.has(k),
      (k) => ({ w: laid.get(k)!.w + 2 * REGION_PAD, h: laid.get(k)!.h + 2 * REGION_PAD + REGION_TITLE }),
      (k, x, y) => {
        const res = laid.get(k)!;
        put(res, { x: x + REGION_PAD, y: y + REGION_PAD + REGION_TITLE }, p, vars, nodes, clouds);
        const parent = h.parent.get(k);
        regions[k] = { ...(L.regions[k] ?? { title: regionTitle(p, k) }), x: Math.round(x), y: Math.round(y),
          w: Math.round(res.w + 2 * REGION_PAD), h: Math.round(res.h + 2 * REGION_PAD + REGION_TITLE), ...(parent ? { parent } : {}) };
      },
      (k, b) => {
        const parent = h.parent.get(k);
        regions[k] = { ...(L.regions[k] ?? { title: moduleTitle(k) }), x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.w), h: Math.round(b.h), ...(parent ? { parent } : {}) };
      },
      (a, b) => (order.indexOf(a) + 1 || 1e9) - (order.indexOf(b) + 1 || 1e9) || a.localeCompare(b),
      edges, { module: 160, top: 320 },
    )).place(isFinite(left) ? left : MODULE_PAD, isFinite(top) ? top : MODULE_PAD);
    return { nodes, clouds, regions, flows: dropPipes(p, vars, new Set(Object.keys(nodes))) };
  }
  if ("overview" in scope) return planOverview(p, vars, sc);
  if ("region" in scope) {
    const ids = members(scope.region);
    const box = sc.regionBoxes.get(scope.region);
    if (ids.length < 2 || !box) return null;
    const res = await autoLayout(ids, vars);
    put(res, { x: box.x + REGION_PAD, y: box.y + REGION_PAD + REGION_TITLE }, p, vars, nodes, clouds);
    const set: LayoutSet = { nodes, clouds, flows: dropPipes(p, vars, new Set(ids)) };
    const r = L.regions[scope.region];
    if (r) set.regions = { [scope.region]: { ...r, w: Math.round(res.w + 2 * REGION_PAD), h: Math.round(res.h + 2 * REGION_PAD + REGION_TITLE) } };
    return set;
  }
  // some variables: laid out at the selection's top-left, then nudged off the variables around them
  const ids = scope.ids.filter((id) => vars.has(id));
  const placed = ids.filter((id) => L.nodes[id]);
  if (ids.length < 2) return null;
  const res = await autoLayout(ids, vars);
  const origin = placed.length
    ? { x: Math.min(...placed.map((id) => L.nodes[id].x)) - 40, y: Math.min(...placed.map((id) => L.nodes[id].y)) - 20 }
    : { x: 0, y: 0 };
  put(res, origin, p, vars, nodes, clouds);
  const chosen = new Set(ids);
  const groups = new Set(ids.map((id) => regionOf(vars.get(id)!, L)));
  const boxes: OBox[] = [];
  for (const v of vars.values()) {
    const q = nodes[v.id] ?? L.nodes[v.id];
    const g = regionOf(v, L);
    if (!q || !groups.has(g)) continue;
    const r = varRect(v, q, L);
    boxes.push({ id: v.id, x: r.x, y: r.y, w: r.w + extraWidth(v), h: r.h, group: g, ...(chosen.has(v.id) ? {} : { fixed: true }) });
  }
  for (const [id, q] of removeOverlaps(boxes)) if (nodes[id]) nodes[id] = { ...nodes[id], ...q };
  return { nodes, clouds, flows: dropPipes(p, vars, chosen) };
}

/**
 * The module overview arranged again (overviewLayout.ts): each module's regions and submodules by
 * the links between them, the top level likewise. Regions keep their size and what is inside them
 * (variables, clouds, pipes' bends) moves with them; nothing is laid out inside. Null with fewer
 * than two regions.
 */
export async function planOverview(p: Project, vars: Map<string, Variable>, sc: Scene): Promise<LayoutSet | null> {
  const L = p.layout, h = sc.hier;
  const leaves = [...sc.regionBoxes.keys()].filter((k) => !isModule(k));
  if (leaves.length < 2) return null;
  const set: Required<Pick<LayoutSet, "nodes" | "clouds" | "flows" | "regions">> = { nodes: {}, clouds: {}, flows: {}, regions: {} };
  const ends = flowEnds(vars.values());
  const order = p.doc.components.map((c) => c.id);
  const roots = [...new Set(leaves.map((k) => { let r = k; while (h.parent.get(r)) r = h.parent.get(r)!; return r; }))];
  const all = [...sc.regionBoxes.values()];
  const left = Math.min(...all.map((b) => b.x)), top = Math.min(...all.map((b) => b.y));
  const members = new Map<string, string[]>();
  for (const [id, k] of sc.regionOfVar) { const xs = members.get(k); if (xs) xs.push(id); else members.set(k, [id]); }
  const nested = await arrangeNested(await getElk(), h, roots, (k) => leaves.includes(k),
    (k) => ({ w: sc.regionBoxes.get(k)!.w, h: sc.regionBoxes.get(k)!.h }),
    (k, x, y) => {
      const b = sc.regionBoxes.get(k)!;
      const dx = Math.round(x - b.x), dy = Math.round(y - b.y);
      const parent = h.parent.get(k);
      set.regions[k] = { ...(L.regions[k] ?? { title: regionTitle(p, k) }), x: Math.round(x), y: Math.round(y), w: b.w, h: b.h, ...(parent ? { parent } : {}) };
      if (!dx && !dy) return;
      for (const id of members.get(k) ?? []) {
        const q = L.nodes[id];
        if (q) set.nodes[id] = { ...q, x: q.x + dx, y: q.y + dy };
        const e = ends.get(id);
        if (e) for (const end of ["source", "sink"] as const) {
          const c = L.clouds[cloudKey(id, end)];
          if (c && !e[end]) set.clouds[cloudKey(id, end)] = { x: c.x + dx, y: c.y + dy };
        }
        const fl = L.flows[id];
        if (fl) set.flows[id] = { points: fl.points.map((q2) => ({ x: q2.x + dx, y: q2.y + dy })) };
      }
    },
    (k, b) => {
      const parent = h.parent.get(k);
      set.regions[k] = { ...(L.regions[k] ?? { title: moduleTitle(k) }), x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.w), h: Math.round(b.h), ...(parent ? { parent } : {}) };
    },
    (a, b) => (order.indexOf(a) + 1 || 1e9) - (order.indexOf(b) + 1 || 1e9) || a.localeCompare(b),
    regionEdges(vars, (id) => sc.regionOfVar.get(id)), { module: 160, top: 320 });
  nested.place(left, top);
  return set;
}

/** Lay out `scope` again and send it (undoable). Returns how many variables were placed (the
 *  overview: how many regions). */
export async function autoLayoutScope(p: Project, vars: Map<string, Variable>, scope: LayoutScope, sc: Scene): Promise<number> {
  const set = await planAutoLayout(p, vars, scope, sc);
  if (!set) return 0;
  await useProject.getState().send([{ op: "layout", set }]);
  // the overview: the regions placed (their variables move with them)
  return "overview" in scope ? Object.keys(set.regions ?? {}).filter((k) => !isModule(k)).length : Object.keys(set.nodes ?? {}).length;
}
