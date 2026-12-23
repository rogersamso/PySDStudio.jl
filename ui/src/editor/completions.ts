// Completion sources for the equation editor: variables in scope, functions, dimensions and
// their elements inside At(…), units inside u"…", and Unicode (\Delta, \_0, t0 → t₀, dt → Δt).
import type { Completion, CompletionContext, CompletionResult } from "@codemirror/autocomplete";
import { snippet } from "@codemirror/autocomplete";
import { useProject } from "../store/project";
import { useFunctions } from "./functions";
import { completeUnit, unitTokenAt } from "./units";
import { completeLatex, DSL_ALIASES, latexTokenAt } from "./unicode";
import type { Variable } from "../doc/types";

export interface EditorScope { component?: string; varId?: string }

const KIND_LABEL: Record<string, string> = {
  stock: "stock", flow: "flow", auxiliary: "aux", initial: "initial", parameter: "param", lookup: "lookup", data: "data",
};

/** How variable v is written from an equation in component `from`: its name in the same component, else its id. */
export function refName(v: Variable, from?: string): string {
  return from && v.component === from ? v.name : v.id;
}

function latexSource(ctx: CompletionContext): CompletionResult | null {
  const line = ctx.state.doc.lineAt(ctx.pos);
  const tok = latexTokenAt(line.text, ctx.pos - line.from);
  if (!tok) return null;
  const opts = completeLatex(tok.word);
  if (!opts.length) return null;
  return {
    from: line.from + tok.from,
    options: opts.map((o) => ({ label: o.name, detail: o.char, apply: o.char, type: "text", boost: 10 })),
    validFor: /^\\[\^_]?[A-Za-z0-9]*$/,
  };
}

function unitSource(ctx: CompletionContext): CompletionResult | null {
  const before = ctx.state.sliceDoc(Math.max(0, ctx.pos - 200), ctx.pos);
  const m = /u"([^"]*)$/.exec(before);
  if (!m) return null;
  const tok = unitTokenAt(m[1]);
  const custom = (useProject.getState().project?.doc.units ?? []).map((u) => ({ symbol: u.symbol, label: u.name || "custom unit" }));
  return {
    from: ctx.pos - (m[1].length - tok.from),
    options: completeUnit(tok.word, custom).map((u) => ({ label: u.symbol, detail: u.label, type: "constant" })),
    validFor: /^[^\s*/^()"]*$/,
  };
}

function elementSource(ctx: CompletionContext, scope: EditorScope): CompletionResult | null {
  const before = ctx.state.sliceDoc(Math.max(0, ctx.pos - 200), ctx.pos);
  const m = /(?:(\w+)\s*=\s*)?(?:Not\(\s*)?At\(\s*(?:\[[^\]]*?)?:([\wÀ-￿]*)$/.exec(before);
  if (!m) return null;
  const p = useProject.getState();
  const dims = p.project?.doc.dimensions ?? [];
  const self = scope.varId ? p.vars.get(scope.varId) : undefined;
  const wanted = m[1] ? [m[1]] : (self?.dims ?? dims.map((d) => d.name));
  const opts: Completion[] = [];
  for (const d of dims) if (wanted.includes(d.name)) for (const e of d.elements) opts.push({ label: ":" + e, detail: d.name, type: "enum" });
  if (!opts.length) return null;
  return { from: ctx.pos - m[2].length - 1, options: opts, validFor: /^:?[\wÀ-￿]*$/ };
}

function wordSource(ctx: CompletionContext, scope: EditorScope): CompletionResult | null {
  const word = ctx.matchBefore(/[A-Za-z_À-￿][\w.À-￿!]*/);
  if (!word && !ctx.explicit) return null;
  // not after a digit-only token or inside a string
  const before = ctx.state.sliceDoc(0, word?.from ?? ctx.pos);
  if ((before.match(/"/g)?.length ?? 0) % 2 === 1) return null;
  const p = useProject.getState();
  const opts: Completion[] = [];
  for (const v of p.vars.values()) {
    if (v.id === scope.varId) continue;
    opts.push({
      label: refName(v, scope.component), type: v.kind === "stock" ? "class" : v.kind === "parameter" ? "constant" : "variable",
      detail: [KIND_LABEL[v.kind], v.unit && `[${v.unit}]`, v.dims.length ? `[${v.dims.join(", ")}]` : ""].filter(Boolean).join(" "),
      info: v.title || v.description || undefined, boost: v.component === scope.component ? 2 : 0,
    });
  }
  for (const f of useFunctions.getState().list) {
    opts.push({
      label: f.name, type: "function", detail: f.signature,
      info: [f.doc !== f.signature ? f.doc : "", f.vensim ? `Vensim: ${f.vensim}` : ""].filter(Boolean).join("\n") || undefined,
      apply: snippet(`${f.name}(\${})`), boost: -1,
    });
  }
  for (const d of p.project?.doc.dimensions ?? []) {
    opts.push({ label: d.name, type: "namespace", detail: `dimension (${d.elements.length})`, info: d.elements.join(", ") });
  }
  for (const k of [["t", "time"], ["t₀", "initial time"], ["Δt", "time step"], ["∂t", "time derivative"], ["At", "selector"], ["Not", "selector"]]) {
    opts.push({ label: k[0], type: "keyword", detail: k[1], boost: -2 });
  }
  for (const a of DSL_ALIASES) opts.push({ label: a.word, apply: a.apply, detail: `→ ${a.apply} ${a.detail}`, type: "keyword", boost: -3 });
  return { from: word?.from ?? ctx.pos, options: opts, validFor: /^[\w.À-￿!]*$/ };
}

/** All sources, most specific first. */
export function equationCompletions(getScope: () => EditorScope) {
  return (ctx: CompletionContext): CompletionResult | null => {
    const scope = getScope();
    return latexSource(ctx) ?? unitSource(ctx) ?? elementSource(ctx, scope) ?? wordSource(ctx, scope);
  };
}
