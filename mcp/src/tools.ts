// The MCP tools (docs/src/dev/design.md §7). Every edit goes through POST /api/ops, so it shows up
// live on the user's canvas and can be undone there or with the `undo` tool.
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { Engine, EngineError } from "./engine.js";
import {
  checkName, diagnosticsText, downsampleIndices, fmtNum, isMtk, isReadOnly, isTranslated, modelSummary, nameAdvice, patchSummary, stats, statsLines,
  variableDetail,
} from "./format.js";
import type { Component, Fragment, FunctionInfo, Op, OpsAnswer, PasteResult, Project, RunInfo, RunRecord, Series, Variable } from "./types.js";

export const VERSION = "0.1.1-dev";

export const INSTRUCTIONS = `PySDStudio is a stock-and-flow (system dynamics) model editor open in the user's browser.
Every edit you make through these tools appears live on their canvas and is undoable (tool \`undo\`, or Ctrl+Z there).

System dynamics in brief:
- stock: an accumulation (population, money, CO2 in the air). d/dt(stock) = inflows − outflows. Needs an initial value.
- flow: a rate that fills or drains stocks (births, spending). Unit = stock unit / time unit (e.g. "people/yr").
  A flow goes from a stock or a cloud (outside the model, null) to a stock or a cloud.
- auxiliary: computed every step from other variables (e.g. birth_rate * population).
- parameter: a constant (number or array). Give it limits [min, max, step] and the user gets a slider.
- lookup: a table function, value \`piecewise_linear(0 => 1.0, 50 => 0.8, 100 => 0.5)\`, used as \`my_lookup(x)\`.
- initial: computed once at the start time. data: a time series.

Equations are Julia expressions: + - * / ^, \`ifelse(cond, a, b)\`, \`min(a, b)\`, \`max\`, \`exp\`, \`log\`,
\`smooth(x, τ)\` (first-order smoothing), \`delay(x, τ)\`, \`x(t₀)\` (value of x at the start), \`t\` (current time),
\`sum_over(x, dim)\` for arrays. Call list_functions for the full list.
Units are Unitful strings: "kg", "kg/yr", "people", "1/yr", "°C", "" (dimensionless). Keep units consistent.
Unitful and PySD.jl know the physical units plus people, dollar and month. Any other unit ("animal", "widget",
"task") must be declared first with add_unit, or the model doesn't build.
A model translated by Python PySD (a .py file, open_model) is read-only: explore and run it, but the edit tools
refuse; convert_model makes an editable one: from the .mdl/XMILE it came from when it is next to the .py, else
from its Python code (variables it can't convert hold python"…" with an error: write them in Julia).
Its equations are Python code, as PySD wrote them.
A model translated by PySD's ModelingToolkit backend (a .jl file that builds a System, open_model) is edited in
its own code: equations, values, initial values, units, descriptions, limits, new and deleted stocks, flows,
auxiliaries and parameters, renames, flows and the time settings are written into the .jl files on save_model.
Write its expressions as its code reads (Julia, ModelingToolkit and PySD.jl functions; in an array's equation
its indices, current[_i0]). Not there: dimensions, lookups, data, units, components, Excel inputs, copy and
paste. Run it with ModelingToolkit (the first run of a session loads the model, minutes for a large one);
convert_model makes a PySD.jl project of it only from the .mdl/XMILE it came from, next to the .jl.
Names are Julia identifiers in snake_case (\`prey_births\`). A variable's id is its name, or "component.name" when
it lives in a named (namespaced) component; refer to other variables by id in equations.

Typical workflow: get_model → set_time if needed → add_stock / add_variable (parameters) / add_flow (with from/to)
→ check_model → run_model (returns initial/final/min/max of the stocks) → get_results for series → save_model.
You may add variables in any order; names not defined yet are reported as warnings so you can add them next.
New variables are placed on the canvas automatically; you never need coordinates.
To reuse part of a model: duplicate_variables, or copy_variables then paste_fragment (also into another model).`;

type Result = CallToolResult;
const text = (s: string): Result => ({ content: [{ type: "text", text: s }] });
const fail = (s: string): Result => ({ content: [{ type: "text", text: s }], isError: true });

function errorText(e: unknown): string {
  if (e instanceof EngineError) {
    const details = e.details === undefined ? "" : `\nDetails: ${typeof e.details === "string" ? e.details : JSON.stringify(e.details, null, 1)}`;
    return e.status === 0 ? e.message : `The engine rejected this (HTTP ${e.status}): ${e.message}${details}`;
  }
  return `Error: ${(e as Error).message ?? String(e)}`;
}

const numOrExpr = z.union([z.number(), z.string()]);
const limitsSchema = z.array(z.number().nullable()).min(2).max(3)
  .describe("[min, max] or [min, max, step]; null = unbounded. Parameters with limits get a slider in the UI.");
const unitSchema = z.string().describe('Unitful unit string, e.g. "people", "kg/yr", "1/yr", "" for dimensionless. Other units: add_unit first.');
const componentSchema = z.string().optional()
  .describe("Component id to put it in (see get_model). Default: the first component.");
const dimsSchema = z.array(z.string()).optional().describe("Dimension names for an arrayed variable (define them with set_dimension).");

/** Why an edit tool refuses on a read-only (Python PySD) model, or on a ModelingToolkit model one its code
 *  can't take, and what to do. */
export function readOnlyText(p: Project): string {
  if (p.backend === "mtk") {
    const jl = p.mtk?.file.split(/[\\/]/).pop() ?? `${p.name}.jl`;
    return `The open model "${p.name}" (${jl}) is a ModelingToolkit model, edited in its own code: this tool changes what its code ` +
      "doesn't take here (dimensions, units, components, inputs, copy and paste). Edit the .jl for those, or " +
      (p.mtk?.source
        ? "use convert_model to translate the model it came from into a PySD.jl project."
        : `convert it to PySD.jl: put the .mdl or XMILE file it was translated from next to ${jl}, with the same name, ` +
          "then use convert_model (or translate that model with backend = \"dsl\").");
  }
  const file = p.python?.file.split("/").pop() ?? `${p.name}.py`;
  return `The open model "${p.name}" (${file}) is a Python PySD model, open read-only: it can be explored and run, not edited. ` +
    (p.python?.source
      ? "Use convert_model to translate the model it came from into a PySD.jl project you can edit."
      : "Use convert_model to convert its Python code into a PySD.jl project you can edit (what can't be converted is " +
        "left as python\"…\" for you to write in Julia).");
}

/** What convert_model did: which way, and what is left to write in Julia. */
export function conversionText(p: Project): string {
  const c = p.conversion;
  if (!c) return "Converted.";
  const file = c.file.split(/[\\/]/).pop();
  if (c.from === "source") return `Converted by translating ${file} again.`;
  const n = c.attention.length;
  const head = `Converted from the Python code of ${file}: ${c.variables - n} of ${c.variables} variables converted.`;
  const notes = (c.notes ?? []).map((x) => `\nNote: ${x}`).join("");
  if (!n) return head + " Nothing left to do; run it and compare with the Python run." + notes;
  return head + ` ${n} need${n === 1 ? "s" : ""} attention (python"…" placeholders, errors until written in Julia): ` +
    c.attention.join(", ") + ". get_variable shows the Python code; set_equation writes the Julia." + notes;
}

export interface ServerOptions { pollMs?: number }

export function createServer(engine: Engine, opts: ServerOptions = {}): McpServer {
  const server = new McpServer({ name: "pysdstudio", version: VERSION }, { instructions: INSTRUCTIONS });
  const pollMs = opts.pollMs ?? 150;

  const project = () => engine.get<Project>("/api/project");

  // tools that change the model: refused on a read-only (Python PySD) model, with the way out; on a
  // ModelingToolkit model those its code can't take (the engine refuses the rest of what it can't)
  const EDIT_TOOLS = new Set(["add_stock", "add_flow", "add_variable", "update_variable", "rename_variable", "delete_variable",
    "connect_flow", "add_component", "set_dimension", "set_time", "add_unit", "set_input", "copy_variables",
    "paste_fragment", "duplicate_variables"]);
  const NOT_MTK = new Set(["add_component", "set_dimension", "add_unit", "set_input", "copy_variables", "paste_fragment",
    "duplicate_variables"]);

  function tool<S extends z.ZodRawShape>(name: string, description: string, shape: S,
    run: (args: z.infer<z.ZodObject<S>>) => Promise<Result>, annotations: { readOnlyHint?: boolean; destructiveHint?: boolean } = {}) {
    server.registerTool(name, { description, inputSchema: shape, annotations }, (async (args: z.infer<z.ZodObject<S>>) => {
      try {
        if (EDIT_TOOLS.has(name)) {
          const p = await project();
          if (isReadOnly(p) || (isMtk(p) && NOT_MTK.has(name))) return fail(readOnlyText(p));
        }
        return await run(args);
      } catch (e) { return fail(errorText(e)); }
    }) as never);
  }

  /** Component to add to, and the variable id a name gets there. */
  function place(p: Project, component: string | undefined, name: string): { comp: Component | null; id: string; pre: Op[] } {
    const comps = p.doc.components;
    if (component) {
      const comp = comps.find((c) => c.id === component);
      if (!comp) throw new EngineError(`No component "${component}". Components: ${comps.map((c) => c.id).join(", ") || "none"} (add_component makes one).`, 400);
      return { comp, id: comp.name ? `${comp.name}.${name}` : name, pre: [] };
    }
    if (comps.length) return { comp: comps[0], id: comps[0].name ? `${comps[0].name}.${name}` : name, pre: [] };
    const comp: Component = { id: `${p.name}_view`, name: null, title: p.name, metadata: {} };
    return { comp, id: name, pre: [{ op: "addComponent", component: comp }] };
  }

  function needName(p: Project, name: string, id: string) {
    const bad = checkName(name);
    if (bad) throw new EngineError(bad, 400);
    if (p.doc.variables.some((v) => v.id === id)) throw new EngineError(`A variable "${id}" already exists. Use update_variable to change it, or pick another name.`, 400);
  }

  function needVar(p: Project, id: string, kinds?: string[]): Variable {
    const v = p.doc.variables.find((x) => x.id === id);
    if (!v) {
      const close = p.doc.variables.filter((x) => x.id.includes(id) || id.includes(x.name)).map((x) => x.id).slice(0, 5);
      throw new EngineError(`No variable "${id}".${close.length ? ` Did you mean: ${close.join(", ")}?` : ""} (get_model lists them)`, 404);
    }
    if (kinds && !kinds.includes(v.kind)) throw new EngineError(`"${id}" is a ${v.kind}, expected ${kinds.join(" or ")}.`, 400);
    return v;
  }

  /** Names the expressions use that the model doesn't define (warnings, the engine decides). */
  async function exprWarnings(exprs: (string | undefined)[], component?: string): Promise<string[]> {
    const out: string[] = [];
    for (const e of exprs) {
      if (!e) continue;
      try {
        const r = await engine.post<{ deps: string[]; unknown: string[]; error?: string }>("/api/expr/deps", { expr: e, component });
        if (r.error) out.push(`warning: \`${e}\`: ${r.error}`);
        if (r.unknown?.length) out.push(`warning: \`${e}\` uses names not defined yet: ${r.unknown.join(", ")} (add them, or fix the spelling)`);
      } catch { /* the check is a courtesy */ }
    }
    return out;
  }

  async function edit(ops: Op[], notes: (string | null)[] = []): Promise<Result> {
    const r = await engine.post<OpsAnswer>("/api/ops", { ops });
    return text([patchSummary(r.patch, r.version), ...notes.filter(Boolean)].join("\n"));
  }

  // ---------------------------------------------------------------- read

  tool("get_model",
    "Summary of the open model: time settings, dimensions, components, and every variable with kind, unit, dimensions " +
    "and equation (stocks show d/dt = inflows − outflows and their initial value), plus recorded diagnostics. " +
    "Large models are truncated: pass `component` to see one component.",
    {
      component: z.string().optional().describe("Only this component's variables (component id)."),
      max_variables: z.number().int().positive().optional().describe("Most variables to list (default 150)."),
    },
    async ({ component, max_variables }) => text(modelSummary(await project(), { component, maxVariables: max_variables })),
    { readOnlyHint: true });

  tool("get_variable", "Everything about one variable: equation, unit, limits, what it uses and what uses it, flow ends.",
    { id: z.string().describe('Variable id ("name" or "component.name").') },
    async ({ id }) => { const p = await project(); return text(variableDetail(needVar(p, id), p.doc.variables)); },
    { readOnlyHint: true });

  tool("list_dimensions", "Dimensions (array subscripts) of the model with their elements.", {},
    async () => {
      const p = await project();
      return text(p.doc.dimensions.length
        ? p.doc.dimensions.map((d) => `${d.name} = [${d.elements.join(", ")}]${d.subrangeOf ? ` (subrange of ${d.subrangeOf})` : ""}${d.description ? ` — ${d.description}` : ""}`).join("\n")
        : "No dimensions. set_dimension adds one.");
    }, { readOnlyHint: true });

  tool("list_functions", "Functions usable in equations (with signature and the name other system dynamics tools use). Optionally filter.",
    {
      search: z.string().optional().describe("Substring of the name, the other-tools name, or the doc."),
      category: z.string().optional().describe('Category, e.g. "memory", "logic", "math", "lookup", "arrays".'),
    },
    async ({ search, category }) => {
      let fs = await engine.get<FunctionInfo[]>("/api/functions");
      if (category) fs = fs.filter((f) => f.category === category);
      if (search) {
        const s = search.toLowerCase();
        fs = fs.filter((f) => [f.name, f.aka ?? "", f.doc].some((x) => x.toLowerCase().includes(s)));
      }
      if (!fs.length) return text("No matching functions.");
      return text(fs.map((f) => `${f.signature}  [${f.category}]${f.aka ? ` (aka ${f.aka})` : ""}${f.doc && f.doc !== f.signature ? ` — ${f.doc}` : ""}`).join("\n"));
    }, { readOnlyHint: true });

  tool("get_code", "The PySD.jl DSL code (Julia files) that saving would write: the model as code.",
    { file: z.string().optional().describe("Only this file (relative path), e.g. \"mymodel.jl\".") },
    async ({ file }) => {
      const { files } = await engine.get<{ files: Record<string, string> }>("/api/project/code");
      const names = Object.keys(files);
      if (file) {
        if (!(file in files)) return fail(`No file "${file}". Files: ${names.join(", ")}`);
        return text(`# ${file}\n${files[file]}`);
      }
      return text(names.map((n) => `# ===== ${n}\n${files[n]}`).join("\n\n"));
    }, { readOnlyHint: true });

  tool("check_model", "Build the model and check it (names, equations, optionally units). Lists every problem per variable.",
    { units: z.boolean().optional().describe("Also check unit consistency (default true).") },
    async ({ units }) => {
      const r = await engine.post<{ ok: boolean; diagnostics: Record<string, { severity: "error" | "warning" | "info"; message: string; source: string }[]>; global: { severity: "error" | "warning" | "info"; message: string; source: string }[] }>(
        "/api/check", { units: units ?? true });
      const body = diagnosticsText(r.diagnostics, r.global);
      return text(r.ok && !body ? "OK: the model builds, no problems found." : `${r.ok ? "Builds, with notes" : "Problems found"}:\n${body}`);
    }, { readOnlyHint: true });

  tool("list_runs", "Runs of this session (newest last): id, name, status, seconds, parameter overrides, error.", {},
    async () => {
      const runs = await engine.get<RunRecord[]>("/api/runs");
      if (!runs.length) return text("No runs yet. run_model starts one.");
      return text(runs.map((r) => `${r.id} "${r.name}" ${r.status}${r.seconds != null ? ` ${r.seconds.toFixed(2)}s` : ""}` +
        `${Object.keys(r.params ?? {}).length ? ` params ${JSON.stringify(r.params)}` : ""}${r.error ? ` error: ${r.error}` : ""}`).join("\n"));
    }, { readOnlyHint: true });

  async function latestDone(): Promise<RunRecord> {
    const runs = await engine.get<RunRecord[]>("/api/runs");
    const r = [...runs].reverse().find((x) => x.status === "done");
    if (!r) throw new EngineError("No finished run. Call run_model first.", 404);
    return r;
  }

  async function results(runId: string, ids: string[] | undefined, elements: string[] | undefined, maxPoints: number) {
    const p = await project();
    const info = await engine.get<RunInfo>(`/api/runs/${runId}`);
    if (info.status !== "done") throw new EngineError(`Run ${runId} is ${info.status}${info.error ? `: ${info.error}` : ""}.`, 409);
    const want = ids?.length ? ids : p.doc.variables.filter((v) => v.kind === "stock").map((v) => v.id);
    const s = await engine.post<Series>(`/api/runs/${runId}/series`, { ids: want });
    const missing = want.filter((id) => !(id in s.series));
    if (elements?.length) {
      for (const id of Object.keys(s.series)) {
        const els = s.series[id];
        if (Object.keys(els).length === 1 && "" in els) continue;
        s.series[id] = Object.fromEntries(Object.entries(els).filter(([el]) =>
          elements.includes(el) || el.split(",").some((part) => elements.includes(part.trim()))));
      }
    }
    const idx = downsampleIndices(s.time.length, maxPoints);
    const round = (y: number | null) => (y == null || Number.isNaN(y) ? null : Number(y.toPrecision(6)));
    const ds: Series = {
      time: idx.map((i) => round(s.time[i]) as number),
      series: Object.fromEntries(Object.entries(s.series).map(([id, els]) =>
        [id, Object.fromEntries(Object.entries(els).map(([el, ys]) => [el, idx.map((i) => round(ys[i]))]))])),
    };
    const units = Object.fromEntries(p.doc.variables.map((v) => [v.id, v.unit]));
    return { info, full: s, ds, missing, units, timeUnit: p.doc.time.unit };
  }

  tool("get_results",
    "Time series of a finished run, downsampled to at most `max_points` points (default 200), with summary statistics " +
    "(initial, final, min, max and when). Default run: the latest finished one. Default variables: all stocks.",
    {
      run_id: z.string().optional().describe("Run id from list_runs/run_model. Default: latest finished run."),
      ids: z.array(z.string()).optional().describe("Variable ids. Default: all stocks."),
      elements: z.array(z.string()).optional().describe('For arrayed variables: element names to keep, e.g. ["north"].'),
      max_points: z.number().int().min(2).max(2000).optional().describe("Most time points to return (default 200)."),
    },
    async ({ run_id, ids, elements, max_points }) => {
      const runId = run_id ?? (await latestDone()).id;
      const r = await results(runId, ids, elements, max_points ?? 200);
      const lines = [`Run ${runId} "${r.info.name}": ${r.full.time.length} time points (${r.timeUnit}), returning ${r.ds.time.length}.`,
        "Summary:", ...statsLines(r.full, r.units).map((l) => "  " + l)];
      if (r.missing.length) lines.push(`Not in this run: ${r.missing.join(", ")} (check the ids; the run may predate them).`);
      lines.push("Series (JSON; series[id][element], element \"\" for scalars):", JSON.stringify(r.ds));
      return text(lines.join("\n"));
    }, { readOnlyHint: true });

  // ---------------------------------------------------------------- edit

  tool("add_stock",
    "Add a stock (an accumulation, drawn as a box). Its rate is the sum of its inflows minus its outflows: create flows " +
    "with add_flow (from/to this stock) or pass existing flow ids here. Needs an initial value.",
    {
      name: z.string().describe("snake_case Julia identifier, e.g. \"prey\"."),
      initial: numOrExpr.describe("Initial value: a number or an expression of parameters/initials, e.g. 100 or \"initial_prey\"."),
      unit: unitSchema.optional(),
      description: z.string().optional(),
      title: z.string().optional().describe("Readable label, e.g. \"Prey population\"."),
      inflows: z.array(z.string()).optional().describe("Existing flow ids that fill it."),
      outflows: z.array(z.string()).optional().describe("Existing flow ids that drain it."),
      nonnegative: z.boolean().optional().describe("Clamp at zero (the stock never goes negative)."),
      limits: limitsSchema.optional(),
      dims: dimsSchema,
      component: componentSchema,
    },
    async (a) => {
      const p = await project();
      const { comp, id, pre } = place(p, a.component, a.name);
      needName(p, a.name, id);
      for (const f of [...(a.inflows ?? []), ...(a.outflows ?? [])]) needVar(p, f);
      const v: Variable = {
        id, name: a.name, component: comp!.id, kind: "stock", dims: a.dims ?? [], unit: a.unit ?? "",
        initialValue: String(a.initial), inflows: a.inflows ?? [], outflows: a.outflows ?? [],
        ...(a.title && { title: a.title }), ...(a.description && { description: a.description }),
        ...(a.nonnegative !== undefined && { nonnegative: a.nonnegative }), ...(a.limits && { limits: a.limits as Variable["limits"] }),
      };
      const warns = await exprWarnings([typeof a.initial === "string" ? a.initial : undefined], comp?.id);
      return edit([...pre, { op: "addVariable", variable: v }], [nameAdvice(a.name), ...warns]);
    });

  tool("add_flow",
    "Add a flow (a rate, drawn as a pipe with a valve) that moves stuff from one stock to another. `from`/`to` are " +
    "stock ids, or null for a cloud (outside the model): births come from a cloud into population, deaths go from " +
    "population to a cloud. The equation gives the rate, e.g. \"birth_rate * prey\". " +
    "The unit defaults to <stock unit>/<time unit>.",
    {
      name: z.string().describe("snake_case Julia identifier, e.g. \"prey_births\"."),
      equation: numOrExpr.describe("Rate expression (Julia), e.g. \"prey_birth_rate * prey\"."),
      from: z.string().nullable().optional().describe("Stock it drains, or null/omitted for a cloud."),
      to: z.string().nullable().optional().describe("Stock it fills, or null/omitted for a cloud."),
      unit: unitSchema.optional(),
      description: z.string().optional(),
      title: z.string().optional(),
      nonnegative: z.boolean().optional().describe("Never negative (a uniflow)."),
      dims: dimsSchema,
      component: componentSchema,
    },
    async (a) => {
      const p = await project();
      const { comp, id, pre } = place(p, a.component, a.name);
      needName(p, a.name, id);
      const from = a.from ? needVar(p, a.from, ["stock"]) : null;
      const to = a.to ? needVar(p, a.to, ["stock"]) : null;
      if (!from && !to) {
        return fail("A flow needs at least one stock: give `from` (the stock it drains) and/or `to` (the stock it fills). " +
          "For a computed value that is not a flow, use add_variable with kind \"auxiliary\".");
      }
      const stockUnit = (from ?? to)!.unit;
      const unit = a.unit ?? (stockUnit ? `${stockUnit}/${p.doc.time.unit}` : "");
      const v: Variable = {
        id, name: a.name, component: comp!.id, kind: "flow", dims: a.dims ?? [], unit, equation: String(a.equation),
        ...(a.title && { title: a.title }), ...(a.description && { description: a.description }),
        ...(a.nonnegative !== undefined && { nonnegative: a.nonnegative }),
      };
      const ops: Op[] = [...pre, { op: "addVariable", variable: v }];
      if (from) ops.push({ op: "connectFlow", stock: from.id, flow: id, direction: "out" });
      if (to) ops.push({ op: "connectFlow", stock: to.id, flow: id, direction: "in" });
      const warns = await exprWarnings([String(a.equation)], comp?.id);
      const unitNote = a.unit === undefined && unit ? `unit set to "${unit}" (from the stock); update_variable changes it.` : null;
      return edit(ops, [nameAdvice(a.name), unitNote, ...warns]);
    });

  tool("add_variable",
    "Add a non-stock variable. kind: \"auxiliary\" (computed each step, e.g. \"prey * predator\"), \"parameter\" " +
    "(a constant, e.g. 0.1; give limits for a slider), \"lookup\" (table: pass `points` [[x, y], …] or a value like " +
    "\"piecewise_linear(0 => 1, 10 => 0.5)\"; call it as name(x)), \"initial\" (computed once at the start), " +
    "\"data\" (a time series). For flows use add_flow, for stocks add_stock.",
    {
      name: z.string().describe("snake_case Julia identifier."),
      kind: z.enum(["auxiliary", "parameter", "lookup", "initial", "data"]),
      equation: numOrExpr.optional().describe("Expression or value (Julia): \"a * b\", 0.25, \"[1, 2, 3]\" for an array parameter."),
      value: numOrExpr.optional().describe("Same as `equation` (the document's name for a parameter's value)."),
      points: z.array(z.tuple([z.number(), z.number()])).optional().describe("Lookup points [[x, y], …], x increasing."),
      unit: unitSchema.optional(),
      limits: limitsSchema.optional(),
      description: z.string().optional(),
      title: z.string().optional(),
      dims: dimsSchema,
      component: componentSchema,
    },
    async (a) => {
      const p = await project();
      const { comp, id, pre } = place(p, a.component, a.name);
      needName(p, a.name, id);
      const given = a.equation ?? a.value;
      let expr = given === undefined ? undefined : String(given);
      if (a.kind === "lookup" && a.points?.length) expr = `piecewise_linear(${a.points.map(([x, y]) => `${x} => ${y}`).join(", ")})`;
      if (expr === undefined) return fail(`Give an \`equation\`${a.kind === "lookup" ? " or `points`" : ""} for ${a.name}.`);
      const isValue = a.kind === "parameter" || a.kind === "lookup" || a.kind === "data";
      const v: Variable = {
        id, name: a.name, component: comp!.id, kind: a.kind, dims: a.dims ?? [], unit: a.unit ?? "",
        ...(isValue ? { value: expr } : { equation: expr }),
        ...(a.title && { title: a.title }), ...(a.description && { description: a.description }),
        ...(a.limits && { limits: a.limits as Variable["limits"] }),
      };
      const warns = await exprWarnings([expr], comp?.id);
      return edit([...pre, { op: "addVariable", variable: v }], [nameAdvice(a.name), ...warns]);
    });

  tool("update_variable",
    "Change fields of a variable (only those given). `equation` sets the expression (for parameters/lookups/data: " +
    "their value), `initial` a stock's initial value. To rename use rename_variable; to move a flow use connect_flow.",
    {
      id: z.string(),
      equation: numOrExpr.optional(),
      initial: numOrExpr.optional().describe("Stock initial value."),
      unit: unitSchema.optional(),
      limits: limitsSchema.nullable().optional().describe("[min, max(, step)]; null removes the limits."),
      description: z.string().optional(),
      title: z.string().optional(),
      nonnegative: z.boolean().optional(),
      dims: z.array(z.string()).optional(),
      kind: z.enum(["auxiliary", "parameter", "lookup", "initial", "data", "flow"]).optional()
        .describe("Change the kind (e.g. auxiliary → parameter)."),
    },
    async (a) => {
      const p = await project();
      const v = needVar(p, a.id);
      const kind = a.kind ?? v.kind;
      const set: Record<string, unknown> = {};
      if (a.kind && a.kind !== v.kind) {
        if (v.kind === "stock") return fail("A stock can't change kind; delete it and add a variable instead.");
        set.kind = a.kind;
      }
      const isValue = kind === "parameter" || kind === "lookup" || kind === "data";
      if (a.equation !== undefined) {
        if (kind === "stock") return fail("A stock's rate comes from its flows (add_flow / connect_flow); set `initial` for its initial value.");
        set[isValue ? "value" : "equation"] = String(a.equation);
      } else if (set.kind) {
        // moving between value-kinds and equation-kinds: carry the expression over
        const cur = v.value ?? v.equation;
        if (cur !== undefined) set[isValue ? "value" : "equation"] = cur;
      }
      if (a.initial !== undefined) {
        if (kind !== "stock") return fail(`${a.id} is not a stock; \`initial\` is for stocks. Use \`equation\`.`);
        set.initialValue = String(a.initial);
      }
      for (const k of ["unit", "description", "title", "nonnegative", "dims"] as const) if (a[k] !== undefined) set[k] = a[k];
      if (a.limits !== undefined) set.limits = a.limits ?? undefined;
      if (!Object.keys(set).length) return fail("Nothing to change: give at least one field.");
      const warns = await exprWarnings([a.equation === undefined ? undefined : String(a.equation),
        a.initial === undefined ? undefined : String(a.initial)], v.component);
      return edit([{ op: "updateVariable", id: a.id, set }], warns);
    });

  tool("rename_variable", "Rename a variable; every equation that uses it is rewritten by the engine.",
    { id: z.string(), new_name: z.string().describe("New snake_case name (not the full id).") },
    async ({ id, new_name }) => {
      const p = await project();
      needVar(p, id);
      const bad = checkName(new_name);
      if (bad) return fail(bad);
      return edit([{ op: "renameVariable", id, newName: new_name }], [nameAdvice(new_name)]);
    });

  tool("delete_variable", "Delete a variable (also removed from stocks' inflows/outflows). Equations that used it will report the missing name.",
    { id: z.string() },
    async ({ id }) => {
      const p = await project();
      needVar(p, id);
      const users = p.doc.variables.filter((w) => w.deps?.includes(id) && w.id !== id).map((w) => w.id);
      return edit([{ op: "deleteVariable", id }], [users.length ? `note: still used by ${users.join(", ")}; update their equations.` : null]);
    }, { destructiveHint: true });

  tool("connect_flow",
    "Attach a flow to a stock: direction \"in\" (fills the stock), \"out\" (drains it), or \"disconnect\" to detach it.",
    { stock: z.string(), flow: z.string(), direction: z.enum(["in", "out", "disconnect"]) },
    async ({ stock, flow, direction }) => {
      const p = await project();
      needVar(p, stock, ["stock"]);
      const f = needVar(p, flow);
      const ops: Op[] = [];
      if (f.kind === "auxiliary" && direction !== "disconnect") ops.push({ op: "updateVariable", id: flow, set: { kind: "flow" } });
      ops.push(direction === "disconnect" ? { op: "disconnectFlow", stock, flow } : { op: "connectFlow", stock, flow, direction });
      return edit(ops);
    });

  tool("add_component",
    "Add a component (a group of equations, drawn as a region on the map). With `namespace`, its variables get ids " +
    "\"namespace.name\"; without, they share the model's namespace.",
    {
      id: z.string().describe("Julia identifier of the equation set, e.g. \"climate\"."),
      namespace: z.string().nullable().optional().describe("Namespace name for its variables, or null (default)."),
      title: z.string().optional(),
    },
    async ({ id, namespace, title }) => {
      const bad = checkName(id) ?? (namespace ? checkName(namespace) : null);
      if (bad) return fail(bad);
      return edit([{ op: "addComponent", component: { id, name: namespace ?? null, ...(title && { title }), metadata: {} } }]);
    });

  tool("set_dimension", "Add or replace a dimension (array subscript), e.g. region = [north, south].",
    {
      name: z.string(), elements: z.array(z.string()).min(1).describe("Element names (Julia identifiers, no ':')."),
      subrange_of: z.string().optional().describe("Parent dimension if this is a subset of it."),
      description: z.string().optional(),
    },
    async ({ name, elements, subrange_of, description }) => {
      const bad = checkName(name) ?? elements.map((e) => checkName(e)).find(Boolean) ?? null;
      if (bad) return fail(bad);
      return edit([{ op: "setDimension", dimension: { name, elements, ...(subrange_of && { subrangeOf: subrange_of }), ...(description && { description }) } }]);
    });

  tool("set_time", "Change the simulation time settings (only those given). Numbers, or a parameter name.",
    {
      start: numOrExpr.optional(), stop: numOrExpr.optional(),
      dt: numOrExpr.optional().describe("Integration step (smaller = more accurate)."),
      saveat: numOrExpr.optional().describe("Output interval."),
      unit: z.string().optional().describe('Time unit: "yr", "month", "wk", "d", "hr", "minute", "s".'),
    },
    async (a) => {
      const time = Object.fromEntries(Object.entries(a).filter(([, v]) => v !== undefined));
      if (!Object.keys(time).length) return fail("Give at least one of start, stop, dt, saveat, unit.");
      return edit([{ op: "setTime", time }]);
    });

  tool("add_unit",
    "Declare a unit Unitful and PySD.jl don't have (\"animal\", \"widget\", \"task\") so variables can use it. " +
    "Without a definition it is a kind of its own; with one it is defined from other units (\"1000 widget\").",
    {
      symbol: z.string().describe("The unit as written in units, a Julia identifier, e.g. \"animal\"."),
      definition: z.string().optional().describe("Empty or omitted: a unit of its own kind. Else an expression of other units."),
      name: z.string().optional().describe("Julia name of the unit type (default \"Unit\" + symbol)."),
    },
    async ({ symbol, definition, name }) => {
      const bad = checkName(symbol) ?? (name ? checkName(name) : null);
      if (bad) return fail(bad);
      return edit([{ op: "setUnit", unit: { symbol, name: name ?? `Unit${symbol}`, definition: definition ?? "" } }]);
    });

  tool("set_input", "Declare an Excel sheet the model reads (data/lookups): inputs = (; name = excel(file, sheet)).",
    { name: z.string(), file: z.string().describe("Path relative to the project folder."), sheet: z.string() },
    async ({ name, file, sheet }) => {
      const bad = checkName(name);
      if (bad) return fail(bad);
      return edit([{ op: "setInput", input: { name, file, sheet } }]);
    });

  tool("apply_ops",
    "Power use: send a raw batch of document operations (docs/src/dev/design.md §4), applied atomically, e.g. " +
    "[{\"op\":\"updateVariable\",\"id\":\"x\",\"set\":{\"unit\":\"kg\"}}]. Prefer the specific tools.",
    { ops: z.array(z.object({ op: z.string() }).passthrough()).min(1) },
    async ({ ops }) => edit(ops as Op[]), { destructiveHint: true });

  // ---------------------------------------------------------------- copy and paste

  /** The ids for /api/fragment: variables, and "region:<id>" for components copied whole. */
  function fragmentIds(p: Project, ids: string[] = [], components: string[] = []): string[] {
    for (const id of ids) needVar(p, id);
    for (const c of components) {
      if (!p.doc.components.some((x) => x.id === c)) throw new EngineError(`No component "${c}". Components: ${p.doc.components.map((x) => x.id).join(", ")}.`, 400);
    }
    if (!ids.length && !components.length) throw new EngineError("Give ids (variables) or components to copy.", 400);
    return [...ids, ...components.map((c) => `region:${c}`)];
  }

  async function pasted(fragment: Fragment, component?: string): Promise<Result> {
    const r = await engine.post<OpsAnswer>("/api/ops", { ops: [{ op: "paste", fragment, ...(component ? { component } : {}) }] });
    const res = r.results?.[0] as PasteResult | undefined;
    const lines = [patchSummary(r.patch, r.version)];
    if (res) {
      lines.push(`Added: ${res.ids.join(", ") || "nothing"}${res.components.length ? ` (new components: ${res.components.join(", ")})` : ""}.`);
      const ren = Object.entries(res.renamed);
      if (ren.length) lines.push(`Renamed (names were taken): ${ren.map(([a, b]) => `${a} → ${b}`).join(", ")}.`);
      for (const n of res.notes) lines.push(`${n.severity}: ${n.message}`);
    }
    return text(lines.join("\n"));
  }

  const idsSchema = z.array(z.string()).optional().describe("Variable ids to copy.");
  const compsSchema = z.array(z.string()).optional().describe("Component ids to copy whole (they are pasted as new components).");

  tool("copy_variables",
    "Copy variables (and/or whole components) as a model fragment: JSON with their equations, units, dimensions and layout. " +
    "Paste it with paste_fragment, into this model or another one (open_model it first). Flows whose stock isn't copied " +
    "get clouds; stocks keep only the flows copied with them.",
    { ids: idsSchema, components: compsSchema },
    async ({ ids, components }) => {
      const f = await engine.post<Fragment>("/api/fragment", { ids: fragmentIds(await project(), ids, components) });
      return text(`Fragment with ${f.variables.length} variables${f.components.length ? ` and ${f.components.length} components` : ""} ` +
        `(pass it to paste_fragment as is):\n${JSON.stringify(f)}`);
    }, { readOnlyHint: true });

  tool("paste_fragment",
    "Paste a model fragment (from copy_variables, or the app's Copy: the clipboard text) into the open model. Names that are " +
    "taken get the next free one (population → population_2) and references inside the fragment follow; names it uses " +
    "that this model lacks are reported. Dimensions and custom units it needs are added. One undo step.",
    {
      fragment: z.union([z.string(), z.object({ format: z.string() }).passthrough()]).describe("The fragment (JSON text or object)."),
      component: componentSchema,
    },
    async ({ fragment, component }) => {
      let f: Fragment;
      try { f = (typeof fragment === "string" ? JSON.parse(fragment) : fragment) as Fragment; }
      catch { return fail("fragment is not JSON: pass the text copy_variables gave."); }
      return pasted(f, component);
    });

  tool("duplicate_variables",
    "Duplicate variables (and/or whole components) in the open model, next to the originals: copy_variables + paste_fragment.",
    { ids: idsSchema, components: compsSchema, component: componentSchema },
    async ({ ids, components, component }) => {
      const f = await engine.post<Fragment>("/api/fragment", { ids: fragmentIds(await project(), ids, components) });
      return pasted(f, component);
    });

  tool("undo", "Undo the last edit (yours or the user's: there is one undo history).", {},
    async () => { const r = await engine.post<{ version: number }>("/api/undo"); return text(`Undone (version ${r.version}).`); });

  tool("redo", "Redo the last undone edit.", {},
    async () => { const r = await engine.post<{ version: number }>("/api/redo"); return text(`Redone (version ${r.version}).`); });

  // ---------------------------------------------------------------- project

  tool("new_model", "Start a new, empty model in the app (replaces the open one: save it first if it has unsaved changes).",
    { name: z.string().describe("Model name, a snake_case Julia identifier.") , force: z.boolean().optional().describe("Discard unsaved changes of the open model.") },
    async ({ name, force }) => {
      const bad = checkName(name);
      if (bad) return fail(bad);
      const cur = await project();
      if (cur.dirty && !force) return fail(`The open model "${cur.name}" has unsaved changes. save_model first, or call new_model with force: true.`);
      const p = await engine.post<Project>("/api/project/new", { name });
      return text(`New model "${p.name}" open.\n` + modelSummary(p));
    }, { destructiveHint: true });

  tool("open_model", "Open a PySD.jl DSL project (folder or main .jl file) in the app, or a model translated by " +
    "Python PySD, read-only: a .py file (runs with Python PySD) or a ModelingToolkit .jl file (a System; runs with " +
    "ModelingToolkit). Read-only models can be explored and run, not edited (see convert_model).",
    { path: z.string().describe("Absolute path."), force: z.boolean().optional().describe("Discard unsaved changes of the open model.") },
    async ({ path, force }) => {
      const cur = await project();
      if (cur.dirty && !force) return fail(`The open model "${cur.name}" has unsaved changes. save_model first, or pass force: true.`);
      return text(modelSummary(await engine.post<Project>("/api/project/open", { path })));
    }, { destructiveHint: true });

  tool("import_model", "Import an .mdl or XMILE (.xmile/.stmx/.itmx) model: translated to a DSL project and opened.",
    {
      path: z.string().describe("Absolute path of the .mdl/.xmile file."),
      into: z.string().optional().describe("Folder to write the project to (default next to the file)."),
      force: z.boolean().optional(),
    },
    async ({ path, into, force }) => {
      const cur = await project();
      if (cur.dirty && !force) return fail(`The open model "${cur.name}" has unsaved changes. save_model first, or pass force: true.`);
      return text(modelSummary(await engine.post<Project>("/api/project/import", { path, into })));
    }, { destructiveHint: true });

  tool("export_xmile", "Export the open model as an XMILE 1.0 file (the OASIS standard) for other system dynamics tools " +
    "and Python PySD: settings, dimensions, variables with their equations translated, components as groups, the map as a " +
    "view. Written next to the project (<folder>/<name>.xmile) unless `path` is given; `return_text` gives the file's text " +
    "instead of writing it. Lists what XMILE can't say (warnings: placeholders in the file, with a comment).",
    {
      path: z.string().optional().describe("Absolute path of the .xmile file, or a folder for <name>.xmile in it."),
      return_text: z.boolean().optional().describe("Return the XMILE text instead of writing a file."),
    },
    async ({ path, return_text }) => {
      const cur = await project();
      if (isTranslated(cur)) return fail(`"${cur.name}" is a ${cur.backend === "mtk" ? "ModelingToolkit" : "Python PySD"} model: convert_model first, then export it.`);
      if (!return_text && !path && !cur.path) return fail(`"${cur.name}" isn't saved yet: give a \`path\`, save_model first, or pass return_text: true.`);
      const body = return_text ? {} : path ? { path } : { save: true };
      const r = await engine.post<{ name: string; xmile?: string; file?: string; warnings: number;
        notes: { severity: string; message: string; variable?: string }[] }>("/api/project/xmile", body);
      const warn = r.notes.filter((n) => n.severity === "warning");
      const info = r.notes.filter((n) => n.severity !== "warning");
      const lines = [return_text ? `${r.name}:` : `Wrote ${r.file}.`,
        warn.length ? `${warn.length} warning${warn.length === 1 ? "" : "s"} (written as placeholders):` : "Everything was exported."];
      for (const n of warn) lines.push(`  - ${n.variable ? n.variable + ": " : ""}${n.message}`);
      if (info.length) lines.push("Notes:", ...info.map((n) => `  - ${n.variable ? n.variable + ": " : ""}${n.message}`));
      if (return_text && r.xmile != null) lines.push("", r.xmile);
      return text(lines.join("\n"));
    }, { readOnlyHint: false });

  tool("export_mtk", "Export the open model as ModelingToolkit code, written by PySD.jl (write_mtk) in the layout of " +
    "PySD's ModelingToolkit backend: one <name>.jl file that builds the model as a ModelingToolkit System and runs on its " +
    "own (run_model()), with the same results. Written into <folder>/<name>_mtk/ next to the project unless `path` (a " +
    "folder) is given; `return_text` gives the code instead of writing it. The project stays the one edited: export again " +
    "after changing it. Open the written .jl with open_model to edit it as a ModelingToolkit model. Says what PySD.jl " +
    "can't write as ModelingToolkit code yet (random draws, previous, the vector_ and allocate_ functions).",
    {
      path: z.string().optional().describe("Absolute path of the folder to write <name>.jl into."),
      return_text: z.boolean().optional().describe("Return the code instead of writing a file."),
    },
    async ({ path, return_text }) => {
      const cur = await project();
      if (isTranslated(cur)) return fail(cur.backend === "mtk" ? `"${cur.name}" is a ModelingToolkit model already.` :
        `"${cur.name}" is a Python PySD model: convert_model first, then export it.`);
      if (!return_text && !path && !cur.path) return fail(`"${cur.name}" isn't saved yet: give a \`path\`, save_model first, or pass return_text: true.`);
      const body = return_text ? {} : path ? { path } : { save: true };
      const r = await engine.post<{ name: string; code?: string; file?: string }>("/api/project/mtk", body);
      if (return_text && r.code != null) return text(`${r.name}:\n\n${r.code}`);
      return text(`Wrote ${r.file}. Open it with open_model to edit it as a ModelingToolkit model; running it needs ` +
        "ModelingToolkit, OrdinaryDiffEq, OrdinaryDiffEqLowOrderRK and NCDatasets in the Julia environment.");
    }, { readOnlyHint: false });

  tool("convert_model", "Convert the open read-only model (Python PySD or ModelingToolkit) to an editable PySD.jl " +
    "project and open it: translates the .mdl/XMILE file it came from again (same name, next to the .py or .jl), as " +
    "import_model does. Without that file, a Python model's Python code is converted itself, and the variables it " +
    "can't convert hold python\"…\" (the Python code) with an error, to write in Julia with set_equation; a " +
    "ModelingToolkit model can't be converted without it. The answer says which way it went and which variables " +
    "need attention. The runs made so far stay, so the runs of both versions can be compared.",
    { force: z.boolean().optional().describe("Discard unsaved layout changes of the open model.") },
    async ({ force }) => {
      const cur = await project();
      if (!isTranslated(cur)) return fail(`The open model "${cur.name}" is already a PySD.jl model: nothing to convert.`);
      if (cur.backend === "mtk" && !cur.mtk?.source) return fail(readOnlyText(cur));
      if (cur.dirty && !force) return fail(`The open model "${cur.name}" has unsaved layout changes. save_model first, or pass force: true.`);
      const p = await engine.post<Project>("/api/project/convert");
      return text(conversionText(p) + "\n" + modelSummary(p));
    }, { destructiveHint: true });

  tool("save_model", "Save the model as DSL files (+ layout). First save of a new model needs `path` (a folder). " +
    "`name` saves it as a new model name (\"Save as\"): the model, its main file <name>.jl and layout are renamed.",
    {
      path: z.string().optional().describe("Folder to save to (absolute). Default: where it was opened/saved."),
      name: z.string().optional().describe("New model name (a Julia identifier), to rename the model while saving."),
    },
    async ({ path, name }) => {
      const body: { path?: string; name?: string } = {};
      if (path) body.path = path;
      if (name) body.name = name;
      const r = await engine.post<{ path: string; name?: string; files: string[] }>("/api/project/save", body);
      return text(`Saved${r.name ? ` ${r.name}` : ""} to ${r.path}: ${r.files.join(", ") || "(no files reported)"}`);
    });

  // ---------------------------------------------------------------- run

  tool("run_model",
    "Run the simulation and wait for it. Returns, per variable, initial/final/min/max values (default: all stocks). " +
    "`params` overrides parameter values for this run only (the model is not changed), e.g. {\"prey_birth_rate\": 0.8}. " +
    "Then use get_results for the time series. Runs show up in the app's results panel.",
    {
      params: z.record(z.string(), z.union([z.number(), z.array(z.number())])).optional(),
      ids: z.array(z.string()).optional().describe("Variables to summarise (default: all stocks)."),
      name: z.string().optional().describe("Run name shown in the app."),
      time: z.object({ start: numOrExpr.optional(), stop: numOrExpr.optional(), dt: numOrExpr.optional(), saveat: numOrExpr.optional() })
        .optional().describe("Time settings for this run only."),
      timeout_seconds: z.number().positive().optional().describe("How long to wait (default 120)."),
    },
    async (a) => {
      const p = await project();
      for (const k of Object.keys(a.params ?? {})) needVar(p, k);
      const { id } = await engine.post<{ id: string }>("/api/runs", {
        ...(a.name && { name: a.name }), ...(a.params && { params: a.params }), ...(a.time && { time: a.time }),
      });
      const deadline = Date.now() + (a.timeout_seconds ?? 120) * 1000;
      let r: RunRecord;
      for (;;) {
        r = await engine.get<RunRecord>(`/api/runs/${id}`);
        if (r.status === "done" || r.status === "error" || r.status === "cancelled") break;
        if (Date.now() > deadline) return fail(`Run ${id} is still ${r.status} after ${a.timeout_seconds ?? 120}s. Check later with list_runs / get_results.`);
        await new Promise((res) => setTimeout(res, pollMs));
      }
      if (r.status === "cancelled") return fail(`Run ${id} was cancelled (in the editor) before it finished.`);
      if (r.status === "error") {
        return fail(`Run ${id} failed:\n${r.error ?? "(no message)"}\n\nFix the equation or name it points to (get_variable, check_model), then run again.`);
      }
      let ids = a.ids;
      let note = "";
      if (!ids?.length) {
        const stocks = p.doc.variables.filter((v) => v.kind === "stock").map((v) => v.id);
        ids = stocks.slice(0, 30);
        if (stocks.length > 30) note = `(${stocks.length - 30} more stocks not shown; pass ids)`;
        if (!ids.length) ids = p.doc.variables.filter((v) => v.kind !== "lookup").slice(0, 10).map((v) => v.id);
      }
      const res = await results(id, ids, undefined, 2);
      const lines = [`Run ${id} "${r.name}" done in ${fmtNum(r.seconds ?? 0)}s (${res.full.time.length} time points, ` +
        `t = ${fmtNum(res.full.time[0])} → ${fmtNum(res.full.time.at(-1))} ${res.timeUnit}).`,
        ...statsLines(res.full, res.units).map((l) => "  " + l)];
      if (note) lines.push(note);
      if (res.missing.length) lines.push(`Not in the results: ${res.missing.join(", ")}`);
      lines.push("get_results gives the series.");
      return text(lines.join("\n"));
    });

  return server;
}

export { stats };
