// A tiny Euler simulator for the mock engine, so runs show the model's real behaviour
// (scalar models: prey/predator, teacup...). It translates the DSL's Julia expressions
// to JavaScript for the common subset: arithmetic, ^, ifelse, min/max/exp/log/abs/sqrt,
// x(t₀), smooth/delay/trend (memoryless approximations), piecewise_linear lookups,
// step/ramp/pulse. Arrayed variables are not simulated (the caller fakes them).
//
// simulate(doc, params) → { time, data: {id: {"": number[]}}, skipped: string[] }
// Throws SimError with a Julia-like message for unknown names (like the engine would).

export class SimError extends Error {}

const FUNCS = {
  ifelse: (c, a, b) => (c ? a : b),
  min: Math.min, max: Math.max, exp: Math.exp, log: Math.log, log10: Math.log10, abs: Math.abs,
  sqrt: Math.sqrt, sin: Math.sin, cos: Math.cos, tan: Math.tan, floor: Math.floor, ceil: Math.ceil,
  round: Math.round, sign: Math.sign, tanh: Math.tanh, atan: Math.atan,
  // memory operators: memoryless approximations (good enough for a mock)
  smooth: (x) => x, smooth3: (x) => x, delay: (x) => x, delay3: (x) => x, trend: () => 0,
  integer: Math.trunc, zidz: (a, b) => (b === 0 ? 0 : a / b), xidz: (a, b, x) => (b === 0 ? x : a / b),
  piecewise_linear: (...pts) => {
    const xs = [], ys = [];
    for (let i = 0; i + 1 < pts.length; i += 2) { xs.push(pts[i]); ys.push(pts[i + 1]); }
    const f = (x) => {
      if (x <= xs[0]) return ys[0];
      for (let i = 1; i < xs.length; i++) {
        if (x <= xs[i]) return ys[i - 1] + ((ys[i] - ys[i - 1]) * (x - xs[i - 1])) / (xs[i] - xs[i - 1]);
      }
      return ys[ys.length - 1];
    };
    f.isLookup = true;
    return f;
  },
};
const CONSTS = { π: Math.PI, pi: Math.PI, Inf: Infinity, true: true, false: false, NaN: NaN };
const TIME_FUNCS = new Set(["step", "ramp", "pulse"]);

function translate(expr, ids) {
  if (expr == null || String(expr).trim() === "") throw new SimError("empty equation");
  let s = String(expr);
  s = s.replace(/u"[^"]*"/g, "1");                    // units literals
  s = s.replace(/=>/g, ",");                          // lookup pairs
  s = s.replace(/\^/g, "**").replace(/÷/g, "/").replace(/≤/g, "<=").replace(/≥/g, ">=").replace(/≠/g, "!=");
  s = s.replace(/;/g, ",");                           // keyword args become positional (ignored)
  s = s.replace(/,\s*[A-Za-z_]\w*\s*=(?!=)/g, ",");     // drop keyword names: `order = 1` → `1`
  // x(t₀) → initial value of x
  s = s.replace(/([A-Za-z_À-￿][\wÀ-￿.]*)\(\s*t₀\s*\)/g, (_, id) => `I(${JSON.stringify(id)})`);
  const unknown = [];
  s = s.replace(/(?<![\wÀ-￿."])[A-Za-z_À-￿][\wÀ-￿.]*/g, (w) => {
    if (w === "I") return w;
    if (ids.has(w)) return `V(${JSON.stringify(w)})`;
    if (w === "t") return "t";
    if (w in FUNCS) return `F.${w}`;
    if (TIME_FUNCS.has(w)) return `T.${w}`;
    if (w in CONSTS) return `C[${JSON.stringify(w)}]`;
    unknown.push(w);
    return w;
  });
  return { js: s, unknown };
}

/** Run the model. `params` overrides parameter values by id. */
export function simulate(doc, params = {}) {
  const vars = doc.variables;
  const ids = new Set(vars.map((v) => v.id));
  const byId = new Map(vars.map((v) => [v.id, v]));
  const timeNum = (x) => {
    if (typeof x === "number") return x;
    const v = byId.get(x);
    const n = Number(v?.value ?? x);
    if (!Number.isFinite(n)) throw new SimError(`time setting ${x} is not a number`);
    return n;
  };
  const t0 = timeNum(doc.time.start), tf = timeNum(doc.time.stop);
  const dt = timeNum(doc.time.dt), saveat = timeNum(doc.time.saveat) || dt;

  const skipped = vars.filter((v) => v.dims.length).map((v) => v.id);
  const sim = vars.filter((v) => !v.dims.length);
  const compiled = new Map();
  const undefs = new Set();
  const compile = (key, expr) => {
    const { js, unknown } = translate(expr, ids);
    unknown.forEach((u) => undefs.add(u));
    try {
      compiled.set(key, new Function("V", "I", "F", "T", "C", "t", `"use strict"; return (${js});`));
    } catch (e) {
      throw new SimError(`cannot parse \`${expr}\`: ${e.message}`);
    }
  };
  for (const v of sim) {
    if (v.kind === "stock") {
      compile(v.id + "#init", v.initialValue ?? "0");
      if (!(v.inflows?.length || v.outflows?.length) && v.rate) compile(v.id + "#rate", v.rate);
    } else if (v.kind === "parameter" || v.kind === "lookup" || v.kind === "data") {
      if (!(v.id in params)) compile(v.id, v.value ?? v.equation ?? "0");
    } else {
      compile(v.id, v.equation ?? v.value ?? "0");
    }
  }
  if (undefs.size) {
    const u = [...undefs][0];
    throw new SimError(`UndefVarError: \`${u}\` not defined (used in an equation; check the name or add the variable)`);
  }

  const state = new Map();
  const init = new Map();
  let cache = new Map();
  let t = t0;
  const T = {
    step: (h, at) => (t >= at ? h : 0),
    ramp: (slope, start, end = Infinity) => slope * (Math.min(t, end) - Math.min(t, start)) * (t > start ? 1 : 0),
    pulse: (start, width) => (t >= start && t < start + width ? 1 : 0),
  };
  const stack = new Set();
  const V = (id) => {
    if (cache.has(id)) return cache.get(id);
    const v = byId.get(id);
    if (!v) throw new SimError(`UndefVarError: \`${id}\` not defined`);
    if (v.dims.length) throw new SimError(`${id} is arrayed`);
    let val;
    if (v.kind === "stock") val = state.has(id) ? state.get(id) : I(id);
    else if (id in params) val = Number(params[id]);
    else {
      if (stack.has(id)) throw new SimError(`algebraic loop through ${id}`);
      stack.add(id);
      try { val = compiled.get(id)(V, I, FUNCS, T, CONSTS, t); } finally { stack.delete(id); }
    }
    cache.set(id, val);
    return val;
  };
  const I = (id) => {
    if (init.has(id)) return init.get(id);
    const v = byId.get(id);
    let val;
    if (v?.kind === "stock") {
      const k = id + "#init";
      if (stack.has(k)) throw new SimError(`initial-value loop through ${id}`);
      stack.add(k);
      try { val = compiled.get(k)(V, I, FUNCS, T, CONSTS, t0); } finally { stack.delete(k); }
    } else val = V(id);
    init.set(id, val);
    return val;
  };
  const rate = (v) => {
    if (v.inflows?.length || v.outflows?.length) {
      let r = 0;
      for (const f of v.inflows ?? []) r += V(f);
      for (const f of v.outflows ?? []) r -= V(f);
      return r;
    }
    return v.rate ? compiled.get(v.id + "#rate")(V, I, FUNCS, T, CONSTS, t) : 0;
  };

  const stocks = sim.filter((v) => v.kind === "stock");
  for (const s of stocks) state.set(s.id, I(s.id));
  const time = [];
  const data = Object.fromEntries(sim.map((v) => [v.id, { "": [] }]));
  const steps = Math.round((tf - t0) / dt);
  const every = Math.max(1, Math.round(saveat / dt));
  for (let i = 0; i <= steps; i++) {
    t = t0 + i * dt;
    cache = new Map();
    if (i % every === 0 || i === steps) {
      time.push(t);
      for (const v of sim) {
        let x = V(v.id);
        if (typeof x === "function") x = NaN;           // a lookup itself has no value
        data[v.id][""].push(typeof x === "boolean" ? Number(x) : x);
      }
    }
    if (i === steps) break;
    const rates = stocks.map((s) => rate(s));
    stocks.forEach((s, k) => {
      let x = state.get(s.id) + dt * rates[k];
      if (s.nonnegative && x < 0) x = 0;
      state.set(s.id, x);
    });
  }
  return { time, data, skipped };
}
