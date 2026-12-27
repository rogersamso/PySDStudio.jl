// Pure helpers that read the stock-and-flow structure out of the document.
import type { Component, Input, Layout, Project, Variable, VarKind } from "../doc/types";

export interface FlowEnds { source: string | null; sink: string | null }

/** For each flow: the stock it drains (source) and the stock it fills (sink); null = cloud. */
export function flowEnds(vars: Iterable<Variable>): Map<string, FlowEnds> {
  const out = new Map<string, FlowEnds>();
  const get = (f: string) => {
    let e = out.get(f);
    if (!e) out.set(f, (e = { source: null, sink: null }));
    return e;
  };
  for (const v of vars) {
    if (v.kind === "flow") get(v.id);
    if (v.kind !== "stock") continue;
    for (const f of v.outflows ?? []) get(f).source = v.id;
    for (const f of v.inflows ?? []) get(f).sink = v.id;
  }
  return out;
}

export const cloudKey = (flow: string, end: "source" | "sink") => `${flow}:${end}`;
export const cloudNodeId = (flow: string, end: "source" | "sink") => `cloud:${flow}:${end}`;
export const regionNodeId = (region: string) => `region:${region}`;
export const linkKey = (from: string, to: string) => `${from}->${to}`;

/** The region a variable is drawn in: its layout region, else its component. */
export function regionOf(v: Variable, layout: Layout): string {
  return layout.nodes[v.id]?.region ?? v.component;
}

export interface InfoLink { from: string; to: string }

/** Info links into v: one per dependency, except a stock's own inflows/outflows (drawn as pipes). */
export function infoLinksInto(v: Variable, vars: Map<string, Variable>): InfoLink[] {
  const pipes = v.kind === "stock" ? new Set([...(v.inflows ?? []), ...(v.outflows ?? [])]) : null;
  const out: InfoLink[] = [];
  for (const d of v.deps ?? []) {
    if (d === v.id || pipes?.has(d) || !vars.has(d)) continue;
    out.push({ from: d, to: v.id });
  }
  return out;
}

/** All region keys: every component, plus any region in the layout ("view:…"). */
/** Leaf region keys (components, views); module regions ("group:…") are in hierarchy.ts. */
export function regionKeys(p: Project): string[] {
  const keys = new Set<string>(p.doc.components.map((c) => c.id));
  for (const k of Object.keys(p.layout.regions)) if (!k.startsWith("group:")) keys.add(k);
  for (const n of Object.values(p.layout.nodes)) if (n.region && !n.region.startsWith("group:")) keys.add(n.region);
  return [...keys];
}

export function regionTitle(p: Project, key: string): string {
  const r = p.layout.regions[key];
  if (r?.title) return r.title;
  const c = p.doc.components.find((c) => c.id === key);
  if (c) {
    if (c.title) return c.title;
    if (c.name) return c.name;
    // a new model's one unnamed component is called after its file (equations.jl): show the model's name
    return c.id === "equations" || c.id === "equations_view" ? p.name : c.id;
  }
  if (key.startsWith("group:")) { const path = key.slice(6); return path.slice(path.lastIndexOf("/") + 1); }
  return key.startsWith("view:") ? key.slice(5) : key;
}

const IDENT = /^[\p{L}_][\p{L}\p{N}_!]*$/u;
export const isIdentifier = (s: string) => IDENT.test(s);

/** The id a new variable named `name` gets in component `c`. */
export function variableId(name: string, c: Component | undefined): string {
  return c?.name ? `${c.name}.${name}` : name;
}

/** "stock_1", "stock_2"…: the first free name for a kind in a component. */
export function autoName(kind: VarKind, c: Component | undefined, taken: { has(id: string): boolean }): string {
  for (let i = 1; ; i++) {
    const n = `${kind}_${i}`;
    if (!taken.has(variableId(n, c))) return n;
  }
}

/** A new variable with sensible defaults for its kind. A data variable reads the model's first
 *  input sheet (time in column A, values in B) when it has one, else a series of points. */
export function newVariable(kind: VarKind, name: string, c: Component, inputs: Input[] = []): Variable {
  const v: Variable = { id: variableId(name, c), name, component: c.id, kind, dims: [], unit: "" };
  switch (kind) {
    case "stock": v.initialValue = "0"; v.inflows = []; v.outflows = []; break;
    case "flow": case "auxiliary": case "initial": v.equation = "0"; break;
    case "parameter": v.value = "0"; break;
    case "lookup": v.value = "piecewise_linear(0 => 0, 1 => 1)"; break;
    case "data":
      v.value = inputs.length ? `data(${inputs[0].name}, "A", "B")` : "piecewise_linear(0 => 0, 10 => 1)";
      break;
  }
  return v;
}
