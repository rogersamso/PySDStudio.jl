// The mock engine's copy and paste (the engine's src/paste.jl, roughly): POST /api/fragment and the
// `paste` operation. Names are made free as the engine does ("x" → "x_2"); references are rewritten
// with a regular expression instead of the syntax tree.

const FORMAT = "pysdstudio-fragment/1";
const clone = (x) => JSON.parse(JSON.stringify(x));
const esc = (s) => s.replace(/[\\^$.|?*+()[\]{}]/g, "\\$&");

export function freeName(name, taken) {
  if (!taken.has(name)) return name;
  const m = /^(.*?)_(\d+)$/.exec(name);
  let [base, n] = m ? [m[1], Number(m[2]) + 1] : [name, 2];
  while (taken.has(`${base}_${n}`)) n++;
  return `${base}_${n}`;
}

function freeTitle(title, taken) {
  if (!taken.has(title)) return title;
  const m = /^(.*?) (\d+)$/.exec(title);
  let [base, n] = m ? [m[1], Number(m[2]) + 1] : [title, 2];
  while (taken.has(`${base} ${n}`)) n++;
  return `${base} ${n}`;
}

const regionOf = (p, v) => p.layout.nodes[v.id]?.region ?? v.component;

export function fragment(p, ids) {
  const take = [], whole = [];
  const comps = new Set(p.doc.components.map((c) => c.id));
  for (const id of ids) {
    if (typeof id !== "string") throw new Error("ids are strings");
    if (id.startsWith("region:")) {
      const key = id.slice(7);
      if (comps.has(key) && !whole.includes(key)) whole.push(key);
      for (const v of p.doc.variables) if (regionOf(p, v) === key || (comps.has(key) && v.component === key)) take.push(v.id);
    } else {
      if (!p.doc.variables.some((v) => v.id === id)) throw new Error(`no variable ${id}`);
      take.push(id);
    }
  }
  const inside = new Set(take);
  const vars = [...inside].map((id) => {
    const { deps: _d, diagnostics: _g, ...v } = clone(p.doc.variables.find((x) => x.id === id));
    if (v.kind === "stock") for (const k of ["inflows", "outflows"]) if (v[k]) v[k] = v[k].filter((f) => inside.has(f));
    return v;
  });
  const dims = new Map(p.doc.dimensions.map((d) => [d.name, d]));
  const used = [];
  const queue = vars.flatMap((v) => v.dims);
  while (queue.length) {
    const n = queue.shift();
    if (used.includes(n) || !dims.has(n)) continue;
    used.push(n);
    if (dims.get(n).subrangeOf) queue.push(dims.get(n).subrangeOf);
  }
  used.sort((a, b) => Number(!!dims.get(a).subrangeOf) - Number(!!dims.get(b).subrangeOf) || a.localeCompare(b));
  const L = p.layout;
  const layout = { nodes: {}, flows: {}, clouds: {}, links: {}, regions: {} };
  const stockOf = new Map();
  for (const v of p.doc.variables) if (v.kind === "stock") {
    for (const f of v.inflows ?? []) stockOf.set(`${f}:sink`, v.id);
    for (const f of v.outflows ?? []) stockOf.set(`${f}:source`, v.id);
  }
  for (const v of vars) {
    if (L.nodes[v.id]) layout.nodes[v.id] = L.nodes[v.id];
    if (L.flows[v.id]) layout.flows[v.id] = L.flows[v.id];
    if (v.kind !== "flow") continue;
    for (const end of ["source", "sink"]) {
      const key = `${v.id}:${end}`, s = stockOf.get(key);
      if (!s) { if (L.clouds[key]) layout.clouds[key] = L.clouds[key]; }
      else if (!inside.has(s) && L.nodes[s]) layout.clouds[key] = { x: L.nodes[s].x, y: L.nodes[s].y };
    }
  }
  for (const [k, x] of Object.entries(L.links)) { const [a, b] = k.split("->"); if (inside.has(a) && inside.has(b)) layout.links[k] = x; }
  for (const c of whole) if (L.regions[c]) layout.regions[c] = L.regions[c];
  return { format: FORMAT, model: p.name, variables: vars, components: p.doc.components.filter((c) => whole.includes(c.id)),
    dimensions: used.map((n) => dims.get(n)), units: p.doc.units.filter((u) => vars.some((v) => new RegExp(`(?<![\\w])${esc(u.symbol)}(?![\\w])`).test(v.unit))),
    layout };
}

const EXPRS = ["equation", "value", "rate", "initialValue", "inputDefault"];
function renameIn(v, old, nu) {
  const re = new RegExp(`(?<![\\w.])${esc(old)}(?![\\w])`, "g");
  for (const k of EXPRS) if (typeof v[k] === "string") v[k] = v[k].replace(re, nu);
  for (const pt of v.parts ?? []) pt.equation = pt.equation.replace(re, nu);
}

/** Apply a paste op to the mock's project (mutating it); returns the PasteResult. */
export function paste(p, op) {
  const f = op.fragment;
  if (!f || f.format !== FORMAT || !Array.isArray(f.variables)) throw new Error("not a model fragment");
  const d = p.doc, L = p.layout, notes = [];
  for (const dim of f.dimensions ?? []) {
    const cur = d.dimensions.find((x) => x.name === dim.name);
    if (!cur) d.dimensions.push(clone(dim));
    else if (JSON.stringify(cur.elements) !== JSON.stringify(dim.elements))
      notes.push({ severity: "warning", message: `dimension \`${dim.name}\` has other elements in this model: kept this model's` });
  }
  for (const u of f.units ?? []) if (!d.units.some((x) => x.symbol === u.symbol)) d.units.push(clone(u));
  const tcomp = d.components.find((c) => c.id === (op.component ?? d.components[0]?.id));
  if (!tcomp) throw new Error(`no component ${op.component}`);
  const newcomp = new Map(), newcomps = [];
  for (const c of f.components ?? []) {
    const x = clone(c);
    delete x.file;
    x.id = freeName(c.id, new Set(d.components.map((y) => y.id)));
    if (x.name) x.name = freeName(x.name, new Set(d.components.map((y) => y.name).filter(Boolean)));
    if (x.title) x.title = freeTitle(x.title, new Set(d.components.map((y) => y.title ?? y.id)));
    x.metadata ??= {}; x.name ??= null;
    d.components.push(x); newcomp.set(c.id, x); newcomps.push(x.id);
  }
  const dest = new Map(f.variables.map((v) => [v.id, newcomp.get(v.component) ?? tcomp]));
  const space = (c) => (c.name ? c.id : "");
  const unnamed = () => new Set(d.components.filter((c) => !c.name).map((c) => c.id));
  const taken = new Map();
  const takenOf = (c) => {
    if (!taken.has(space(c))) {
      const un = unnamed();
      taken.set(space(c), new Set([...d.variables.filter((v) => (c.name ? v.component === c.id : un.has(v.component))).map((v) => v.name),
        ...d.dimensions.map((x) => x.name), ...d.inputs.map((x) => x.name)]));
    }
    return taken.get(space(c));
  };
  const newname = new Map(), pending = [];
  for (const v of f.variables) {
    const t = takenOf(dest.get(v.id));
    if (t.has(v.name)) pending.push(v); else { newname.set(v.id, v.name); t.add(v.name); }
  }
  for (const v of pending) { const t = takenOf(dest.get(v.id)); const n = freeName(v.name, t); newname.set(v.id, n); t.add(n); }
  const vid = (c, n) => (c.name ? `${c.name}.${n}` : n);
  const newid = new Map(f.variables.map((v) => [v.id, vid(dest.get(v.id), newname.get(v.id))]));
  const srcspace = (v) => (v.id.includes(".") ? v.component : "");
  const ids = [];
  for (const v of f.variables) {
    const w = clone(v);
    delete w.deps; delete w.diagnostics;
    for (const u of f.variables) {
      if (srcspace(u) === srcspace(v) && u.name !== newname.get(u.id)) renameIn(w, u.name, newname.get(u.id));
      if (u.id.includes(".") && newid.get(u.id) !== u.id) renameIn(w, u.id, newid.get(u.id));
    }
    const c = dest.get(v.id);
    Object.assign(w, { name: newname.get(v.id), component: c.id, id: newid.get(v.id) });
    for (const k of ["inflows", "outflows"]) if (w[k]) w[k] = w[k].filter((x) => newid.has(x)).map((x) => newid.get(x));
    for (const dim of w.dims) if (!d.dimensions.some((x) => x.name === dim)) throw new Error(`\`${v.id}\` uses dimension \`${dim}\`, which is neither in the fragment nor in this model`);
    if (d.variables.some((x) => x.id === w.id)) throw new Error(`${w.id} exists`);
    d.variables.push(w); ids.push(w.id);
  }
  const fl = { nodes: {}, flows: {}, clouds: {}, links: {}, regions: {}, ...(f.layout ?? {}) };
  const pts = f.variables.map((v) => fl.nodes[v.id]).filter(Boolean);
  let dx = 40, dy = 40;
  if (op.at && pts.length) {
    const xs = pts.map((q) => q.x), ys = pts.map((q) => q.y);
    dx = Math.round(op.at.x - (Math.min(...xs) + Math.max(...xs)) / 2); dy = Math.round(op.at.y - (Math.min(...ys) + Math.max(...ys)) / 2);
  }
  const mv = (q) => ({ ...q, x: q.x + dx, y: q.y + dy });
  for (const v of f.variables) {
    const n = fl.nodes[v.id], id = newid.get(v.id);
    if (!n) continue;
    const q = mv(n); delete q.region;
    if (dest.get(v.id) === tcomp && op.region) q.region = op.region;
    L.nodes[id] = q;
    if (fl.flows[v.id]) L.flows[id] = { points: fl.flows[v.id].points.map(mv) };
    for (const end of ["source", "sink"]) if (fl.clouds[`${v.id}:${end}`]) L.clouds[`${id}:${end}`] = mv(fl.clouds[`${v.id}:${end}`]);
  }
  for (const [k, x] of Object.entries(fl.links)) { const [a, b] = k.split("->"); if (newid.has(a) && newid.has(b)) L.links[`${newid.get(a)}->${newid.get(b)}`] = x; }
  for (const [src, c] of newcomp) if (fl.regions[src]) L.regions[c.id] = { ...mv(fl.regions[src]), ...(c.title ? { title: c.title } : {}) };
  const renamed = Object.fromEntries(f.variables.filter((v) => newid.get(v.id) !== v.id).map((v) => [v.id, newid.get(v.id)]));
  return { ids, components: newcomps, renamed, notes };
}
