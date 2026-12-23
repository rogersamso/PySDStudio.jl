// Generates large test projects for the canvas (performance, auto-layout, arrays):
//   node mock/gen-fixtures.mjs
// writes test/fixtures/synthetic-2000.project.json (2,000 variables, 15 components, no layout:
// the UI lays it out) and test/fixtures/arrays.project.json (a translated-model-like project:
// one component, imported views as regions with sketch positions, arrays, memory operators), and
// test/fixtures/modules-2000.project.json (8 modules, 20 submodules, 80 components, no layout).
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const outDir = path.join(here, "../../test/fixtures");

function rng(seed) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}

const emptyLayout = () => ({
  format: "pysdstudio-layout/1", nodes: {}, flows: {}, clouds: {}, regions: {}, links: {}, lenses: [], stories: [],
});

function project(name, doc, layout) {
  return { format: "pysdstudio/1", name, path: null, version: 0, dirty: false, doc, layout };
}

function finish(vars) {
  // deps from expressions (as the engine would compute them)
  const ids = new Set(vars.map((v) => v.id));
  for (const v of vars) {
    const text = [v.equation, v.value, v.rate, v.initialValue, ...(v.inflows ?? []), ...(v.outflows ?? [])].join(" ");
    v.deps = [...new Set((text.match(/[A-Za-z_][\w.]*/g) ?? []).filter((w) => ids.has(w) && w !== v.id))];
  }
  return vars;
}

// ---- synthetic: 2,000 variables in 15 components -----------------------------------------
function synthetic() {
  const r = rng(42);
  const pick = (xs) => xs[Math.floor(r() * xs.length)];
  const sectors = ["population", "economy", "energy", "food", "water", "land", "climate", "materials",
    "health", "education", "transport", "housing", "finance", "industry", "services"];
  const components = sectors.map((s) => ({ id: `${s}_view`, name: null, title: s[0].toUpperCase() + s.slice(1), metadata: {} }));
  const vars = [];
  const bySector = new Map();
  const total = 2000;
  const per = Math.floor(total / sectors.length);
  sectors.forEach((s, si) => {
    const n = si === sectors.length - 1 ? total - per * (sectors.length - 1) : per;
    const comp = components[si].id;
    const local = [];
    const mk = (kind, extra) => {
      const id = `${s}_${kind}_${local.filter((v) => v.kind === kind).length + 1}`;
      const v = { id, name: id, component: comp, kind, dims: [], unit: "", ...extra };
      local.push(v);
      return v;
    };
    const nStocks = Math.round(n * 0.09), nFlows = Math.round(n * 0.13), nParams = Math.round(n * 0.22);
    const nLookups = 3, nData = 2, nInit = 2;
    const stocks = Array.from({ length: nStocks }, () => mk("stock", { initialValue: "0", inflows: [], outflows: [], unit: "unit" }));
    const params = Array.from({ length: nParams }, () => mk("parameter", { value: String(Math.round(r() * 100) / 10) }));
    const lookups = Array.from({ length: nLookups }, () => mk("lookup", { value: "piecewise_linear(0 => 0, 1 => 0.5, 2 => 1)" }));
    const data = Array.from({ length: nData }, () => mk("data", { value: "1.0" }));
    const flows = [];
    for (let i = 0; i < nFlows; i++) {
      const f = mk("flow", { equation: "0", unit: "unit/yr" });
      flows.push(f);
      // chain stocks: flow i drains stock i-ish and fills stock i+1-ish; some open ends (clouds)
      const a = stocks[i % stocks.length], b = stocks[(i + 1) % stocks.length];
      if (r() < 0.8) a.outflows.push(f.id);
      if (r() < 0.8 && b !== a) b.inflows.push(f.id);
    }
    const nAux = n - local.length - nInit;
    const auxs = [];
    for (let i = 0; i < nAux; i++) {
      const pool = [...stocks, ...params, ...auxs.slice(-12), ...lookups, ...data];
      const k = 1 + Math.floor(r() * 3);
      const terms = Array.from({ length: k }, () => pick(pool).id);
      const a = mk("auxiliary", { equation: terms.join(" * ") });
      if (r() < 0.05) { a.equation = `smooth(${terms[0]}, 2)`; a.extra = { operators: ["smooth"] }; }
      if (r() < 0.03) { a.equation = `delay(${terms[0]}, 3)`; a.extra = { operators: ["delay"] }; }
      auxs.push(a);
    }
    for (let i = 0; i < nInit; i++) mk("initial", { equation: `${pick(stocks).id} * 2` });
    for (const f of flows) {
      const src = stocks.find((s2) => s2.outflows.includes(f.id));
      const terms = [src?.id ?? pick(params).id, pick([...params, ...auxs]).id];
      f.equation = terms.join(" * ");
    }
    bySector.set(s, local);
    vars.push(...local);
  });
  // cross-sector links: ~8% of auxiliaries read a variable of another sector
  const all = vars.filter((v) => v.kind === "auxiliary" || v.kind === "stock");
  for (const v of vars) {
    if (v.kind !== "auxiliary" || r() > 0.08) continue;
    const other = all[Math.floor(r() * all.length)];
    if (other.component !== v.component) v.equation += ` + ${other.id}`;
  }
  // a couple of errors and warnings
  vars[17].diagnostics = [{ severity: "error", message: "UndefVarError: `gdp_old` not defined", source: "build" }];
  vars[230].diagnostics = [{ severity: "warning", message: "units: yr vs 1/yr", source: "units" }];
  const doc = {
    time: { start: 0, stop: 100, dt: 0.25, saveat: 1, unit: "yr" }, numerics: "julia",
    dimensions: [], units: [], inputs: [], components, variables: finish(vars), code: [],
  };
  return project("synthetic", doc, emptyLayout());
}

// ---- translated-model-like: views, arrays, sketch positions ------------------------------------
function arrays() {
  const r = rng(7);
  const dims = [
    { name: "region", elements: ["north", "south", "east", "west"] },
    { name: "age", elements: ["young", "adult", "old"] },
    { name: "fuel", elements: ["coal", "oil", "gas", "renewables"] },
  ];
  const views = ["Population", "Economy", "Energy", "Emissions", "Policies"];
  const comp = { id: "model", name: null, title: "Model", metadata: {} };
  const vars = [];
  const layout = emptyLayout();
  const cols = 3;
  views.forEach((view, vi) => {
    const key = `view:${view}`;
    const ox = (vi % cols) * 1500, oy = Math.floor(vi / cols) * 1000;
    layout.regions[key] = { x: ox, y: oy, w: 1300, h: 820, title: view };
    const pre = view.toLowerCase();
    const local = [];
    const place = (v, x, y) => { layout.nodes[v.id] = { x: ox + x, y: oy + y, region: key }; };
    const mk = (kind, name, extra) => {
      const v = { id: `${pre}_${name}`, name: `${pre}_${name}`, component: comp.id, kind, dims: [], unit: "", ...extra };
      local.push(v); vars.push(v); return v;
    };
    const d = view === "Population" ? ["region", "age"] : view === "Energy" ? ["region", "fuel"] : ["region"];
    // a chain of 4 stocks with flows between, arrayed
    const stocks = [];
    for (let i = 0; i < 4; i++) {
      const s = mk("stock", `stock_${i + 1}`, { dims: d, initialValue: "1", inflows: [], outflows: [] });
      place(s, 200 + i * 300, 260);
      stocks.push(s);
    }
    for (let i = 0; i <= 4; i++) {
      const f = mk("flow", `flow_${i + 1}`, { dims: d, equation: "0" });
      const x = 50 + i * 300;
      place(f, x, 260);
      layout.flows[f.id] = { points: [{ x: ox + x - 80, y: oy + 260 }, { x: ox + x + 80, y: oy + 260 }] };
      if (i > 0) stocks[i - 1].outflows.push(f.id); else layout.clouds[`${f.id}:source`] = { x: ox + x - 90, y: oy + 260 };
      if (i < 4) stocks[i].inflows.push(f.id); else layout.clouds[`${f.id}:sink`] = { x: ox + x + 90, y: oy + 260 };
      f.equation = `${i > 0 ? stocks[i - 1].id : "1"} * ${pre}_rate_${i + 1}`;
    }
    for (let i = 0; i <= 4; i++) {
      const p = mk("parameter", `rate_${i + 1}`, { value: String((i + 1) / 10), dims: r() < 0.4 ? ["region"] : [] });
      place(p, 60 + i * 300, 420);
    }
    const lk = mk("lookup", "effect_table", { value: "piecewise_linear(0 => 1, 1 => 0.6, 2 => 0.2)" });
    place(lk, 160, 560);
    const dt = mk("data", "historic_series", { value: "[1, 2, 3, 4]", dims: ["region"] });
    place(dt, 420, 560);
    const ini = mk("initial", "initial_total", { equation: `${stocks[0].id} * 4` });
    place(ini, 700, 560);
    for (let i = 0; i < 10; i++) {
      const a = mk("auxiliary", `indicator_${i + 1}`, {
        equation: `${stocks[i % 4].id} * ${lk.id}`,
        dims: i % 3 === 0 ? ["region"] : [],
      });
      if (i === 2) { a.equation = `smooth(${stocks[1].id}, 5)`; a.extra = { operators: ["smooth"] }; }
      if (i === 5) { a.equation = `delay(${stocks[2].id}, 2; order = 3)`; a.extra = { operators: ["delay"] }; }
      if (i === 7) { a.equation = `trend(${stocks[3].id}, 4)`; a.extra = { operators: ["trend"] }; }
      place(a, 120 + (i % 5) * 240, i < 5 ? 110 : 700);
    }
    // a few variables with no sketch position (the UI places them near their dependencies)
    for (let i = 0; i < 3; i++) mk("auxiliary", `unplaced_${i + 1}`, { equation: `${stocks[i].id} + ${pre}_indicator_${i + 1}` });
  });
  // cross-view links
  const byView = (v) => v.id.split("_")[0];
  const aux = vars.filter((v) => v.kind === "auxiliary");
  for (let i = 0; i < 25; i++) {
    const a = aux[Math.floor(r() * aux.length)], b = vars.filter((v) => v.kind === "stock")[Math.floor(r() * 20)];
    if (byView(a) !== byView(b)) a.equation += ` + ${b.id}`;
  }
  vars.find((v) => v.id === "economy_indicator_4").diagnostics = [{ severity: "error", message: "MethodError: no method matching +(::Vector, ::Matrix)", source: "build" }];
  const doc = {
    time: { start: 1990, stop: 2100, dt: 0.25, saveat: 1, unit: "yr" }, numerics: "julia",
    dimensions: dims, units: [], inputs: [], components: [comp], variables: finish(vars), code: [],
  };
  return project("arrays", doc, layout);
}

// ---- modules: 8 modules → ~20 submodules → 80 components, 2,000 variables, no layout ----------
function modules() {
  const r = rng(99);
  const pick = (xs) => xs[Math.floor(r() * xs.length)];
  const tree = {
    Climate: ["Carbon cycle", "Temperature", "Sea level"], Energy: ["Supply", "Demand", "Prices"],
    Economy: ["Production", "Labour"], Population: ["Demography", "Health"], Land: ["Agriculture", "Forests"],
    Water: ["Resources", "Use", "Quality"], Materials: ["Mining", "Recycling"], Society: ["Education", "Wellbeing", "Policy"],
  };
  const components = [];
  for (const [mod, subs] of Object.entries(tree)) for (const sub of subs) {
    const n = 80 / 20;
    for (let i = 0; i < n; i++) {
      const id = `${mod}_${sub}_${i + 1}`.toLowerCase().replace(/[^a-z0-9]+/g, "_");
      components.push({ id, name: null, title: `${sub} ${i + 1}`, group: `${mod}/${sub}`, metadata: {} });
    }
  }
  const vars = [];
  const per = Math.floor(2000 / components.length);
  const byComp = new Map();
  components.forEach((c, ci) => {
    const n = ci === components.length - 1 ? 2000 - per * (components.length - 1) : per;
    const local = [];
    const mk = (kind, extra) => {
      const id = `${c.id}_${kind}_${local.filter((v) => v.kind === kind).length + 1}`;
      const v = { id, name: id, component: c.id, kind, dims: [], unit: "", ...extra };
      local.push(v); return v;
    };
    const stocks = Array.from({ length: 2 }, () => mk("stock", { initialValue: String(Math.round(r() * 100)), inflows: [], outflows: [], unit: "unit" }));
    const params = Array.from({ length: 5 }, () => mk("parameter", { value: String(Math.round(r() * 50) / 100) }));
    const flows = Array.from({ length: 3 }, (_, i) => {
      const f = mk("flow", { equation: "0", unit: "unit/yr" });
      const a = stocks[i % 2], b = stocks[(i + 1) % 2];
      if (i < 2) a.outflows.push(f.id); else b.inflows.push(f.id);
      if (i === 0) b.inflows.push(f.id);
      return f;
    });
    const auxs = [];
    while (local.length < n) {
      const pool = [...stocks, ...params, ...auxs.slice(-6)];
      const a = mk("auxiliary", { equation: Array.from({ length: 1 + Math.floor(r() * 2) }, () => pick(pool).id).join(" * ") });
      if (r() < 0.05) { a.equation = `smooth(${pick(stocks).id}, 2)`; a.extra = { operators: ["smooth"] }; }
      auxs.push(a);
    }
    flows.forEach((f, i) => { f.equation = `${stocks[i % 2].id} * ${pick(params).id}`; });
    byComp.set(c.id, { auxs, stocks });
    vars.push(...local);
  });
  // links between components: mostly inside the submodule, some inside the module, a few across
  for (const c of components) {
    const { auxs } = byComp.get(c.id);
    for (let k = 0; k < 3; k++) {
      const roll = r();
      const same = components.filter((d) => d !== c && (roll < 0.6 ? d.group === c.group : roll < 0.9 ? d.group.split("/")[0] === c.group.split("/")[0] : true));
      const d = pick(same.length ? same : components);
      pick(auxs).equation += ` + ${pick(byComp.get(d.id).stocks).id}`;
    }
  }
  const doc = {
    time: { start: 0, stop: 50, dt: 0.5, saveat: 1, unit: "yr" }, numerics: "julia",
    dimensions: [], units: [], inputs: [], components, variables: finish(vars), code: [],
  };
  return project("modules", doc, emptyLayout());
}

fs.writeFileSync(path.join(outDir, "modules-2000.project.json"), JSON.stringify(modules()));
// ---- real components: a supply chain of named sets talking through inputs and outputs ---------
function components() {
  const stages = ["retailer", "wholesaler", "factory"];
  const comps = stages.map((s) => ({ id: s, name: s, title: s[0].toUpperCase() + s.slice(1), group: "Supply chain", metadata: {} }));
  const vars = [];
  const v = (c, name, kind, extra) => { const x = { id: `${c}.${name}`, name, component: c, kind, dims: [], unit: "", ...extra }; vars.push(x); return x; };
  stages.forEach((s, i) => {
    v(s, "inventory", "stock", { initialValue: "100", inflows: [`${s}.receiving`], outflows: [`${s}.shipping`], unit: "units" });
    v(s, "receiving", "flow", { equation: `${s}.shipments_in`, unit: "units/wk" });
    v(s, "shipping", "flow", { equation: `min(${s}.orders_in, ${s}.inventory)`, unit: "units/wk" });
    v(s, "orders_in", "auxiliary", { input: true, inputDefault: "10", equation: i === 0 ? "10" : `${stages[i - 1]}.orders_out` });
    v(s, "shipments_in", "auxiliary", { input: true, inputDefault: "10", equation: i === stages.length - 1 ? `${s}.production` : `${stages[i + 1]}.shipments_out` });
    v(s, "orders_out", "auxiliary", { output: true, equation: `${s}.orders_in + (${s}.target - ${s}.inventory) / ${s}.adjustment_time` });
    v(s, "shipments_out", "auxiliary", { output: true, equation: `${s}.shipping` });
    v(s, "target", "parameter", { value: "100", unit: "units" });
    v(s, "adjustment_time", "parameter", { value: "4", unit: "wk" });
    if (i === stages.length - 1) v(s, "production", "auxiliary", { equation: `smooth(${s}.orders_out, 3)`, extra: { operators: ["smooth"] } });
  });
  const doc = {
    time: { start: 0, stop: 52, dt: 0.25, saveat: 1, unit: "wk" }, numerics: "julia",
    dimensions: [], units: [], inputs: [], components: comps, variables: finish(vars), code: [],
  };
  return project("supply_chain", doc, emptyLayout());
}

fs.writeFileSync(path.join(outDir, "components.project.json"), JSON.stringify(components(), null, 1));
fs.writeFileSync(path.join(outDir, "synthetic-2000.project.json"), JSON.stringify(synthetic()));
fs.writeFileSync(path.join(outDir, "arrays.project.json"), JSON.stringify(arrays(), null, 1));
console.log("wrote synthetic-2000, modules-2000, components and arrays fixtures in", outDir);
