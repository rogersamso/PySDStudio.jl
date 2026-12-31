// Pure helpers: compact text for an LLM, name checks, result statistics (tested).
import type { Diagnostic, Patch, Project, Series, Variable } from "./types.js";

const JULIA_KEYWORDS = new Set(("baremodule begin break catch const continue do else elseif end export false finally for " +
  "function global if import let local macro module quote return struct true try using while abstract mutable primitive " +
  "type where in isa outer").split(" "));
const RESERVED = new Set(["t", "t₀", "D", "Inf", "NaN", "pi", "π", "time"]);

/** null if `name` is a usable variable name, else a message saying why and what to use. */
export function checkName(name: string): string | null {
  if (!name) return "a name is required";
  const suggestion = name.trim().replace(/([a-z0-9])([A-Z])/g, "$1_$2").replace(/[^\p{L}\p{N}_]+/gu, "_")
    .replace(/_+/g, "_").replace(/^_|_$/g, "").replace(/^(\d)/, "_$1").toLowerCase();
  if (!/^[\p{L}_][\p{L}\p{N}_]*$/u.test(name)) {
    return `"${name}" is not a valid Julia identifier (letters, digits and _ only, not starting with a digit; no spaces, dots or dashes). Try "${suggestion || "x"}".`;
  }
  if (JULIA_KEYWORDS.has(name)) return `"${name}" is a Julia keyword; pick another name (e.g. "${name}_value").`;
  if (RESERVED.has(name)) return `"${name}" is reserved in the DSL (time is \`t\`); pick another name.`;
  return null;
}

/** Style advice (not an error): snake_case. */
export function nameAdvice(name: string): string | null {
  return /[A-Z]/.test(name) ? `tip: model names are usually snake_case ("${name.replace(/([a-z0-9])([A-Z])/g, "$1_$2").toLowerCase()}").` : null;
}

const fmtNum = (x: number | null | undefined): string => {
  if (x == null || Number.isNaN(x)) return "NaN";
  const a = Math.abs(x);
  if (a !== 0 && (a >= 1e6 || a < 1e-4)) return x.toExponential(4);
  return String(Number(x.toPrecision(6)));
};
export { fmtNum };

const lim = (l: Variable["limits"]) => l ? `[${l.map((x) => (x === null ? "Inf" : x)).join(", ")}]` : "";

/** One line per variable: kind id[dims] (unit) = expression … */
export function variableLine(v: Variable): string {
  const dims = v.dims.length ? `[${v.dims.join(", ")}]` : "";
  const unit = v.unit ? ` (${v.unit})` : "";
  let eq = "";
  if (v.kind === "stock") {
    const r = v.inflows?.length || v.outflows?.length
      ? [...(v.inflows ?? []).map((f, i) => (i ? `+ ${f}` : f)), ...(v.outflows ?? []).map((f) => `- ${f}`)].join(" ")
      : v.rate ?? "0";
    eq = ` d/dt = ${r}; initial = ${v.initialValue ?? "?"}`;
  } else if (v.value !== undefined) eq = ` = ${v.value}`;
  else if (v.equation !== undefined) eq = ` = ${v.equation}`;
  const parts = v.parts?.length ? ` +${v.parts.length} partial equation(s)` : "";
  const extra = [lim(v.limits) && `limits ${lim(v.limits)}`, v.nonnegative && "nonnegative", v.input && "input", v.output && "output"]
    .filter(Boolean).join(", ");
  const diag = (v.diagnostics ?? []).map((d) => ` !${d.severity}: ${d.message}`).join("");
  return `${v.kind} ${v.id}${dims}${unit}${eq}${parts}${extra ? `  {${extra}}` : ""}${diag}`;
}

export interface SummaryOptions { component?: string; maxVariables?: number }

/** Compact model summary (get_model). */
/** A model opened read-only: translated by Python PySD to Python. */
export const isReadOnly = (p: Project): boolean => p.backend === "python";

/** A model of PySD's ModelingToolkit backend: edited in its own code, within what its code takes. */
export const isMtk = (p: Project): boolean => p.backend === "mtk";

/** A model in the code of another of PySD's backends (Python, ModelingToolkit): convert_model, no XMILE. */
export const isTranslated = (p: Project): boolean => isReadOnly(p) || isMtk(p);

export function modelSummary(p: Project, opts: SummaryOptions = {}): string {
  const d = p.doc;
  const max = opts.maxVariables ?? 150;
  const t = d.time;
  const out: string[] = [];
  out.push(`Model ${p.name} — ${p.path ? `saved at ${p.path}` : "not saved yet"}${p.dirty ? ", unsaved changes" : ""}, version ${p.version}`);
  if (p.backend === "python") {
    out.push(`Read-only: a Python PySD model (${p.python?.file ?? "a .py file"}); equations are Python code. It runs with Python PySD. ` +
      (p.python?.source ? `convert_model makes it editable (from ${p.python.source}).`
        : "convert_model makes it editable from its Python code (the .mdl/XMILE it came from isn't next to it)."));
    for (const n of p.python?.notes ?? []) out.push(`Note: ${n}`);
  }
  if (p.backend === "mtk") {
    out.push(`A ModelingToolkit model (${p.mtk?.file ?? "a .jl file"}); equations are ModelingToolkit code, and edits are written ` +
      "into it (equations, values, initial values, units, descriptions, limits, new and deleted stocks, flows, auxiliaries and " +
      "parameters, renames, flows, time settings; not dimensions, lookups, data, units, components, inputs, copy and paste). " +
      "It runs with ModelingToolkit: the first run of a session loads the model (minutes for a large one), later runs take seconds. " +
      (p.mtk?.source ? `convert_model makes a PySD.jl project of it (from ${p.mtk.source}).`
        : "It can't be converted: the .mdl/XMILE it came from isn't next to it."));
    if (p.mtk?.packages?.length) out.push(`Packages it needs in the app's Julia environment: ${p.mtk.packages.join(", ")}`);
  }
  out.push(`Time: ${t.start} → ${t.stop} ${t.unit}, dt ${t.dt}, saveat ${t.saveat}${d.numerics !== "julia" ? `, numerics ${d.numerics}` : ""}`);
  if (d.dimensions.length) {
    out.push("Dimensions: " + d.dimensions.map((x) => `${x.name} = [${x.elements.join(", ")}]${x.subrangeOf ? ` ⊂ ${x.subrangeOf}` : ""}`).join("; "));
  }
  if (d.units.length) out.push("Custom units: " + d.units.map((u) => u.symbol).join(", "));
  if (d.inputs.length) out.push("Excel inputs: " + d.inputs.map((i) => `${i.name} = ${i.file}:${i.sheet}`).join("; "));
  const count = (c: string) => d.variables.filter((v) => v.component === c).length;
  out.push("Components: " + d.components.map((c) =>
    `${c.id}${c.name ? ` (namespace "${c.name}.")` : ""}${c.title ? ` "${c.title}"` : ""}: ${count(c.id)} variables`).join("; "));
  let vars = d.variables;
  if (opts.component) {
    if (!d.components.some((c) => c.id === opts.component)) {
      out.push(`No component "${opts.component}". Components: ${d.components.map((c) => c.id).join(", ")}.`);
      return out.join("\n");
    }
    vars = vars.filter((v) => v.component === opts.component);
  }
  if (!vars.length) out.push("Variables: none yet.");
  else {
    out.push(`Variables (${vars.length}${opts.component ? ` in ${opts.component}` : ""}):`);
    const order = ["stock", "flow", "auxiliary", "initial", "parameter", "lookup", "data"];
    const sorted = [...vars].sort((a, b) => a.component.localeCompare(b.component) || order.indexOf(a.kind) - order.indexOf(b.kind) || a.id.localeCompare(b.id));
    let comp = "";
    for (const v of sorted.slice(0, max)) {
      if (v.component !== comp && d.components.length > 1) { comp = v.component; out.push(`[${comp}]`); }
      out.push("  " + variableLine(v));
    }
    if (sorted.length > max) {
      out.push(`… ${sorted.length - max} more variables not shown. Call get_model with component=<id> (one of: ${d.components.map((c) => c.id).join(", ")}), or get_variable for one.`);
    }
  }
  const nd = d.variables.reduce((n, v) => n + (v.diagnostics?.length ?? 0), 0);
  out.push(nd ? `Diagnostics: ${nd} (shown with ! above)` : "Diagnostics: none recorded (call check_model to build and check).");
  if (d.code.length) out.push(`Code blocks: ${d.code.map((c) => c.id).join(", ")}`);
  return out.join("\n");
}

/** Full detail of one variable (get_variable). */
export function variableDetail(v: Variable, all: Variable[]): string {
  const usedBy = all.filter((w) => w.deps?.includes(v.id) || w.inflows?.includes(v.id) || w.outflows?.includes(v.id)).map((w) => w.id);
  const lines = [variableLine(v), `component: ${v.component}`];
  if (v.title) lines.push(`title: ${v.title}`);
  if (v.description) lines.push(`description: ${v.description}`);
  if (v.kind === "flow") {
    const from = all.filter((s) => s.outflows?.includes(v.id)).map((s) => s.id);
    const to = all.filter((s) => s.inflows?.includes(v.id)).map((s) => s.id);
    lines.push(`from: ${from.join(", ") || "cloud (outside the model)"}; to: ${to.join(", ") || "cloud (outside the model)"}`);
  }
  for (const p of v.parts ?? []) lines.push(`part [${p.selector}] = ${p.equation}`);
  lines.push(`uses: ${(v.deps ?? []).join(", ") || "nothing"}`);
  lines.push(`used by: ${usedBy.join(", ") || "nothing"}`);
  if (v.extra && Object.keys(v.extra).length) lines.push(`extra: ${JSON.stringify(v.extra)}`);
  return lines.join("\n");
}

/** What an edit changed, from the engine's patch. */
export function patchSummary(patch: Patch, version: number): string {
  const lines = [`Applied (model version ${version}).`];
  for (const [id, v] of Object.entries(patch.variables ?? {})) {
    lines.push(v ? "  " + variableLine(v) : `  deleted ${id}`);
  }
  const other = Object.keys(patch).filter((k) => !["variables", "layout", "dirty"].includes(k));
  if (other.length) lines.push(`  also changed: ${other.join(", ")}`);
  return lines.join("\n");
}

export function diagnosticsText(diags: Record<string, Diagnostic[]>, global: Diagnostic[]): string {
  const lines: string[] = [];
  for (const d of global) lines.push(`model: ${d.severity} (${d.source}): ${d.message}`);
  for (const [id, ds] of Object.entries(diags)) for (const d of ds) lines.push(`${id}: ${d.severity} (${d.source}): ${d.message}`);
  return lines.join("\n");
}

/** Indices for at most `max` evenly spread points, always including the first and last. */
export function downsampleIndices(n: number, max = 200): number[] {
  if (n <= max) return Array.from({ length: n }, (_, i) => i);
  if (max < 2) return [n - 1];
  const out: number[] = [];
  for (let k = 0; k < max; k++) out.push(Math.round((k * (n - 1)) / (max - 1)));
  return [...new Set(out)];
}

export interface Stats { initial: number | null; final: number | null; min: number | null; max: number | null; t_min: number | null; t_max: number | null }

export function stats(time: number[], ys: (number | null)[]): Stats {
  let min: number | null = null, max: number | null = null, tmin: number | null = null, tmax: number | null = null;
  ys.forEach((y, i) => {
    if (y == null || Number.isNaN(y)) return;
    if (min === null || y < min) { min = y; tmin = time[i]; }
    if (max === null || y > max) { max = y; tmax = time[i]; }
  });
  const clean = (y: number | null | undefined) => (y == null || Number.isNaN(y) ? null : y);
  return { initial: clean(ys[0]), final: clean(ys.at(-1)), min, max, t_min: tmin, t_max: tmax };
}

/** Short table of stats per series: "prey: initial 10, final 23.4, min 4.1 (t=12), max 40 (t=30)". */
export function statsLines(s: Series, units: Record<string, string> = {}): string[] {
  const lines: string[] = [];
  for (const [id, els] of Object.entries(s.series)) {
    for (const [el, ys] of Object.entries(els)) {
      const st = stats(s.time, ys);
      lines.push(`${el ? `${id}[${el}]` : id}${units[id] ? ` (${units[id]})` : ""}: initial ${fmtNum(st.initial)}, final ${fmtNum(st.final)}, ` +
        `min ${fmtNum(st.min)} (t=${fmtNum(st.t_min)}), max ${fmtNum(st.max)} (t=${fmtNum(st.t_max)})`);
    }
  }
  return lines;
}
