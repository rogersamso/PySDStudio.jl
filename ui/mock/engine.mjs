// A stand-in for the Julia engine, for UI development only: `node mock/engine.mjs [fixture.json]`.
// Implements the API of docs/design.md §5 roughly: project, ops (with patches), events,
// undo (snapshot), runs, functions, expr/deps. Port $PORT (default 8765), no auth.
// Runs: scalar variables are simulated (sim.mjs, Euler); arrayed ones get made-up series.
// A run goes queued → running → done/error with `run` events, $MOCK_RUN_MS apart (default 300).
// An unknown name in an equation makes the run fail (like the engine), so error UIs can be tried.
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { simulate, SimError } from "./sim.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const fixture = process.argv[2] ?? path.join(here, "../../test/fixtures/teacup.project.json");
let project = JSON.parse(fs.readFileSync(fixture, "utf8"));
const undo = [], redo = [];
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
      Object.assign(v, op.set); recompute(v); pv(v); break;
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
    case "updateComponent": { const c = d.components.find((c) => c.id === op.id); Object.assign(c, op.set); (patch.components ??= {})[c.id] = c; break; }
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
    default: throw new Error(`mock engine: ${op.op} not implemented`);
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
let runCounter = 0;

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

function fakeRun(body) {
  const id = "r" + ++runCounter;
  const doc = clone(project.doc);
  if (body.time) Object.assign(doc.time, body.time);
  const run = { id, name: body.name ?? `Run ${runCounter}`, status: "queued", createdAt: new Date().toISOString(),
    params: body.params ?? {} };
  runs.push(run);
  emit("run", { type: "run", run: publicRun(run) });
  const t0 = Date.now();
  setTimeout(() => {
    if (!runs.includes(run)) return;
    run.status = "running";
    emit("run", { type: "run", run: publicRun(run) });
    setTimeout(() => {
      if (!runs.includes(run)) return;
      try { computeRun(run, body, doc); run.status = "done"; }
      catch (e) { run.status = "error"; run.error = e.message; run.time = []; run.data = {}; }
      run.seconds = (Date.now() - t0) / 1000;
      emit("run", { type: "run", run: publicRun(run) });
    }, RUN_MS);
  }, Math.min(50, RUN_MS));
  return id;
}

function unknownNames(v) {
  const known = names();
  const out = new Set();
  for (const e of [v.equation, v.value, v.rate, v.initialValue, ...(v.parts ?? []).map((p) => p.equation)]) {
    if (!e) continue;
    const s = String(e).replace(/u"[^"]*"/g, "").replace(/\w+\s*=(?!=)/g, " ");
    for (const m of s.matchAll(/(?<![\w.\u00C0-\uFFFF"])[A-Za-z_\u00C0-\uFFFF][\w\u00C0-\uFFFF.]*/g)) {
      const w = m[0];
      if (/^\s*\(/.test(s.slice(m.index + w.length))) continue;     // a function call
      if (!known.has(w) && !["t", "t₀", "π", "pi", "Inf", "NaN", "true", "false", "I"].includes(w)) out.add(w);
    }
  }
  return [...out];
}

function checkModel() {
  const diagnostics = {};
  for (const v of project.doc.variables) {
    const ds = unknownNames(v).map((w) => ({ severity: "error", message: `unknown name \`${w}\``, source: "parse" }));
    if (v.kind === "stock" && !v.initialValue) ds.push({ severity: "error", message: "stock without an initial value", source: "build" });
    if ((v.kind === "flow" || v.kind === "auxiliary") && !v.equation) ds.push({ severity: "error", message: "no equation", source: "build" });
    if (ds.length) diagnostics[v.id] = ds;
  }
  return { ok: Object.keys(diagnostics).length === 0, diagnostics, global: [] };
}

function emptyProject(name) {
  const cid = `${name}_view`;
  return { format: "pysdstudio/1", name, path: null, version: project.version + 1, dirty: false,
    doc: { time: { start: 0, stop: 100, dt: 0.25, saveat: 1, unit: "yr" }, numerics: "julia", dimensions: [], units: [],
      inputs: [], components: [{ id: cid, name: null, title: name, metadata: {} }], variables: [], code: [] },
    layout: { format: "pysdstudio-layout/1", nodes: {}, flows: {}, clouds: {}, regions: {}, links: {}, lenses: [], stories: [] } };
}

function exportCsv(r) {
  const cols = [];
  for (const [id, els] of Object.entries(r.data)) for (const e of Object.keys(els)) cols.push([e ? `${id}[${e}]` : id, els[e]]);
  const lines = [["time", ...cols.map((c) => c[0])].join(",")];
  r.time.forEach((t, i) => lines.push([t, ...cols.map((c) => c[1][i] ?? "")].join(",")));
  return lines.join("\n") + "\n";
}

const FUNCTIONS = [
  ["ifelse", "ifelse(c, a, b)", "IF THEN ELSE", "logic"], ["smooth", "smooth(x, τ; order = 1, init)", "SMOOTH", "memory"],
  ["delay", "delay(x, τ; order = 1, init)", "DELAY1", "memory"], ["trend", "trend(x, τ; init)", "TREND", "memory"],
  ["sample_if_true", "sample_if_true(c, x; init)", "SAMPLE IF TRUE", "memory"], ["piecewise_linear", "piecewise_linear(x1 => y1, …)", "lookup", "lookup"],
  ["sum_over", "sum_over(x, dim)", "SUM", "arrays"], ["min", "min(a, b)", "MIN", "math"], ["max", "max(a, b)", "MAX", "math"],
  ["exp", "exp(x)", "EXP", "math"], ["log", "log(x)", "LN", "math"],
].map(([name, signature, vensim, category]) => ({ name, signature, vensim, category, doc: signature }));

http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://x");
  let body = "";
  for await (const c of req) body += c;
  const json = body ? JSON.parse(body) : {};
  const p = url.pathname, by = req.headers["x-client"] ?? "?";
  try {
    if (p === "/api/health") return send(res, 200, { ok: true, version: "mock", pysd: "mock" });
    if (p === "/api/project") return send(res, 200, project);
    if (p === "/api/events") {
      res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache", Connection: "keep-alive" });
      res.write(": hi\n\n"); clients.add(res); req.on("close", () => clients.delete(res)); return;
    }
    if (p === "/api/ops") {
      const before = clone(project), patch = {};
      try { for (const op of json.ops) apply(op, patch); } catch (e) { project = before; throw e; }
      undo.push(before); redo.length = 0;
      project.version += 1; project.dirty = true; patch.dirty = true;
      emit("ops", { type: "ops", ops: json.ops, version: project.version, by, patch });
      return send(res, 200, { version: project.version, applied: json.ops, patch });
    }
    if (p === "/api/undo" || p === "/api/redo") {
      const [from, to] = p === "/api/undo" ? [undo, redo] : [redo, undo];
      if (from.length) { to.push(clone(project)); const v = project.version + 1; project = from.pop(); project.version = v;
        emit("project", { type: "project", project }); }
      return send(res, 200, { version: project.version });
    }
    if (p === "/api/project/code") return send(res, 200, { files: { [`${project.name}.jl`]: "# mock engine: no code generation" } });
    if (p === "/api/project/save") {
      project.path = json.path ?? project.path ?? `/tmp/mock/${project.name}`; project.dirty = false;
      return send(res, 200, { path: project.path, files: [`${project.name}.jl`, `${project.name}.studio.json`] });
    }
    if (p === "/api/check") return send(res, 200, checkModel());
    if (p === "/api/expr/deps") { const ds = deps(json.expr); return send(res, 200, { deps: ds, unknown: [] }); }
    if (p === "/api/functions") return send(res, 200, FUNCTIONS);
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
      return res.end(exportCsv(r));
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
      project = emptyProject(json.name); undo.length = 0; redo.length = 0;
      emit("project", { type: "project", project });
      return send(res, 200, project);
    }
    if (p === "/api/project/open" || p === "/api/project/import") {
      if (json.path && fs.existsSync(json.path) && json.path.endsWith(".project.json")) {
        project = { ...JSON.parse(fs.readFileSync(json.path, "utf8")), version: project.version + 1 };
        emit("project", { type: "project", project });
      }
      return send(res, 200, project);
    }
    send(res, 404, { error: `mock engine: ${p} not implemented` });
  } catch (e) {
    send(res, 400, { error: e.message });
  }
}).listen(Number(process.env.PORT ?? 8765), "127.0.0.1", () => console.log(`mock engine on http://127.0.0.1:${process.env.PORT ?? 8765}`));
