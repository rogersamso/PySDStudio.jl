// Lookups written as `piecewise_linear(x1 => y1, x2 => y2, …)`: parse to points and print back.

export type LookupPoint = [number, number];

/** Split a call's argument text at top-level commas (ignoring commas inside (), [], {} and strings). */
export function splitArgs(s: string): string[] {
  const out: string[] = [];
  let depth = 0, cur = "", str: string | null = null;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (str) {
      cur += c;
      if (c === "\\") { cur += s[++i] ?? ""; continue; }
      if (c === str) str = null;
      continue;
    }
    if (c === '"') { str = c; cur += c; continue; }
    if ("([{".includes(c)) depth++;
    if (")]}".includes(c)) depth--;
    if ((c === "," || c === ";") && depth === 0) { out.push(cur.trim()); if (c === ";") out.push(";"); cur = ""; continue; }
    cur += c;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

/** `f(args)` → {fn, args} when the whole text is one call; null otherwise. */
export function parseCall(expr: string): { fn: string; args: string } | null {
  const m = /^\s*([A-Za-z_][\w.]*)\s*\(([\s\S]*)\)\s*$/.exec(expr);
  if (!m) return null;
  // the parenthesis opened after fn must close at the very end
  let depth = 0, str = false;
  const body = m[2];
  for (let i = 0; i < body.length; i++) {
    const c = body[i];
    if (str) { if (c === "\\") i++; else if (c === '"') str = false; continue; }
    if (c === '"') str = true;
    else if (c === "(") depth++;
    else if (c === ")") { depth--; if (depth < 0) return null; }
  }
  return depth === 0 ? { fn: m[1], args: body } : null;
}

const NUM = String.raw`[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?|[-+]?Inf`;
const PAIR = new RegExp(String.raw`^\(?\s*(${NUM})\s*=>\s*(${NUM})\s*\)?$`);

function num(s: string): number {
  if (/Inf$/.test(s)) return s.startsWith("-") ? -Infinity : Infinity;
  return Number(s);
}

/** Points of `piecewise_linear(…)`, or null if the text isn't one with number points. */
export function parseLookup(expr: string): LookupPoint[] | null {
  const c = parseCall(expr ?? "");
  if (!c || c.fn !== "piecewise_linear") return null;
  const args = splitArgs(c.args);
  const pts: LookupPoint[] = [];
  for (const a of args) {
    const m = PAIR.exec(a);
    if (!m) return null;
    pts.push([num(m[1]), num(m[2])]);
  }
  return pts;
}

/** A number in its shortest form that Julia reads back (1, 0.5, 1e-7, Inf). */
export function fmtNum(n: number): string {
  if (n === Infinity) return "Inf";
  if (n === -Infinity) return "-Inf";
  if (Number.isNaN(n)) return "NaN";
  // round away float noise from dragging
  const r = Number(n.toPrecision(12));
  return String(r);
}

export function printLookup(points: LookupPoint[]): string {
  const sorted = [...points].sort((a, b) => a[0] - b[0]);
  return `piecewise_linear(${sorted.map(([x, y]) => `${fmtNum(x)} => ${fmtNum(y)}`).join(", ")})`;
}

/** Round a value to a "nice" step for dragging. */
export function niceStep(span: number): number {
  if (!(span > 0)) return 0.01;
  const raw = span / 100;
  const p = Math.pow(10, Math.floor(Math.log10(raw)));
  for (const k of [1, 2, 5, 10]) if (k * p >= raw) return k * p;
  return 10 * p;
}
export function snap(v: number, step: number): number {
  return Number((Math.round(v / step) * step).toPrecision(12));
}
