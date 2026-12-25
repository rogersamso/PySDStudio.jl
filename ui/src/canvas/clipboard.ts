// Copy and paste, the pure parts: a model fragment from a selection (design §3.5), reading one back
// from text, the clipboard (system clipboard with an in-app fallback) and where repeated pastes go.
// The engine's `paste` operation does the renaming; the actions are in copyPaste.ts.
import type { Fragment, Point, Project, Variable } from "../doc/types";
import { cloudKey, regionOf } from "./model";

export const FRAGMENT_FORMAT = "pysdstudio-fragment/1";

/** The variable ids a selection stands for: its variables, and every variable of a selected region
 *  ("region:<key>"), each once. Also the components copied whole (selected regions that are components). */
export function selectionMembers(p: Project, selection: string[]): { ids: string[]; components: string[] } {
  const ids: string[] = [], components: string[] = [];
  const seen = new Set<string>();
  const add = (id: string) => { if (!seen.has(id)) { seen.add(id); ids.push(id); } };
  const known = new Set(p.doc.variables.map((v) => v.id));
  for (const id of selection) {
    if (id.startsWith("region:")) {
      const key = id.slice(7);
      const isComp = p.doc.components.some((c) => c.id === key);
      if (isComp && !components.includes(key)) components.push(key);
      for (const v of p.doc.variables) if (regionOf(v, p.layout) === key || (isComp && v.component === key)) add(v.id);
    } else if (known.has(id)) add(id);
  }
  return { ids, components };
}

/** The word `sym` in a unit string ("Widget/Day" names "Day", "Widgets" doesn't name "Widget"). */
export function mentionsUnit(unit: string, sym: string): boolean {
  const esc = sym.replace(/[\\^$.|?*+()[\]{}]/g, "\\$&");
  return new RegExp(`(?<![\\p{L}\\p{N}_])${esc}(?![\\p{L}\\p{N}_])`, "u").test(unit);
}

/**
 * The fragment for a selection (the same as the engine's `fragment`): the variables with their
 * equations, the dimensions and custom units they use, their layout. `pos` gives positions not yet
 * saved (automatic placement). A stock keeps only the flows copied with it; a flow whose stock stays
 * behind gets a cloud where that stock is. Null when the selection holds no variable.
 */
export function buildFragment(p: Project, selection: string[], pos?: (id: string) => Point | undefined): Fragment | null {
  const { ids, components } = selectionMembers(p, selection);
  if (!ids.length) return null;
  const L = p.layout;
  const byId = new Map(p.doc.variables.map((v) => [v.id, v]));
  const inside = new Set(ids);
  const where = (id: string) => pos?.(id) ?? L.nodes[id];
  const variables: Variable[] = ids.map((id) => {
    const { deps: _d, diagnostics: _g, ...v } = byId.get(id)!;
    if (v.kind === "stock") {
      if (v.inflows) v.inflows = v.inflows.filter((f) => inside.has(f));
      if (v.outflows) v.outflows = v.outflows.filter((f) => inside.has(f));
    }
    return v;
  });
  // dimensions: those used, then subrange parents; parents first
  const dims = new Map(p.doc.dimensions.map((d) => [d.name, d]));
  const used: string[] = [];
  const queue = variables.flatMap((v) => v.dims);
  while (queue.length) {
    const n = queue.shift()!;
    if (used.includes(n) || !dims.has(n)) continue;
    used.push(n);
    const parent = dims.get(n)!.subrangeOf;
    if (parent) queue.push(parent);
  }
  used.sort((a, b) => Number(!!dims.get(a)!.subrangeOf) - Number(!!dims.get(b)!.subrangeOf) || (a < b ? -1 : a > b ? 1 : 0));
  const units = p.doc.units.filter((u) => variables.some((v) => mentionsUnit(v.unit, u.symbol)));
  const layout: Fragment["layout"] = { nodes: {}, flows: {}, clouds: {}, links: {}, regions: {} };
  for (const id of ids) {
    const n = where(id);
    if (n) layout.nodes[id] = { ...L.nodes[id], x: n.x, y: n.y };
    if (L.flows[id]) layout.flows[id] = L.flows[id];
  }
  const stockOf = new Map<string, string>();     // "<flow>:<end>" → stock
  for (const v of p.doc.variables) if (v.kind === "stock") {
    for (const f of v.inflows ?? []) stockOf.set(cloudKey(f, "sink"), v.id);
    for (const f of v.outflows ?? []) stockOf.set(cloudKey(f, "source"), v.id);
  }
  for (const id of ids) {
    if (byId.get(id)!.kind !== "flow") continue;
    for (const end of ["source", "sink"] as const) {
      const key = cloudKey(id, end);
      const s = stockOf.get(key);
      if (!s) { if (L.clouds[key]) layout.clouds[key] = L.clouds[key]; }
      else if (!inside.has(s)) {
        const at = where(s);
        if (at) layout.clouds[key] = { x: at.x, y: at.y };        // the stock stays behind: a cloud there
      }
    }
  }
  for (const [k, x] of Object.entries(L.links)) {
    const [a, b] = k.split("->");
    if (inside.has(a) && inside.has(b)) layout.links[k] = x;
  }
  for (const c of components) if (L.regions[c]) layout.regions[c] = L.regions[c];
  return {
    format: FRAGMENT_FORMAT, model: p.name, variables,
    components: p.doc.components.filter((c) => components.includes(c.id)),
    dimensions: used.map((n) => dims.get(n)!), units, layout,
  };
}

/** A fragment read back from clipboard text, or null when the text isn't one. */
export function parseFragment(text: string | null | undefined): Fragment | null {
  if (!text || !text.trimStart().startsWith("{")) return null;
  let x: unknown;
  try { x = JSON.parse(text); } catch { return null; }
  const f = x as Partial<Fragment> | null;
  if (!f || typeof f !== "object" || f.format !== FRAGMENT_FORMAT || !Array.isArray(f.variables)) return null;
  return {
    format: FRAGMENT_FORMAT, model: f.model, variables: f.variables,
    components: Array.isArray(f.components) ? f.components : [],
    dimensions: Array.isArray(f.dimensions) ? f.dimensions : [],
    units: Array.isArray(f.units) ? f.units : [],
    layout: { nodes: {}, flows: {}, clouds: {}, links: {}, regions: {}, ...(f.layout ?? {}) },
  };
}

/** The centre of a fragment's nodes (null when none has a position). */
export function fragmentCentre(f: Fragment): Point | null {
  const pts = Object.values(f.layout.nodes);
  if (!pts.length) return null;
  const xs = pts.map((q) => q.x), ys = pts.map((q) => q.y);
  return { x: (Math.min(...xs) + Math.max(...xs)) / 2, y: (Math.min(...ys) + Math.max(...ys)) / 2 };
}

// ---- where pastes go -----------------------------------------------------------------

/** How far each repeated paste of the same thing at the same spot moves. */
export const PASTE_STEP = 30;
let last: { key: string; at: Point; n: number } | null = null;

/**
 * Where a paste of `key` (the fragment's text) aimed at `at` goes: `at` itself the first time, then
 * PASTE_STEP further right and down for each repeat at the same spot, so copies don't stack.
 * `first`: the step of the first one (1 for Duplicate: never on top of the original).
 */
export function nextSpot(key: string, at: Point, first = 0): Point {
  const again = last && last.key === key && Math.hypot(last.at.x - at.x, last.at.y - at.y) < 10;   // (a view refitted meanwhile moves the pointer a little)
  const n = again ? last!.n + 1 : first;
  last = { key, at, n };
  return { x: Math.round(at.x + n * PASTE_STEP), y: Math.round(at.y + n * PASTE_STEP) };
}

/** Forget the repeats (tests). */
export function resetSpots() { last = null; }

// ---- the clipboard ----------------------------------------------------------------------

const KEY = "pysdstudio-clipboard";
let memory: string | null = null;

/** Keep a copy in the app (and the browser's storage: other tabs of this server), for when the
 *  system clipboard can't be used (no Clipboard API over plain http, permission refused). */
export function remember(text: string) {
  memory = text;
  try { localStorage.setItem(KEY, text); } catch { /* private mode, full */ }
}

/** The last copy made in the app (this tab or another of the same server). */
export function recalled(): string | null {
  try { return localStorage.getItem(KEY) ?? memory; } catch { return memory; }
}

/** Text waiting for the `copy` event that document.execCommand("copy") fires (see copyPaste.ts). */
export const pending = { text: null as string | null };

/**
 * Put text on the clipboard from a button or menu: the Clipboard API where the page may use it
 * (https, localhost), else the `copy` event of execCommand (still allowed during a click). The app
 * keeps a copy either way. Resolves true when the system clipboard got it.
 */
export async function writeClipboard(text: string): Promise<boolean> {
  remember(text);
  if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
    try { await navigator.clipboard.writeText(text); return true; } catch { /* not allowed: try the old way */ }
  }
  pending.text = text;
  try { return typeof document.execCommand === "function" && document.execCommand("copy") && pending.text === null; }
  catch { return false; } finally { pending.text = null; }
}

/** Clipboard text for a paste from a button or menu: the system clipboard when it holds a fragment
 *  and the page may read it, else the app's last copy. */
export async function readClipboard(): Promise<string | null> {
  if (typeof navigator !== "undefined" && navigator.clipboard?.readText) {
    try {
      const t = await navigator.clipboard.readText();
      if (parseFragment(t)) return t;
    } catch { /* not allowed or not available */ }
  }
  return recalled();
}
