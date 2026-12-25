// The map's hierarchy (design §3.4): modules ("group:<path>" regions) contain submodules and
// component regions. Pure functions.
import type { Project } from "../doc/types";

export const GROUP = "group:";
export const isModule = (key: string) => key.startsWith(GROUP);
export const moduleKey = (path: string) => GROUP + path;
export const modulePath = (key: string) => key.slice(GROUP.length);

export interface Hierarchy {
  /** region key → its parent region key (modules and leaves) */
  parent: Map<string, string | undefined>;
  depth: Map<string, number>;
  children: Map<string, string[]>;
  modules: string[];         // by depth, outermost first
  leaves: string[];          // component and view regions
  /** card levels of the semantic zoom: the deepest leaf depth + 1 (1 = no modules) */
  levels: number;
}

/** Every leaf region key: components, view regions, regions variables are placed in. */
export function leafKeys(p: Project): string[] {
  const keys = new Set<string>(p.doc.components.map((c) => c.id));
  for (const k of Object.keys(p.layout.regions)) if (!isModule(k)) keys.add(k);
  for (const n of Object.values(p.layout.nodes)) if (n.region && !isModule(n.region)) keys.add(n.region);
  return [...keys];
}

function parentPath(path: string): string | undefined {
  const i = path.lastIndexOf("/");
  return i > 0 ? path.slice(0, i) : undefined;
}

export function buildHierarchy(p: Project, leaves: string[] = leafKeys(p)): Hierarchy {
  const L = p.layout;
  const comp = new Map(p.doc.components.map((c) => [c.id, c]));
  const parent = new Map<string, string | undefined>();
  const modules = new Set<string>();
  const addModule = (key: string) => {
    if (modules.has(key)) return;
    modules.add(key);
    const path = modulePath(key);
    const stored = L.regions[key]?.parent;
    const pp = stored ?? (parentPath(path) ? moduleKey(parentPath(path)!) : undefined);
    parent.set(key, pp);
    if (pp && isModule(pp)) addModule(pp);
  };
  for (const k of Object.keys(L.regions)) if (isModule(k)) addModule(k);
  for (const k of leaves) {
    const g = comp.get(k)?.group?.trim();
    const pk = L.regions[k]?.parent ?? (g ? moduleKey(g) : undefined);
    parent.set(k, pk && isModule(pk) ? pk : undefined);
    if (pk && isModule(pk)) addModule(pk);
  }
  // depths (guard against cycles in hand-edited layouts)
  const depth = new Map<string, number>();
  const depthOf = (k: string, seen = new Set<string>()): number => {
    const d = depth.get(k);
    if (d !== undefined) return d;
    const pk = parent.get(k);
    if (!pk || seen.has(k)) { depth.set(k, 0); return 0; }
    seen.add(k);
    const v = depthOf(pk, seen) + 1;
    depth.set(k, v);
    return v;
  };
  const children = new Map<string, string[]>();
  for (const k of [...modules, ...leaves]) {
    depthOf(k);
    const pk = parent.get(k);
    if (pk) { if (!children.has(pk)) children.set(pk, []); children.get(pk)!.push(k); }
  }
  const levels = Math.max(1, ...leaves.map((k) => (depth.get(k) ?? 0) + 1));
  return {
    parent, depth, children, leaves,
    modules: [...modules].sort((a, b) => depth.get(a)! - depth.get(b)! || a.localeCompare(b)),
    levels,
  };
}

/** All regions inside a region (any depth). */
export function descendants(h: Hierarchy, key: string): Set<string> {
  const out = new Set<string>();
  const todo = [...(h.children.get(key) ?? [])];
  while (todo.length) {
    const k = todo.pop()!;
    if (out.has(k)) continue;
    out.add(k);
    todo.push(...(h.children.get(k) ?? []));
  }
  return out;
}

/** The region shown for `leaf` at card level `level`: its ancestor at that depth, or itself if shallower. */
export function cardOf(h: Hierarchy, leaf: string, level: number): string {
  let k = leaf;
  while ((h.depth.get(k) ?? 0) > level) {
    const pk = h.parent.get(k);
    if (!pk) break;
    k = pk;
  }
  return k;
}

/** Zoom thresholds of the semantic zoom: variables from `full` up; below, one card level per
 *  factor `ratio`, deepest (components) first. */
export const FULL_ZOOM = 0.45;
export const LEVEL_RATIO = 2.3;
/** From FULL_ZOOM up to this zoom (intermediate zoom), links between regions are drawn as one thick
 *  bundle per pair of regions or modules. */
export const BUNDLE_ZOOM = 0.7;

/** The card level for a zoom (0 = top modules … levels-1 = components), or null = variables. */
export function zoomLevel(zoom: number, levels: number): number | null {
  if (zoom >= FULL_ZOOM) return null;
  const steps = Math.floor(Math.log(FULL_ZOOM / zoom) / Math.log(LEVEL_RATIO));
  return Math.max(0, levels - 1 - steps);
}

export function moduleTitle(key: string): string {
  const path = modulePath(key);
  const i = path.lastIndexOf("/");
  return i >= 0 ? path.slice(i + 1) : path;
}
