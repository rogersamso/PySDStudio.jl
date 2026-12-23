// A stand-in for the Julia engine, for UI development only: `node mock/engine.mjs [fixture.json]`.
// Implements the API of docs/design.md §5 roughly: project, ops (with patches), events,
// undo (snapshot), runs with made-up series, functions, expr/deps. Port $PORT (default 8765), no auth.
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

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
    case "moveToComponent": // canvas agent: ids kept (the mock doesn't re-prefix named components)
      for (const id of op.ids) { const v = varById(id); if (!v) throw new Error(`no ${id}`); v.component = op.component; pv(v); }
      break;
    case "deleteComponent": {
      const left = d.variables.filter((v) => v.component === op.id);
      if (left.length && !op.moveVariablesTo) throw new Error(`component ${op.id} is not empty`);
      for (const v of left) { v.component = op.moveVariablesTo; pv(v); }
      d.components = d.components.filter((c) => c.id !== op.id); (patch.components ??= {})[op.id] = null;
      if (L.regions[op.id]) { delete L.regions[op.id]; pl("regions", op.id, null); }
      break;
    }
    case "setDimension": d.dimensions = d.dimensions.filter((x) => x.name !== op.dimension.name).concat(op.dimension);
      (patch.dimensions ??= {})[op.dimension.name] = op.dimension; break;
    case "deleteDimension": d.dimensions = d.dimensions.filter((x) => x.name !== op.name); (patch.dimensions ??= {})[op.name] = null; break;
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

function fakeRun(body) {
  const id = "r" + (runs.length + 1);
  const t = project.doc.time;
  const n = Math.round((t.stop - t.start) / t.saveat) + 1;
  const run = { id, name: body.name ?? `Run ${runs.length + 1}`, status: "done", createdAt: new Date().toISOString(),
    params: body.params ?? {}, seconds: 0.1 };
  run.time = Array.from({ length: n }, (_, i) => t.start + i * t.saveat);
  run.data = {};
  project.doc.variables.forEach((v, k) => {
    const elems = v.dims.length ? project.doc.dimensions.find((d) => d.name === v.dims[0])?.elements ?? [""] : [""];
    run.data[v.id] = Object.fromEntries(elems.map((e, j) => [e, run.time.map((x) =>
      v.kind === "parameter" ? Number(body.params?.[v.id] ?? v.value) || 1 : 70 + (110 + 10 * j) * Math.exp(-x / (5 + k)))]));
  });
  runs.push(run);
  emit("run", { type: "run", run: { ...run, time: undefined, data: undefined } });
  return id;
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
    if (p === "/api/project/save") return send(res, 200, { path: "/tmp/mock", files: [] });
    if (p === "/api/check") return send(res, 200, { ok: true, diagnostics: {}, global: [] });
    if (p === "/api/expr/deps") { const ds = deps(json.expr); return send(res, 200, { deps: ds, unknown: [] }); }
    if (p === "/api/functions") return send(res, 200, FUNCTIONS);
    if (p === "/api/runs" && req.method === "POST") return send(res, 200, { id: fakeRun(json) });
    if (p === "/api/runs") return send(res, 200, runs.map((r) => ({ ...r, time: undefined, data: undefined })));
    const m = /^\/api\/runs\/([^/]+)(\/series)?$/.exec(p);
    if (m) {
      const r = runs.find((x) => x.id === m[1]); if (!r) return send(res, 404, { error: "no run" });
      if (req.method === "DELETE") { runs.splice(runs.indexOf(r), 1); return send(res, 200, { ok: true }); }
      if (m[2]) return send(res, 200, { time: r.time, series: Object.fromEntries(json.ids.map((i) => [i, r.data[i]])) });
      return send(res, 200, { ...r, time: undefined, data: undefined, variables: project.doc.variables.map((v) => ({ id: v.id, dims: v.dims, elements: Object.keys(r.data[v.id] ?? {}) })) });
    }
    if (p === "/api/project/open" || p === "/api/project/new" || p === "/api/project/import") return send(res, 200, project);
    send(res, 404, { error: `mock engine: ${p} not implemented` });
  } catch (e) {
    send(res, 400, { error: e.message });
  }
}).listen(Number(process.env.PORT ?? 8765), "127.0.0.1", () => console.log(`mock engine on http://127.0.0.1:${process.env.PORT ?? 8765}`));
