// A stand-in for the Julia engine, for UI development only: `node mock/engine.mjs [fixture.json]`.
// Implements the API of docs/src/dev/design.md §5 roughly: project, ops (with patches), events,
// undo (snapshot), runs, functions, expr/deps. Port $PORT (default 8765), no auth.
// Runs: scalar variables are simulated (sim.mjs, Euler); arrayed ones get made-up series.
// A run goes queued → running → done/error with `run` events, $MOCK_RUN_MS apart (default 300).
// An unknown name in an equation makes the run fail (like the engine), so error UIs can be tried.
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { simulate, SimError } from "./sim.mjs";
import { fragment, paste } from "./paste.mjs";
import { makeUploads } from "./uploads.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const fixture = process.argv[2] ?? path.join(here, "../../test/fixtures/teacup.project.json");
let project = JSON.parse(fs.readFileSync(fixture, "utf8"));
const undo = [], redo = [];
let savedDepth = 0;        // the undo depth at which the project is as saved/opened (-1: gone), as the engine's Session.saved
const clients = new Set();
const runs = [];

const clone = (x) => JSON.parse(JSON.stringify(x));
const send = (res, code, body) => {
  res.writeHead(code, { "Content-Type": "application/json" });
  res.end(JSON.stringify(body));
};
const emit = (type, data) => {
  for (const c of clients) c.write(`event: ${type}\ndata: ${JSON.stringify(data)}\n\n`);
};
// the project was replaced: a light event, clients GET /api/project (design.md §5)
// every $MOCK_PING_MS (default 15 s) a ping {version}, as the engine: clients spot dead streams
setInterval(() => emit("ping", { type: "ping", version: project.version }), Number(process.env.MOCK_PING_MS ?? 15000)).unref();
const emitProject = (by) =>
  emit("project", { type: "project", version: project.version, name: project.name, path: project.path ?? null, by });
const varById = (id) => project.doc.variables.find((v) => v.id === id);
const names = () => new Set(project.doc.variables.map((v) => v.id));
function deps(expr) {
  const ids = names();
  const words = (expr ?? "").match(/[A-Za-z_À-￿][\wÀ-￿.]*/g) ?? [];
  return [...new Set(words.filter((w) => ids.has(w)))];
}
function recompute(v) {
  v.deps = [...new Set([v.equation, v.value, v.rate, v.initialValue, ...(v.inflows ?? []), ...(v.outflows ?? []),
    ...(v.parts ?? []).map((p) => p.equation)].flatMap((e) => deps(e)))].filter((d) => d !== v.id);
  return v;
}

// updateVariable/updateComponent: a field set to null is removed
function dropNulls(o) { for (const k of Object.keys(o)) if (o[k] === null) delete o[k]; return o; }

// expr/deps: names that are neither variables, functions, dimensions, keywords nor kwargs
const KNOWN = new Set(["t", "t₀", "Δt", "∂t", "At", "Not", "Inf", "NaN", "true", "false", "π", "pi", "init", "order", "seed", "method",
  "transpose", "dims", "lagged_times", "abs", "sqrt", "exp", "log", "sin", "cos", "tan", "asin", "acos", "atan", "sinh", "cosh", "tanh",
  "min", "max", "clamp", "mod", "trunc", "round", "floor", "ceil", "inv", "length", "sum", "prod", "maximum", "minimum", "ifelse",
  "smooth", "delay", "trend", "sample_if_true", "random_0_1", "random_uniform", "random_normal", "random_exponential", "xidz", "zidz",
  "sum_over", "prod_over", "maximum_over", "minimum_over", "previous", "vector_sort_order", "vector_rank", "vector_reorder",
  "vector_select", "allocate_by_priority", "allocate_available", "piecewise_linear", "constant", "lookup", "data", "parents", "u", "NoUnits"]);
function unknownNames(expr, component) {
  const text = (expr ?? "").replace(/"(?:[^"\\]|\\.)*"/g, '""').replace(/:[A-Za-zÀ-￿_][\wÀ-￿]*/g, "");
  const out = new Set();
  const ids = names();
  const local = new Set(project.doc.variables.filter((v) => v.component === component).map((v) => v.name));
  const dims = new Set(project.doc.dimensions.map((d) => d.name));
  const inputs = new Set(project.doc.inputs.map((i) => i.name));
  const code = new Set(project.doc.code.flatMap((b) => [...b.source.matchAll(/^\s*(?:const\s+|function\s+)?([A-Za-z_À-￿][\wÀ-￿!]*)\s*[(=]/gm)].map((m) => m[1])));
  for (const m of text.matchAll(/(?<![\wÀ-￿.])([A-Za-z_À-￿][\w.À-￿!]*)(\s*=(?!=))?/g)) {
    const w = m[1];
    if (m[2]) continue;                      // keyword argument / selector dimension
    if (/^\d/.test(w) || KNOWN.has(w) || ids.has(w) || local.has(w) || dims.has(w) || inputs.has(w) || code.has(w)) continue;
    out.add(w);
  }
  return [...out];
}

function apply(op, patch) {
  const d = project.doc, L = project.layout;
  const pv = (v) => ((patch.variables ??= {})[v.id] = v);
  const pl = (k, key, val) => (((patch.layout ??= {})[k] ??= {})[key] = val);
  switch (op.op) {
    case "addVariable": {
      if (varById(op.variable.id)) throw new Error(`${op.variable.id} exists`);
      const v = recompute(clone(op.variable));
      d.variables.push(v); pv(v);
      if (op.layout) { L.nodes[v.id] = op.layout; pl("nodes", v.id, op.layout); }
      break;
    }
    case "updateVariable": {
      const v = varById(op.id); if (!v) throw new Error(`no ${op.id}`);
      Object.assign(v, op.set); dropNulls(v); recompute(v); pv(v); break;
    }
    case "deleteVariable": {
      d.variables = d.variables.filter((v) => v.id !== op.id);
      (patch.variables ??= {})[op.id] = null;
      for (const v of d.variables) {
        if (v.inflows?.includes(op.id) || v.outflows?.includes(op.id)) {
          v.inflows = v.inflows?.filter((x) => x !== op.id); v.outflows = v.outflows?.filter((x) => x !== op.id);
          recompute(v); pv(v);
        }
      }
      delete L.nodes[op.id]; pl("nodes", op.id, null); break;
    }
    case "renameVariable": {
      const v = varById(op.id); if (!v) throw new Error(`no ${op.id}`);
      const re = new RegExp(`(?<![\\w.])${op.id.replace(".", "\\.")}(?![\\w])`, "g");
      const nid = v.component && op.id.includes(".") ? op.id.replace(/[^.]+$/, op.newName) : op.newName;
      (patch.variables ??= {})[op.id] = null;
      v.id = nid; v.name = op.newName;
      for (const w of d.variables) {
        let changed = w === v;
        for (const k of ["equation", "value", "rate", "initialValue"]) {
          if (w[k] && re.test(w[k])) { w[k] = w[k].replace(re, nid); changed = true; }
        }
        for (const k of ["inflows", "outflows"]) if (w[k]?.includes(op.id)) { w[k] = w[k].map((x) => (x === op.id ? nid : x)); changed = true; }
        if (changed) { recompute(w); pv(w); }
      }
      if (L.nodes[op.id]) { L.nodes[nid] = L.nodes[op.id]; delete L.nodes[op.id]; pl("nodes", op.id, null); pl("nodes", nid, L.nodes[nid]); }
      break;
    }
    case "connectFlow": case "disconnectFlow": {
      const s = varById(op.stock); if (!s) throw new Error(`no ${op.stock}`);
      s.inflows = (s.inflows ?? []).filter((x) => x !== op.flow);
      s.outflows = (s.outflows ?? []).filter((x) => x !== op.flow);
      if (op.op === "connectFlow") (op.direction === "in" ? s.inflows : s.outflows).push(op.flow);
      recompute(s); pv(s); break;
    }
    case "addComponent": d.components.push(op.component); (patch.components ??= {})[op.component.id] = op.component;
      if (op.region) { L.regions[op.component.id] = op.region; pl("regions", op.component.id, op.region); } break;
    case "updateComponent": { const c = d.components.find((c) => c.id === op.id); Object.assign(c, op.set); dropNulls(c); (patch.components ??= {})[c.id] = c; break; }
    case "deleteComponent": {
      d.components = d.components.filter((c) => c.id !== op.id); (patch.components ??= {})[op.id] = null;
      for (const v of [...d.variables]) if (v.component === op.id) {
        if (op.moveVariablesTo) { v.component = op.moveVariablesTo; pv(v); }
        else { d.variables = d.variables.filter((w) => w !== v); (patch.variables ??= {})[v.id] = null; }
      }
      if (L.regions[op.id]) { delete L.regions[op.id]; pl("regions", op.id, null); }
      break;
    }
    case "groupByTitlePrefix": { // canvas agent: same rule as the import (design §3.4), roughly
      for (const c of d.components) {
        const m = /^(.+?)\s*[-:.]\s*(.+)$/.exec(c.title ?? "");
        if (!m || c.group) continue;
        const pre = m[1] === m[1].toUpperCase() ? m[1][0] + m[1].slice(1).toLowerCase() : m[1];
        c.group = pre; c.title = m[2]; (patch.components ??= {})[c.id] = c;
      }
      break;
    }
    case "moveToComponent": for (const id of op.ids) { const v = varById(id); if (v) { v.component = op.component; pv(v); } } break;
    case "deleteInput": d.inputs = d.inputs.filter((x) => x.name !== op.name); (patch.inputs ??= {})[op.name] = null; break;
    case "setUnit": d.units = d.units.filter((x) => x.symbol !== op.unit.symbol).concat(op.unit); (patch.units ??= {})[op.unit.symbol] = op.unit; break;
    case "deleteUnit": d.units = d.units.filter((x) => x.symbol !== op.symbol); (patch.units ??= {})[op.symbol] = null; break;
    case "setCode": d.code = d.code.filter((x) => x.id !== op.block.id).concat(op.block); (patch.code ??= {})[op.block.id] = op.block; break;
    case "deleteCode": d.code = d.code.filter((x) => x.id !== op.id); (patch.code ??= {})[op.id] = null; break;
    case "setDimension": d.dimensions = d.dimensions.filter((x) => x.name !== op.dimension.name).concat(op.dimension);
      (patch.dimensions ??= {})[op.dimension.name] = op.dimension; break;
    case "deleteDimension": d.dimensions = d.dimensions.filter((x) => x.name !== op.name); (patch.dimensions ??= {})[op.name] = null; break;
    case "deleteComponent": {
      d.components = d.components.filter((c) => c.id !== op.id); (patch.components ??= {})[op.id] = null;
      for (const v of d.variables) if (v.component === op.id) {
        if (op.moveVariablesTo) { v.component = op.moveVariablesTo; pv(v); }
      }
      if (!op.moveVariablesTo) for (const v of d.variables.filter((v) => v.component === op.id)) apply({ op: "deleteVariable", id: v.id }, patch);
      if (L.regions[op.id]) { delete L.regions[op.id]; pl("regions", op.id, null); }
      break;
    }
    case "moveToComponent": for (const id of op.ids) { const v = varById(id); if (!v) throw new Error(`no ${id}`); v.component = op.component; pv(v); } break;
    case "deleteInput": d.inputs = d.inputs.filter((x) => x.name !== op.name); (patch.inputs ??= {})[op.name] = null; break;
    case "setUnit": d.units = d.units.filter((x) => x.symbol !== op.unit.symbol).concat(op.unit); (patch.units ??= {})[op.unit.symbol] = op.unit; break;
    case "deleteUnit": d.units = d.units.filter((x) => x.symbol !== op.symbol); (patch.units ??= {})[op.symbol] = null; break;
    case "setCode": d.code = d.code.filter((x) => x.id !== op.block.id).concat(op.block); (patch.code ??= {})[op.block.id] = op.block; break;
    case "deleteCode": d.code = d.code.filter((x) => x.id !== op.id); (patch.code ??= {})[op.id] = null; break;
    case "setInput": d.inputs = d.inputs.filter((x) => x.name !== op.input.name).concat(op.input); (patch.inputs ??= {})[op.input.name] = op.input; break;
    case "setTime": Object.assign(d.time, op.time); patch.time = d.time; break;
    case "setNumerics": d.numerics = op.numerics; patch.numerics = op.numerics; break;
    case "layout":
      for (const [k, m] of Object.entries(op.set)) for (const [key, val] of Object.entries(m)) {
        if (val == null) delete L[k][key]; else L[k][key] = val; pl(k, key, val);
      }
      break;
    case "setLenses": L.lenses = op.lenses; patch.lenses = op.lenses; break;
    case "setStories": L.stories = op.stories; patch.stories = op.stories; break;
    case "paste": {
      const before = clone(project);
      const result = paste(project, op);
      for (const v of project.doc.variables) if (result.ids.includes(v.id)) {
        recompute(v);
        const unk = [...new Set([v.equation, v.value, v.rate, v.initialValue, ...(v.parts ?? []).map((x) => x.equation)].flatMap((e) => unknownNames(e, v.component)))];
        if (unk.length) result.notes.push({ severity: "warning", message: `\`${v.id}\` uses ${unk.map((u) => `\`${u}\``).join(", ")}, not in this model` });
      }
      diffInto(patch, before, project);
      return result;
    }
    default: throw new Error(`mock engine: ${op.op} not implemented`);
  }
}

// the patch from one project state to another (as the engine's diff_patch)
function diffInto(patch, a, b) {
  const by = (xs, k) => new Map(xs.map((x) => [x[k], x]));
  for (const [name, key] of [["variables", "id"], ["components", "id"], ["dimensions", "name"], ["units", "symbol"]]) {
    const ia = by(a.doc[name], key), ib = by(b.doc[name], key);
    for (const k of ia.keys()) if (!ib.has(k)) (patch[name] ??= {})[k] = null;
    for (const [k, y] of ib) if (JSON.stringify(ia.get(k)) !== JSON.stringify(y)) (patch[name] ??= {})[k] = y;
  }
  for (const m of ["nodes", "flows", "clouds", "regions", "links"]) {
    for (const k of Object.keys(a.layout[m])) if (!(k in b.layout[m])) ((patch.layout ??= {})[m] ??= {})[k] = null;
    for (const [k, y] of Object.entries(b.layout[m])) if (JSON.stringify(a.layout[m][k]) !== JSON.stringify(y)) ((patch.layout ??= {})[m] ??= {})[k] = y;
  }
}

function fullPatch() {
  const by = (xs, k) => Object.fromEntries(xs.map((x) => [x[k], x]));
  const d = project.doc, L = project.layout;
  return { variables: by(d.variables, "id"), components: by(d.components, "id"), dimensions: by(d.dimensions, "name"),
    inputs: by(d.inputs, "name"), units: by(d.units, "symbol"), code: by(d.code, "id"), time: d.time, numerics: d.numerics,
    layout: { nodes: L.nodes, flows: L.flows, clouds: L.clouds, regions: L.regions, links: L.links }, lenses: L.lenses, stories: L.stories };
}

const RUN_MS = Number(process.env.MOCK_RUN_MS ?? 300);
const publicRun = (r) => ({ ...r, time: undefined, data: undefined });
let runCounter = 0;      // ids: never reused (the UI caches series by run id)
let runNumber = 0;       // names: "Run 1" again after another model is opened

function arrayValue(value, j) {
  if (Array.isArray(value)) return Number(value[j]) || 1;
  const m = /^\s*\[(.*)\]\s*$/.exec(String(value ?? ""));
  if (m) return Number(m[1].split(/[,;\s]+/).filter(Boolean)[j]) || 1;
  return Number(value) || 1;
}

function fakeSeries(run, body, doc) {
  const t = doc.time;
  const num = (x) => (typeof x === "number" ? x : Number(doc.variables.find((v) => v.id === x)?.value ?? 0));
  const [start, stop, saveat] = [num(t.start), num(t.stop), num(t.saveat) || num(t.dt) || 1];
  const n = Math.round((stop - start) / saveat) + 1;
  const time = Array.from({ length: n }, (_, i) => start + i * saveat);
  const data = {};
  doc.variables.forEach((v, k) => {
    const elems = v.dims.length ? doc.dimensions.find((d) => d.name === v.dims[0])?.elements ?? [""] : [""];
    data[v.id] = Object.fromEntries(elems.map((e, j) => [e, time.map((x) =>
      v.kind === "parameter" ? arrayValue(body.params?.[v.id] ?? v.value, j) : 70 + (110 + 10 * j) * Math.exp(-x / (5 + k)))]));
  });
  return { time, data };
}

function computeRun(run, body, doc) {
  const fake = fakeSeries(run, body, doc);
  try {
    const r = simulate(doc, body.params ?? {});
    run.time = r.time;
    run.data = { ...r.data };
    // arrayed variables: made-up series on the simulated time axis
    for (const id of r.skipped) {
      const f = fake.data[id];
      run.data[id] = Object.fromEntries(Object.entries(f).map(([e, ys]) => [e, r.time.map((_, i) => ys[Math.min(i, ys.length - 1)])]));
    }
  } catch (e) {
    if (e instanceof SimError && /UndefVarError|loop/.test(e.message)) throw e;
    run.time = fake.time; run.data = fake.data;     // expressions the mini simulator can't read: fake it
  }
}

/** Open `next` (new, open, import). Another model (not the same project again) drops the runs, as the engine does. */
function replaceProject(next, by, keepRuns = false) {
  // the other version of the same model (Python PySD / PySD.jl, the same name) keeps the runs, to compare
  const otherVersion = next.name === project.name && (next.backend ?? "julia") !== (project.backend ?? "julia");
  const other = !keepRuns && !otherVersion && (next.path == null || next.path !== project.path || next.name !== project.name);
  project = { ...next, version: project.version + 1 };
  undo.length = 0; redo.length = 0; savedDepth = project.dirty ? -1 : 0;
  if (other) {
    for (const r of runs.splice(0)) emit("run", { type: "run", run: { ...publicRun(r), status: "deleted" } });
    runNumber = 0;
  }
  emitProject(by);
}

function fakeRun(body) {
  const id = "r" + ++runCounter;
  ++runNumber;
  const doc = clone(project.doc);
  if (body.time) Object.assign(doc.time, body.time);
  const py = isPython(), mtk = isMtk();
  const run = { id, name: body.name ?? (py ? `Run ${runNumber} (Python)` : mtk ? `Run ${runNumber} (MTK)` : `Run ${runNumber}`), status: "queued",
    createdAt: new Date().toISOString(), params: body.params ?? {}, backend: py ? "python" : mtk ? "mtk" : "julia" };
  runs.push(run);
  emit("run", { type: "run", run: publicRun(run) });
  const t0 = Date.now();
  setTimeout(() => {
    if (!runs.includes(run) || run.status === "cancelled") return;
    run.status = "running";
    Object.assign(run, { startedAt: new Date().toISOString(), phase: "stepping", progress: 0.5, at: doc.time.start });
    emit("run", { type: "run", run: publicRun(run) });
    setTimeout(() => {
      if (!runs.includes(run) || run.status === "cancelled") return;
      try {
        computeRun(run, body, doc); run.status = "done";
        run.times = run.time.length;
        run.elements = Object.values(run.data).reduce((n, els) => n + Object.keys(els).length, 0);
      }
      catch (e) { run.status = "error"; run.error = e.message; run.time = []; run.data = {}; }
      run.seconds = (Date.now() - t0) / 1000;
      emit("run", { type: "run", run: publicRun(run) });
    }, RUN_MS);
  }, Math.min(50, RUN_MS));
  return id;
}

function checkModel() {
  const diagnostics = {};
  for (const v of project.doc.variables) {
    const unk = [v.equation, v.value, v.rate, v.initialValue, ...(v.parts ?? []).map((x) => x.equation)].flatMap((e) => unknownNames(e, v.component));
    const ds = [...new Set(unk)].map((w) => ({ severity: "error", message: `Unknown name: ${w}`, source: "parse" }));
    if (v.kind === "stock" && !v.initialValue) ds.push({ severity: "error", message: "stock without an initial value", source: "build" });
    if ((v.kind === "flow" || v.kind === "auxiliary") && !v.equation) ds.push({ severity: "error", message: "no equation", source: "build" });
    if (ds.length) diagnostics[v.id] = ds;
  }
  const global = project.doc.variables.length ? [] : [{ severity: "warning", message: "The model has no variables", source: "build" }];
  emit("diagnostics", { type: "diagnostics", diagnostics, global });
  return { ok: Object.keys(diagnostics).length === 0, diagnostics, global };
}

// a model translated by Python PySD, to Python (backend "python": read-only) or ModelingToolkit
// ("mtk": edited in its code, within what its code takes), design.md §8, as the engine.
// (`isReadOnly` here: either of them, for what they share: the code view, convert, no XMILE)
const isPython = () => project.backend === "python";
const isMtk = () => project.backend === "mtk";
const isReadOnly = () => isPython() || isMtk();
const VIEW_OPS = new Set(["layout", "setLenses", "setStories"]);
const MTK_OPS = new Set(["updateVariable", "addVariable", "deleteVariable", "renameVariable", "connectFlow", "disconnectFlow", "setTime"]);
const MTK_MESSAGE = "not in a ModelingToolkit model, which the editor changes in its own code (equations, values, initial values, " +
  "units, descriptions, limits, new and deleted variables, renames, flows, the time settings)";
const readOnlyMessage = () => (isMtk()
  ? "this is a ModelingToolkit model, opened read-only: the editor can show and run it, not change it. "
  : "this is a Python PySD model, opened read-only: the editor can show and run it, not change it. ") +
  'Use "Convert to PySD.jl" to get a model you can edit';
/** the .py or .jl file of a read-only model */
const readOnlyFile = () => (isMtk() ? project.mtk.file : project.python.file);

// open/import: a project JSON file; a folder holding one; or a model file (.jl, .py, .mdl, XMILE)
// with a project JSON of the same name next to it (the mock's stand-in for reading/translating)
function projectFileFor(p) {
  if (!fs.existsSync(p)) return null;
  if (p.endsWith(".project.json")) return p;
  if (fs.statSync(p).isDirectory()) {
    const f = fs.readdirSync(p).find((n) => n.endsWith(".project.json"));
    return f ? path.join(p, f) : null;
  }
  const twin = p.replace(/\.(jl|py|mdl|xmile|stmx|itmx)$/i, ".project.json");
  return twin !== p && fs.existsSync(twin) ? twin : null;
}

function emptyProject(name) {
  const cid = `${name}_view`;
  return { format: "pysdstudio/1", name, path: null, version: project.version + 1, dirty: false,
    doc: { time: { start: 0, stop: 100, dt: 0.25, saveat: 1, unit: "yr" }, numerics: "julia", dimensions: [], units: [],
      inputs: [], components: [{ id: cid, name: null, title: name, metadata: {} }], variables: [], code: [] },
    layout: { format: "pysdstudio-layout/1", nodes: {}, flows: {}, clouds: {}, regions: {}, links: {}, lenses: [], stories: [] } };
}

// long: variable, element, one column per dimension, time, value (as the engine's layout=long)
function exportLongCsv(r) {
  const dimsOf = (id) => varById(id)?.dims ?? [];
  const dims = [...new Set(Object.keys(r.data).flatMap(dimsOf))];
  const q = (s) => (/[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
  const lines = [["variable", "element", ...dims, "time", "value"].join(",")];
  for (const [id, els] of Object.entries(r.data)) for (const [e, ys] of Object.entries(els)) {
    const parts = e ? e.split(",") : [], own = dimsOf(id);
    const cells = dims.map((d) => (own.includes(d) ? parts[own.indexOf(d)] ?? "" : ""));
    r.time.forEach((t, i) => lines.push([q(id), q(e), ...cells.map(q), t, ys[i] ?? ""].join(",")));
  }
  return lines.join("\n") + "\n";
}

function exportCsv(r) {
  const cols = [];
  for (const [id, els] of Object.entries(r.data)) for (const e of Object.keys(els)) cols.push([e ? `${id}[${e}]` : id, els[e]]);
  const lines = [["time", ...cols.map((c) => c[0])].join(",")];
  r.time.forEach((t, i) => lines.push([t, ...cols.map((c) => c[1][i] ?? "")].join(",")));
  return lines.join("\n") + "\n";
}

// A rough DSL writer (the real engine writes the real thing): enough to show the code view.
function generate() {
  const d = project.doc, files = {};
  const lim = (l) => `(${l.slice(0, 2).map((x) => (x == null ? "Inf" : x)).map((x, i) => (x === "Inf" && i === 0 ? "-Inf" : x)).join(", ")}${l[2] != null ? ", " + l[2] : ""})`;
  const meta = (v) => [`unit = ${v.unit ? `u"${v.unit}"` : "NoUnits"}`, v.description && `description = ${JSON.stringify(v.description)}`,
    v.title && `title = ${JSON.stringify(v.title)}`, v.limits && `limits = ${lim(v.limits)}`, v.nonnegative && "nonnegative = true",
    v.input && "input = true", v.output && "output = true"].filter(Boolean).join(", ");
  const decl = (v) => `${v.name}${["parameter", "lookup", "data", "initial"].includes(v.kind) ? "" : "(t)"}${v.dims.length ? `[${v.dims.join(", ")}]` : ""}`;
  for (const c of d.components) {
    const vs = d.variables.filter((v) => v.component === c.id).sort((a, b) => a.name.localeCompare(b.name));
    const ps = vs.filter((v) => ["parameter", "lookup", "data"].includes(v.kind));
    const xs = vs.filter((v) => !ps.includes(v));
    const L = [`${c.id} = @equations ${c.name ? c.name + " " : ""}${c.title ? `title = ${JSON.stringify(c.title)} ` : ""}begin`];
    if (ps.length) { L.push("    @parameters begin"); for (const v of ps) L.push(`        ${decl(v)} = ${v.value ?? 0}, [${meta(v)}]`); L.push("    end"); }
    if (xs.length) { L.push("    @variables begin"); for (const v of xs) L.push(`        ${decl(v)}${v.input && v.inputDefault ? " = " + v.inputDefault : ""}, [${meta(v)}]`); L.push("    end"); }
    L.push("");
    for (const v of xs) {
      if (v.kind === "stock") {
        const rate = (v.inflows?.length || v.outflows?.length)
          ? [...(v.inflows ?? []).map((f, i) => (i ? "+ " : "") + f), ...(v.outflows ?? []).map((f) => "- " + f)].join(" ") : v.rate ?? "0";
        L.push(`    ∂t(${v.name}) ~ ${rate}`, `    ${v.name}(t₀) ~ ${v.initialValue ?? 0}`);
      } else {
        if (v.equation) L.push(`    ${v.name} ~ ${v.equation}`);
        for (const pt of v.parts ?? []) L.push(`    ${v.name}[${pt.selector}] ~ ${pt.equation}`);
      }
    }
    L.push("end");
    files[c.file ?? `${c.id}.jl`] = L.join("\n") + "\n";
  }
  if (d.dimensions.length) files["dims.jl"] = d.dimensions.map((x) => `const ${x.name}_elements = [${x.elements.map((e) => ":" + e).join(", ")}]${x.subrangeOf ? `  # ⊂ ${x.subrangeOf}` : ""}\nconst ${x.name} = Dim{:${x.name}}(${x.name}_elements)`).join("\n") + "\n";
  if (d.units.length) files["units.jl"] = d.units.map((u) => `@unit ${u.symbol} "${u.symbol}" ${u.name} ${u.definition || "1 false"}`).join("\n") + "\n";
  if (d.inputs.length) files["inputs.jl"] = d.inputs.map((i) => `${i.name} = excel(joinpath(@__DIR__, ${JSON.stringify(i.file)}), ${JSON.stringify(i.sheet)})`).join("\n") + `\ninputs = (; ${d.inputs.map((i) => i.name).join(", ")})\n`;
  for (const b of d.code) files[b.file] = (files[b.file] ? files[b.file] + "\n" : "") + b.source;
  const t = d.time, ch = (x) => (typeof x === "string" ? ":" + x : x);
  const changing = [t.start, t.stop, t.dt, t.saveat].some((x) => typeof x === "string");
  const timeArg = changing ? `time = (${ch(t.start)}, ${ch(t.stop)}), dt = ${ch(t.dt)}` : `time = ${t.start}:${t.dt}:${t.stop}`;
  files[`${project.name}.jl`] = ["using PySD, Unitful, DimensionalData", "", ...Object.keys(files).map((f) => `include("${f}")`), "",
    `${project.name} = Model(${d.components.map((c) => c.id).join(", ")}; ${timeArg}, saveat = ${ch(t.saveat)}, time_unit = u"${t.unit}"${d.inputs.length ? ", inputs" : ""}${d.numerics === "python" ? ", numerics = :python" : ""})`].join("\n") + "\n";
  return files;
}

const FUNCTIONS = [
  ["ifelse", "ifelse(c, a, b)", "IF THEN ELSE", "logic"], ["smooth", "smooth(x, τ; order = 1, init)", "SMOOTH", "memory"],
  ["delay", "delay(x, τ; order = 1, init)", "DELAY1", "memory"], ["trend", "trend(x, τ; init)", "TREND", "memory"],
  ["sample_if_true", "sample_if_true(c, x; init)", "SAMPLE IF TRUE", "memory"], ["piecewise_linear", "piecewise_linear(x1 => y1, …)", "lookup", "lookup"],
  ["sum_over", "sum_over(x, dim)", "SUM", "arrays"], ["min", "min(a, b)", "MIN", "math"], ["max", "max(a, b)", "MAX", "math"],
  ["exp", "exp(x)", "EXP", "math"], ["log", "log(x)", "LN", "math"],
  ["xidz", "xidz(a, b, x)", "XIDZ", "math"], ["zidz", "zidz(a, b)", "ZIDZ", "math"],
  ["random_uniform", "random_uniform(min, max; seed)", "RANDOM UNIFORM", "random"], ["random_normal", "random_normal(min, max, mean, sd; seed)", "RANDOM NORMAL", "random"],
  ["prod_over", "prod_over(x, dim)", "PROD", "arrays"], ["vector_sort_order", "vector_sort_order(x, direction, dim)", "VECTOR SORT ORDER", "arrays"],
  ["allocate_by_priority", "allocate_by_priority(request, priority, width, supply, dim)", "ALLOCATE BY PRIORITY", "arrays"],
].map(([name, signature, aka, category]) => ({ name, signature, aka, category, doc: signature }));

project.doc.variables.forEach(recompute);
// uploads land in $HOME/.pysdstudio/uploads (MOCK_UPLOAD_LIMIT bytes a file, default 1 MB)
const uploads = makeUploads({ fixture, send });

// the mock's XMILE export: the variables by name; memory operators XMILE lacks are warnings
function mockXmile(p) {
  const notes = [];
  const lines = ['<?xml version="1.0" encoding="utf-8"?>', '<xmile version="1.0" xmlns="http://docs.oasis-open.org/xmile/ns/XMILE/v1.0">',
    `  <header><vendor>PySDStudio</vendor><name>${p.name}</name></header>`, "  <model><variables>"];
  for (const v of p.doc.variables) {
    const eq = v.equation ?? v.value ?? v.initialValue ?? "0";
    if (/sample_if_true|random_/.test(eq)) {
      notes.push({ severity: "warning", variable: v.id, message: `the equation of \`${v.name}\` not exported: the function \`${/sample_if_true|random_\w+/.exec(eq)[0]}\`.` });
    }
    lines.push(`    <${v.kind === "stock" ? "stock" : v.kind === "flow" ? "flow" : "aux"} name="${v.name}"/>`);
  }
  lines.push("  </variables></model>", "</xmile>", "");
  if (p.doc.time.saveat !== p.doc.time.dt) notes.push({ severity: "info", message: "XMILE has no save interval." });
  return { xml: lines.join("\n"), notes };
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://x");
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const raw = Buffer.concat(chunks);
  const p = url.pathname, by = req.headers["x-client"] ?? "?";
  if (p === "/api/files/upload") return uploads.upload(req, res, url, raw);
  const body = raw.toString("utf8");
  const json = body ? JSON.parse(body) : {};
  try {
    if (p === "/api/files/info") return send(res, 200, uploads.info());
    if (p === "/api/files/open") {
      const r = uploads.open(json);
      if (r.error) return send(res, r.status, { error: r.error, details: r.details });
      replaceProject(r.project, by);
      return send(res, 200, project);
    }
    if (p === "/api/project/export") {
      res.writeHead(200, { "Content-Type": "application/zip", "Content-Disposition": `attachment; filename="${project.name}.zip"` });
      return res.end(uploads.zip(project, generate()));
    }
    if (p === "/api/project/xmile") {
      if (isReadOnly()) return send(res, 409, { error: "a read-only (Python PySD or ModelingToolkit) model can't be exported to XMILE: convert it to PySD.jl first" });
      const x = mockXmile(project);
      const ans = { name: `${project.name}.xmile`, notes: x.notes, warnings: x.notes.filter((n) => n.severity === "warning").length };
      if (json.save || json.path) {
        if (!json.path && !project.path) return send(res, 409, { error: "the model isn't saved yet: save it first, or download the XMILE file" });
        const file = json.path ?? path.join(project.path, `${project.name}.xmile`);
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, x.xml);
        return send(res, 200, { ...ans, file });
      }
      return send(res, 200, { ...ans, xmile: x.xml });
    }
    if (p === "/api/project/mtk") {
      if (isPython()) return send(res, 409, { error: "a Python PySD model can't be exported to ModelingToolkit: convert it to PySD.jl first" });
      if (isMtk()) return send(res, 409, { error: "this is a ModelingToolkit model already" });
      const bad = project.doc.variables.find((v) => /\bprevious\(/.test(v.equation ?? ""));
      if (bad) return send(res, 409, { error: "can't be written as ModelingToolkit code: `previous` isn't written as ModelingToolkit code yet" });
      const name = /^[A-Za-z_][A-Za-z0-9_]*$/.test(project.name) ? project.name : "model";
      const code = [`# Model ${name}`, "# Written by PySD.jl mock (write_mtk) as ModelingToolkit code", "",
        ...project.doc.variables.map((v) => `# ${v.name} ~ ${v.equation ?? ""}`), ""].join("\n");
      if (json.save || json.path) {
        if (!json.path && !project.path) return send(res, 409, { error: "the model isn't saved yet: save it first, give a folder, or download the file" });
        const folder = json.path ?? path.join(project.path, `${project.name}_mtk`);
        fs.mkdirSync(folder, { recursive: true });
        const file = path.join(folder, `${name}.jl`);
        fs.writeFileSync(file, code);
        return send(res, 200, { name: `${name}.jl`, file });
      }
      return send(res, 200, { name: `${name}.jl`, code });
    }
    if (p === "/api/health") return send(res, 200, { ok: true, version: "mock", pysd: "mock" });
    if (p === "/api/project") return send(res, 200, project);
    if (p === "/api/events") {
      res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache", Connection: "keep-alive" });
      res.write(": hi\n\n"); clients.add(res); req.on("close", () => clients.delete(res)); return;
    }
    if (p === "/api/ops") {
      const bad = isPython() ? json.ops.find((op) => !VIEW_OPS.has(op.op))
        : isMtk() ? json.ops.find((op) => !VIEW_OPS.has(op.op) && !MTK_OPS.has(op.op)) : null;
      if (bad) return send(res, 409, { error: `operation 1 (${bad.op}): ${bad.op}: ${isMtk() ? MTK_MESSAGE : readOnlyMessage()}` });
      const before = clone(project), patch = {};
      let results;
      try { results = json.ops.map((op) => apply(op, patch) ?? null); } catch (e) { project = before; throw e; }
      // automatic layout (positions for unplaced nodes) is not an edit: no dirty, no undo
      const auto = json.ops.length > 0 && json.ops.every((op) => op.op === "layout" && op.auto === true);
      if (!auto) {
        if (savedDepth > undo.length) savedDepth = -1;
        undo.push(before); redo.length = 0; project.dirty = true; patch.dirty = true;
      }
      project.version += 1;
      emit("ops", { type: "ops", ops: json.ops, version: project.version, by, patch });
      return send(res, 200, { version: project.version, applied: json.ops, patch, ...(results.some((r) => r) ? { results } : {}) });
    }
    if (p === "/api/undo" || p === "/api/redo") {
      const [from, to] = p === "/api/undo" ? [undo, redo] : [redo, undo];
      if (from.length) { to.push(clone(project)); const v = project.version + 1; const { path: keepPath, name: keepName } = project;
        project = from.pop(); project.version = v; project.path = keepPath; project.name = keepName;
        project.dirty = undo.length !== savedDepth; emitProject(by); }
      return send(res, 200, { version: project.version });
    }
    if (p === "/api/project/code") {
      if (isReadOnly()) {
        const f = readOnlyFile();
        return send(res, 200, { files: { [path.basename(f)]: fs.existsSync(f) ? fs.readFileSync(f, "utf8") : `# ${path.basename(f)}: ${isMtk() ? "ModelingToolkit" : "Python PySD"} model\n` } });
      }
      return send(res, 200, { files: generate() });
    }
    if (p === "/api/project/convert") {
      if (!isReadOnly()) return send(res, 409, { error: "the open model is already a PySD.jl model" });
      const file = readOnlyFile(), src = (isMtk() ? project.mtk : project.python).source;
      if (isMtk() && !src) {
        return send(res, 409, { error: "a ModelingToolkit model is converted from the model it was translated from: put its .mdl or XMILE " +
          `file next to ${path.basename(file)}, with the same name, or translate that model with backend = "dsl"` });
      }
      const stem = path.basename(file).replace(/\.py$/i, "");
      if (!src || !fs.existsSync(src)) {
        // the mock's stand-in for converting the Python code: <stem>_py2dsl.project.json next to the .py;
        // the variables holding python"…" need attention
        const conv = path.join(path.dirname(file), `${stem}_py2dsl.project.json`);
        if (!fs.existsSync(conv)) return send(res, 422, { error: `can't convert ${path.basename(file)} to PySD.jl` });
        replaceProject(JSON.parse(fs.readFileSync(conv, "utf8")), by, true);
        const exprs = (v) => [v.equation, v.value, v.rate, v.initialValue].filter((x) => typeof x === "string");
        const attention = project.doc.variables.filter((v) => exprs(v).some((x) => x.includes('python"'))).map((v) => v.id);
        return send(res, 200, { ...project, conversion: { from: "python", file, variables: project.doc.variables.length, attention } });
      }
      // the mock's stand-in for translating: <stem>_dsl.project.json next to the source
      const twin = src.replace(/\.(mdl|xmile|stmx|itmx)$/i, "_dsl.project.json");
      if (!fs.existsSync(twin)) return send(res, 422, { error: `PySD couldn't translate ${path.basename(src)}` });
      replaceProject(JSON.parse(fs.readFileSync(twin, "utf8")), by, true);
      return send(res, 200, { ...project, conversion: { from: "source", file: src, variables: project.doc.variables.length, attention: [] } });
    }
    if (p === "/api/fragment") {
      if (!Array.isArray(json.ids)) return send(res, 400, { error: "give ids" });
      if (isPython()) return send(res, 409, { error: "can't copy from a Python PySD model: its equations are Python code. Convert it to PySD.jl first" });
      if (isMtk()) return send(res, 409, { error: "can't copy from a ModelingToolkit model: its equations are ModelingToolkit code. Convert it to PySD.jl first" });
      return send(res, 200, fragment(project, json.ids));
    }
    if (p === "/api/project/save") {
      if (isMtk()) {
        // the mock's stand-in for writing the changes into the code: the .jl and the layout
        if (json.name != null && json.name !== project.name) {
          return send(res, 409, { error: "a ModelingToolkit model keeps the names of its files: save it into another folder to copy it" });
        }
        if (json.path) project.path = json.path;
        project.dirty = false; project.version += 1;
        emit("ops", { type: "ops", ops: [], version: project.version, by, patch: { dirty: false, path: project.path, name: project.name } });
        const jl = path.basename(readOnlyFile());
        return send(res, 200, { path: project.path, name: project.name, files: [jl, jl.replace(/\.jl$/i, ".studio.json")] });
      }
      if (isReadOnly()) {
        if ((json.path && json.path !== project.path) || (json.name != null && json.name !== project.name)) {
          return send(res, 409, { error: (isMtk() ? "a ModelingToolkit model saves only its layout, next to its .jl file: "
            : "a Python PySD model saves only its layout, next to its .py file: ") +
            "Convert to PySD.jl to save it as a PySD.jl project elsewhere or under another name" });
        }
        project.dirty = false; project.version += 1;
        emit("ops", { type: "ops", ops: [], version: project.version, by, patch: { dirty: false, path: project.path, name: project.name } });
        return send(res, 200, { path: project.path, name: project.name, files: [path.basename(readOnlyFile()).replace(/\.(py|jl)$/i, ".studio.json")] });
      }
      if (json.name != null && json.name !== project.name) {
        if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(json.name)) return send(res, 400, { error: "the model name must be a valid Julia name" });
        project.name = json.name;
      }
      project.path = json.path ?? project.path ?? "/tmp/mock-" + project.name; project.dirty = false;
      savedDepth = undo.length;
      project.version += 1;
      const patch = { dirty: false, path: project.path, name: project.name };
      emit("ops", { type: "ops", ops: [], version: project.version, by, patch });
      return send(res, 200, { path: project.path, name: project.name, files: Object.keys(generate()) });
    }
    if (p === "/api/check") {
      // (the engine checks an MTK model's names against its code; the mock has no code to check against)
      if (isMtk()) return send(res, 200, { ok: true, diagnostics: {}, global: [] });
      if (isReadOnly()) return send(res, 200, { ok: true, diagnostics: {}, global: [{ severity: "info", source: "build",
        message: "a Python PySD model isn't checked by the editor: Python PySD reports its problems when it runs" }] });
      return send(res, 200, checkModel());
    }
    if (p === "/api/expr/deps") { const ds = deps(json.expr); return send(res, 200, { deps: ds, unknown: unknownNames(json.expr, json.component) }); }
    if (p === "/api/fs/list") {
      const home = process.env.HOME ?? "/";
      const dir = path.resolve(url.searchParams.get("path") || home);
      if (!dir.startsWith(home)) return send(res, 403, { error: "only under the home folder" });
      const entries = fs.readdirSync(dir, { withFileTypes: true }).map((e) => ({ name: e.name, dir: e.isDirectory() }));
      return send(res, 200, { path: dir, entries });
    }
    if (p === "/api/functions") return send(res, 200, FUNCTIONS);
    if (p === "/api/theme") return send(res, 200, { theme: null });
    if (p === "/api/runs" && req.method === "POST") return send(res, 200, { id: fakeRun(json) });
    if (p === "/api/runs") return send(res, 200, runs.map((r) => ({ ...r, time: undefined, data: undefined })));
    const x = /^\/api\/runs\/([^/]+)\/export$/.exec(p);
    if (x) {
      const r = runs.find((y) => y.id === x[1]); if (!r || r.status !== "done") return send(res, 404, { error: "no finished run " + x[1] });
      const fmt = url.searchParams.get("format") ?? "csv";
      if (fmt === "parquet") return send(res, 501, { error: "mock engine: parquet export not implemented" });
      // the mock writes CSV for xlsx too (the engine writes a real workbook)
      res.writeHead(200, { "Content-Type": fmt === "csv" ? "text/csv" : "application/octet-stream",
        "Content-Disposition": `attachment; filename="${project.name}-${r.name.replace(/[^\w.-]+/g, "_")}.${fmt}"` });
      return res.end(fmt === "csv" && url.searchParams.get("layout") === "long" ? exportLongCsv(r) : exportCsv(r));
    }
    const cx = /^\/api\/runs\/([^/]+)\/cancel$/.exec(p);
    if (cx && req.method === "POST") {
      // (the mock stops a running run at once, as the engine does a queued one)
      const r = runs.find((y) => y.id === cx[1]); if (!r) return send(res, 404, { error: "no run" });
      if (r.status !== "queued" && r.status !== "running") return send(res, 409, { error: `run ${r.id} is ${r.status}: nothing to cancel` });
      r.status = "cancelled"; r.seconds = 0;
      emit("run", { type: "run", run: publicRun(r) });
      return send(res, 200, { status: "cancelled" });
    }
    const m = /^\/api\/runs\/([^/]+)(\/series)?$/.exec(p);
    if (m) {
      const r = runs.find((x) => x.id === m[1]); if (!r) return send(res, 404, { error: "no run" });
      if (req.method === "DELETE") { runs.splice(runs.indexOf(r), 1); return send(res, 200, { ok: true }); }
      if (m[2]) {
        if (r.status !== "done") return send(res, 409, { error: `run ${r.id} is ${r.status}` + (r.error ? `: ${r.error}` : "") });
        return send(res, 200, { time: r.time, series: Object.fromEntries(json.ids.filter((i) => r.data[i]).map((i) => [i, r.data[i]])) });
      }
      return send(res, 200, { ...publicRun(r), variables: Object.keys(r.data ?? {}).map((id) => {
        const v = varById(id); return { id, dims: v?.dims ?? [], elements: Object.keys(r.data[id]) }; }) });
    }
    if (p === "/api/project/new") {
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(json.name ?? "")) return send(res, 400, { error: `invalid model name ${JSON.stringify(json.name)}: use a Julia identifier` });
      replaceProject(emptyProject(json.name), by);
      return send(res, 200, project);
    }
    if (p === "/api/project/open" || p === "/api/project/import") {
      const file = json.path && projectFileFor(json.path);
      if (file) replaceProject(JSON.parse(fs.readFileSync(file, "utf8")), by);
      return send(res, 200, project);
    }
    send(res, 404, { error: `mock engine: ${p} not implemented` });
  } catch (e) {
    send(res, 400, { error: e.message });
  }
});
// PORT=0: any free port (tests); the line printed names the port it got
server.listen(Number(process.env.PORT ?? 8765), "127.0.0.1", () => console.log(`mock engine on http://127.0.0.1:${server.address().port}`));
