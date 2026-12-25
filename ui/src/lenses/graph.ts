// Graph algorithms over the model's causal structure, for lenses: neighbourhoods, paths,
// feedback loops (Johnson's algorithm, capped) and a heuristic link/loop polarity.
//
// Edges a → b mean "a influences b": every dependency (b's expressions use a), and every pipe
// (flow → stock, + for an inflow, − for an outflow). A stock → flow edge comes from the flow's
// dependencies, as in the document.
import type { LensQuery, Variable, VarKind } from "../doc/types";
import { parseLookup } from "../panels/lib/lookup";

export type Sign = "+" | "-" | "?";

export interface Graph {
  nodes: string[];
  out: Map<string, Set<string>>;
  inn: Map<string, Set<string>>;
  /** sign of each edge, key "a->b" */
  sign: Map<string, Sign>;
}

const ek = (a: string, b: string) => `${a}->${b}`;

export function buildGraph(vars: Iterable<Variable>): Graph {
  const list = [...vars];
  const ids = new Set(list.map((v) => v.id));
  const out = new Map<string, Set<string>>(), inn = new Map<string, Set<string>>();
  const sign = new Map<string, Sign>();
  for (const id of ids) { out.set(id, new Set()); inn.set(id, new Set()); }
  const add = (a: string, b: string, s: Sign) => {
    if (!ids.has(a) || !ids.has(b) || a === b) return;
    out.get(a)!.add(b); inn.get(b)!.add(a);
    sign.set(ek(a, b), s);
  };
  const fns = lookupSigns(list);
  for (const v of list) {
    const inflows = new Set(v.inflows ?? []), outflows = new Set(v.outflows ?? []);
    for (const f of inflows) add(f, v.id, "+");
    for (const f of outflows) add(f, v.id, "-");
    const expr = mainExpression(v);
    for (const d of v.deps ?? []) {
      if (inflows.has(d) || outflows.has(d)) continue;
      add(d, v.id, expr ? exprSign(expr, d, fns) : "?");
    }
  }
  return { nodes: [...ids], out, inn, sign };
}

/** A lookup's direction: "+" when its y never falls (and rises somewhere), "-" when it never
 *  rises (and falls somewhere), "?" when it goes both ways or is flat. */
export function lookupSign(points: [number, number][]): Sign {
  const pts = [...points].sort((a, b) => a[0] - b[0]);
  let up = false, down = false;
  for (let i = 1; i < pts.length; i++) {
    if (pts[i][1] > pts[i - 1][1]) up = true;
    else if (pts[i][1] < pts[i - 1][1]) down = true;
  }
  return up && !down ? "+" : down && !up ? "-" : "?";
}

/** The direction of every lookup (a variable whose value is a piecewise_linear table), by name. */
export function lookupSigns(vars: Iterable<Variable>): Map<string, Sign> {
  const out = new Map<string, Sign>();
  for (const v of vars) {
    const pts = parseLookup(v.value ?? v.equation ?? "");
    if (pts && pts.length > 1) out.set(v.id, lookupSign(pts));
  }
  return out;
}

/** The expression that gives a variable's value over time (not its initial value). */
function mainExpression(v: Variable): string | undefined {
  if (v.kind === "stock") return v.inflows?.length || v.outflows?.length ? undefined : v.rate;
  if (v.parts?.length) return undefined;
  return v.equation ?? v.value;
}

// ---- neighbourhoods and paths -------------------------------------------------------------

/** Variables within `up` steps upstream (causes) and `down` steps downstream (effects) of id. */
export function neighbourhood(g: Graph, id: string, up: number, down: number): Set<string> {
  const seen = new Set<string>([id]);
  const walk = (adj: Map<string, Set<string>>, k: number) => {
    let front = [id];
    for (let i = 0; i < k && front.length; i++) {
      const next: string[] = [];
      for (const x of front) for (const y of adj.get(x) ?? []) if (!seen.has(y)) { seen.add(y); next.push(y); }
      front = next;
    }
  };
  walk(g.inn, up);
  walk(g.out, down);
  return seen;
}

/** A shortest path from → to (breadth first), or null. */
export function shortestPath(g: Graph, from: string, to: string): string[] | null {
  if (!g.out.has(from) || !g.out.has(to)) return null;
  const prev = new Map<string, string | null>([[from, null]]);
  const queue = [from];
  for (let i = 0; i < queue.length; i++) {
    const x = queue[i];
    if (x === to) break;
    for (const y of g.out.get(x)!) if (!prev.has(y)) { prev.set(y, x); queue.push(y); }
  }
  if (!prev.has(to)) return null;
  const path: string[] = [];
  for (let x: string | null = to; x !== null; x = prev.get(x)!) path.push(x);
  return path.reverse();
}

/** Simple paths from → to, shortest first, at most `cap` of them and `maxLen` nodes long. */
export function simplePaths(g: Graph, from: string, to: string, cap = 50, maxLen = 14): string[][] {
  if (!g.out.has(from) || !g.out.has(to)) return [];
  // prune: only nodes that can still reach `to`
  const canReach = new Set<string>([to]);
  const q = [to];
  for (let i = 0; i < q.length; i++) for (const y of g.inn.get(q[i])!) if (!canReach.has(y)) { canReach.add(y); q.push(y); }
  const found: string[][] = [];
  const path = [from];
  const on = new Set([from]);
  const dfs = (x: string) => {
    if (found.length >= cap * 4) return;
    if (x === to) { found.push([...path]); return; }
    if (path.length >= maxLen) return;
    for (const y of g.out.get(x)!) {
      if (on.has(y) || !canReach.has(y)) continue;
      on.add(y); path.push(y);
      dfs(y);
      path.pop(); on.delete(y);
    }
  };
  if (from === to) return [[from]];
  dfs(from);
  return found.sort((a, b) => a.length - b.length).slice(0, cap);
}

// ---- feedback loops -----------------------------------------------------------------------

/** Strongly connected components (Tarjan, iterative). */
export function sccs(g: Graph, within?: Set<string>): string[][] {
  const nodes = within ? [...within] : g.nodes;
  const allowed = within ?? new Set(g.nodes);
  let index = 0;
  const idx = new Map<string, number>(), low = new Map<string, number>(), onStack = new Set<string>();
  const stack: string[] = [];
  const out: string[][] = [];
  for (const s of nodes) {
    if (idx.has(s)) continue;
    const work: [string, Iterator<string>][] = [[s, g.out.get(s)!.values()]];
    idx.set(s, index); low.set(s, index); index++; stack.push(s); onStack.add(s);
    while (work.length) {
      const [v, it] = work[work.length - 1];
      const n = it.next();
      if (!n.done) {
        const w = n.value;
        if (!allowed.has(w)) continue;
        if (!idx.has(w)) {
          idx.set(w, index); low.set(w, index); index++; stack.push(w); onStack.add(w);
          work.push([w, g.out.get(w)!.values()]);
        } else if (onStack.has(w)) low.set(v, Math.min(low.get(v)!, idx.get(w)!));
        continue;
      }
      work.pop();
      if (work.length) { const u = work[work.length - 1][0]; low.set(u, Math.min(low.get(u)!, low.get(v)!)); }
      if (low.get(v) === idx.get(v)) {
        const comp: string[] = [];
        let w: string;
        do { w = stack.pop()!; onStack.delete(w); comp.push(w); } while (w !== v);
        out.push(comp);
      }
    }
  }
  return out;
}

/** Johnson's circuit search for cycles through start, inside the node set `sub`. */
function circuitsFrom(g: Graph, start: string, sub: Set<string>, cap: number, found: string[][]) {
  const blocked = new Set<string>();
  const B = new Map<string, Set<string>>();
  const stack: string[] = [];
  const unblock = (u: string) => {
    const todo = [u];
    while (todo.length) {
      const x = todo.pop()!;
      if (!blocked.delete(x)) continue;
      const bx = B.get(x);
      if (bx) { for (const w of bx) todo.push(w); bx.clear(); }
    }
  };
  // iterative version of CIRCUIT(v) to avoid deep recursion on large models
  type Frame = { v: string; it: Iterator<string>; f: boolean };
  const push = (v: string): Frame => { stack.push(v); blocked.add(v); return { v, it: g.out.get(v)!.values(), f: false }; };
  const frames: Frame[] = [push(start)];
  while (frames.length && found.length < cap) {
    const fr = frames[frames.length - 1];
    const n = fr.it.next();
    if (!n.done) {
      const w = n.value;
      if (!sub.has(w)) continue;
      if (w === start) { found.push([...stack]); fr.f = true; }
      else if (!blocked.has(w)) frames.push(push(w));
      continue;
    }
    frames.pop();
    if (fr.f) unblock(fr.v);
    else for (const w of g.out.get(fr.v)!) {
      if (!sub.has(w)) continue;
      if (!B.has(w)) B.set(w, new Set());
      B.get(w)!.add(fr.v);
    }
    stack.pop();
    if (frames.length && fr.f) frames[frames.length - 1].f = true;
  }
}

/** Every elementary cycle (Johnson's algorithm), at most `cap`. Each cycle lists its nodes once. */
export function allCycles(g: Graph, cap = 1000): string[][] {
  const found: string[][] = [];
  const remaining = new Set(g.nodes);
  for (const s of g.nodes) {
    if (found.length >= cap) break;
    // SCC of s in the subgraph of nodes ≥ s
    const comp = sccs(g, remaining).find((c) => c.includes(s));
    if (comp && (comp.length > 1)) circuitsFrom(g, s, new Set(comp), cap, found);
    remaining.delete(s);
  }
  return found;
}

/** Feedback loops through a variable, shortest first, at most `cap`. Each starts at id. */
export function loopsThrough(g: Graph, id: string, cap = 200): string[][] {
  if (!g.out.has(id)) return [];
  const comp = sccs(g).find((c) => c.includes(id));
  if (!comp || comp.length < 2) return [];
  const found: string[][] = [];
  circuitsFrom(g, id, new Set(comp), cap, found);
  return found.sort((a, b) => a.length - b.length);
}

/** The letter for a loop's polarity (R reinforcing, B balancing, ? unknown) and its long name. */
export function polarityLabel(pol: Sign): { letter: string; name: string } {
  return pol === "+" ? { letter: "R", name: "reinforcing" } : pol === "-" ? { letter: "B", name: "balancing" } : { letter: "?", name: "polarity unknown" };
}

/** Polarity of a loop (product of its link signs); "?" if any link is unknown. */
export function loopPolarity(g: Graph, loop: string[]): Sign {
  let neg = 0;
  for (let i = 0; i < loop.length; i++) {
    const s = g.sign.get(ek(loop[i], loop[(i + 1) % loop.length])) ?? "?";
    if (s === "?") return "?";
    if (s === "-") neg++;
  }
  return neg % 2 ? "-" : "+";
}

// ---- link polarity heuristic --------------------------------------------------------------
// Sign of ∂expr/∂x, assuming every quantity is positive. "?" when the expression is not a
// combination of + − × ÷ and increasing functions around x.

type S = "+" | "-" | "0" | "?";
const neg = (s: S): S => (s === "+" ? "-" : s === "-" ? "+" : s);
const comb = (a: S, b: S): S => (a === "0" ? b : b === "0" ? a : a === b ? a : "?");
const INCREASING = new Set(["smooth", "smooth3", "smoothi", "delay", "delay1", "delay3", "delayn", "delay_fixed", "exp", "log",
  "log10", "sqrt", "sum_over", "prod_over", "max", "min", "integer", "floor", "ceil", "round", "sample_if_true", "forecast"]);

interface Tok { t: "id" | "num" | "op"; v: string }

function tokens(src: string): Tok[] | null {
  const out: Tok[] = [];
  const re = /\s*(?:([\p{L}_][\p{L}\p{N}_!.₀-₉]*)|(\d+\.?\d*(?:[eE][-+]?\d+)?|\.\d+)|(=>|==|!=|<=|>=|&&|\|\||[-+*/^(),;\[\]<>?:=!]))/uy;
  let i = 0;
  while (i < src.length) {
    if (/^\s*$/.test(src.slice(i))) break;
    re.lastIndex = i;
    const m = re.exec(src);
    if (!m) return null;
    if (m[1]) out.push({ t: "id", v: m[1] });
    else if (m[2]) out.push({ t: "num", v: m[2] });
    else out.push({ t: "op", v: m[3] });
    i = re.lastIndex;
  }
  return out;
}

/** Sign of the influence of `x` in `src` (see above). `fns` gives the direction of lookups
 *  called as functions in it: lookup(x) keeps the sign of x when it rises, flips it when it falls. */
export function exprSign(src: string, x: string, fns?: Map<string, Sign>): Sign {
  const ts = tokens(src);
  if (!ts) return "?";
  let p = 0;
  const peek = () => ts[p];
  const isOp = (v: string) => peek()?.t === "op" && peek().v === v;
  const fail = (): never => { throw new Error("parse"); };

  const expr = (): S => {
    let s = term();
    while (isOp("+") || isOp("-")) { const op = ts[p++].v; const r = term(); s = comb(s, op === "-" ? neg(r) : r); }
    if (isOp("?")) { p++; const a = expr(); if (!isOp(":")) fail(); p++; const b = expr(); return s === "0" ? comb(a, b) : "?"; }
    if (["<", ">", "<=", ">=", "==", "!=", "&&", "||"].some(isOp)) { p++; const r = expr(); return s === "0" && r === "0" ? "0" : "?"; }
    return s;
  };
  const term = (): S => {
    let s = unary();
    while (isOp("*") || isOp("/")) { const op = ts[p++].v; const r = unary(); s = comb(s, op === "/" ? neg(r) : r); }
    return s;
  };
  const unary = (): S => {
    if (isOp("-")) { p++; return neg(unary()); }
    if (isOp("+")) { p++; return unary(); }
    if (isOp("!")) { p++; const s = unary(); return s === "0" ? "0" : "?"; }
    let b = atom();
    // Julia's implicit multiplication: 2a, 2(a + b)
    if (ts[p - 1]?.t === "num" && (peek()?.t === "id" || isOp("("))) b = comb(b, atom());
    if (isOp("^")) {
      p++;
      const positiveConst = peek()?.t === "num" && !(ts[p + 1]?.t === "op" && ts[p + 1].v === "(");
      const e = unary();
      return e === "0" && (positiveConst || b === "0") ? b : "?";
    }
    return b;
  };
  const args = (): S[] => {
    const out: S[] = [];
    p++; // (
    while (!isOp(")")) {
      // keyword arguments after ';' or name = value: their influence is unknown unless absent
      if (isOp(";") || isOp(",")) { p++; continue; }
      if (peek()?.t === "id" && ts[p + 1]?.t === "op" && ts[p + 1].v === "=") { p += 2; const s = expr(); out.push(s === "0" ? "0" : "?"); continue; }
      if (!peek()) fail();
      out.push(expr());
    }
    p++; // )
    return out;
  };
  const atom = (): S => {
    const t = peek();
    if (!t) fail();
    if (t.t === "num") { p++; return "0"; }
    if (t.t === "op" && t.v === "(") {
      p++;
      const s = expr();
      if (isOp(",")) { while (!isOp(")")) { p++; expr(); } }
      if (!isOp(")")) fail();
      p++;
      return s;
    }
    if (t.t === "op" && t.v === "[") { // array literal
      p++; let s: S = "0";
      while (!isOp("]")) { if (isOp(",") || isOp(";")) { p++; continue; } s = comb(s, expr()); }
      p++; return s;
    }
    if (t.t === "id") {
      p++;
      let s: S = t.v === x ? "+" : "0";
      if (isOp("[")) { // indexing: x[region = At(:north)] keeps the sign of x
        let depth = 0;
        do { if (isOp("[")) depth++; if (isOp("]")) depth--; p++; } while (depth > 0 && p < ts.length);
      }
      if (isOp("(")) {
        const a = args();
        if (t.v === x) return "+";                         // x(t - τ; init): a delayed value of x
        if (t.v === "ifelse") return a.length === 3 && a[0] === "0" ? comb(a[1], a[2]) : a.every((z) => z === "0") ? "0" : "?";
        const dir = fns?.get(t.v);
        if (dir && a.length === 1) return a[0] === "0" ? "0" : dir === "+" ? a[0] : dir === "-" ? neg(a[0]) : "?";
        if (INCREASING.has(t.v)) return a.reduce<S>((acc, z, i) => (i === 0 || t.v === "max" || t.v === "min" || t.v === "sum_over" ? comb(acc, z) : z === "0" ? acc : "?"), "0");
        if (a.every((z) => z === "0")) return "0";
        return "?";
      }
      return s;
    }
    if (t.t === "op" && t.v === ":") { p++; if (peek()?.t === "id") p++; return "0"; } // :symbol
    return fail();
  };
  try {
    const s = expr();
    if (p < ts.length) return "?";
    return s === "0" ? "?" : s;
  } catch {
    return "?";
  }
}

// ---- lens queries -------------------------------------------------------------------------

export interface FilterQuery { components?: string[]; kinds?: VarKind[]; unit?: string; text?: string; dims?: string[] }

/** components may hold "group:<path>" entries: every variable of a component in that module (or below). */
export function filterVariables(vars: Iterable<Variable>, q: FilterQuery, regionOf?: (v: Variable) => string,
  groupOf?: (v: Variable) => string | undefined): string[] {
  const text = q.text?.trim().toLowerCase();
  const out: string[] = [];
  const groups = (q.components ?? []).filter((c) => c.startsWith("group:")).map((c) => c.slice(6));
  const inGroup = (v: Variable) => {
    const g = groupOf?.(v);
    return !!g && groups.some((p) => g === p || g.startsWith(p + "/"));
  };
  for (const v of vars) {
    if (q.components?.length && !q.components.includes(v.component) && !(regionOf && q.components.includes(regionOf(v))) && !inGroup(v)) continue;
    if (q.kinds?.length && !q.kinds.includes(v.kind)) continue;
    if (q.unit && v.unit !== q.unit) continue;
    if (q.dims?.length && !q.dims.every((d) => v.dims.includes(d))) continue;
    if (text && !`${v.id} ${v.title ?? ""} ${v.description ?? ""}`.toLowerCase().includes(text)) continue;
    out.push(v.id);
  }
  return out;
}

/** A loop lens with `others` adds at most this many other loops through its first variable… */
export const OTHER_LOOPS = 6;
/** …and stops adding loops past this many variables. */
export const OTHER_LOOPS_MAX_VARS = 60;

/** The variables a lens shows, the one it is about (for ghosting other regions) and, for a loop
 *  lens, the loop in order (drawn as a circle). */
export function lensMembers(g: Graph, vars: Map<string, Variable>, q: LensQuery, regionOf?: (v: Variable) => string,
  groupOf?: (v: Variable) => string | undefined): { ids: Set<string>; focus: string[]; loop?: string[] } {
  switch (q.kind) {
    case "neighbourhood":
      return { ids: neighbourhood(g, q.of, q.up, q.down), focus: [q.of] };
    case "loop": {
      const loop = q.ids.filter((id) => vars.has(id));
      const ids = new Set(loop);
      if (q.others && loop.length) {
        const key = [...loop].sort().join(" ");
        let n = 0;
        for (const l of loopsThrough(g, loop[0], 200)) {
          if (n >= OTHER_LOOPS || ids.size >= OTHER_LOOPS_MAX_VARS) break;
          if ([...l].sort().join(" ") === key) continue;
          for (const id of l) ids.add(id);
          n++;
        }
      }
      return { ids, focus: loop.slice(0, 1), loop };
    }
    case "path": {
      const ids = new Set<string>();
      for (const p of simplePaths(g, q.from, q.to, 20)) for (const x of p) ids.add(x);
      if (!ids.size) { ids.add(q.from); ids.add(q.to); }
      return { ids: new Set([...ids].filter((id) => vars.has(id))), focus: [q.from, q.to] };
    }
    case "filter":
      return { ids: new Set(filterVariables(vars.values(), q, regionOf, groupOf)), focus: [] };
  }
}
