// Layout quality as tests: the two-phase layout (twoPhase.ts) against the plain layered layout it
// replaced, on the repository's fixtures. LAYOUT_REPORT=1 prints the table docs/src/dev/layout.md
// shows.
import { describe, expect, it } from "vitest";
import type { Project, Variable } from "../doc/types";
import { fixture } from "../test/fixtures";
import { autoLayout, layeredLayout } from "./autolayout";
import { layoutMetrics, type LayoutMetrics } from "./layoutMetrics";

const varsOf = (p: Project) => new Map(p.doc.variables.map((v) => [v.id, v] as [string, Variable]));

/** The synthetic 2,000-variable model as a single component (one region of 2,000 variables). */
function oneRegion(): Project {
  const p = fixture("synthetic-2000");
  p.doc.components = [p.doc.components[0]];
  for (const v of p.doc.variables) v.component = p.doc.components[0].id;
  return p;
}

/** Only the first `n` components of a project (and the links among them). */
function firstComponents(p: Project, n: number): Project {
  const keep = new Set(p.doc.components.slice(0, n).map((c) => c.id));
  p.doc.components = p.doc.components.filter((c) => keep.has(c.id));
  p.doc.variables = p.doc.variables.filter((v) => keep.has(v.component));
  const ids = new Set(p.doc.variables.map((v) => v.id));
  for (const v of p.doc.variables) v.deps = v.deps?.filter((d) => ids.has(d));
  return p;
}

const CASES: [string, () => Project][] = [
  ["teacup", () => fixture("teacup")],
  ["workforce-import", () => fixture("workforce-import")],
  ["features", () => fixture("features")],
  ["components", () => fixture("components")],
  ["arrays", () => fixture("arrays")],
  ["synthetic-2000, 3 components", () => firstComponents(fixture("synthetic-2000"), 3)],
  ["modules-2000, 10 components", () => firstComponents(fixture("modules-2000"), 10)],
  // the large ones are slow (the old layout too): with LAYOUT_REPORT only
  ...(process.env.LAYOUT_REPORT ? [
    ["synthetic-2000", () => fixture("synthetic-2000")],
    ["modules-2000", () => fixture("modules-2000")],
    ["synthetic-2000, one region", oneRegion],
  ] as [string, () => Project][] : []),
];

type Method = (ids: string[], vars: Map<string, Variable>) => Promise<{ positions: Map<string, { x: number; y: number }> }>;

/** Lay out every component on its own (as a model without a sketch is) and add up the metrics. */
async function measure(p: Project, method: Method) {
  const vars = varsOf(p);
  const total: LayoutMetrics = { nodes: 0, overlaps: 0, crossings: 0, labelOverlaps: 0, linkLength: 0, chains: 0, aligned: 0, detours: 0, bends: 0 };
  const t0 = performance.now();
  const layouts: [string[], Map<string, { x: number; y: number }>][] = [];
  for (const c of p.doc.components) {
    const ids = p.doc.variables.filter((v) => v.component === c.id).map((v) => v.id);
    layouts.push([ids, (await method(ids, vars)).positions]);
  }
  const ms = performance.now() - t0;
  for (const [ids, pos] of layouts) {
    const m = layoutMetrics(vars, ids, (id) => pos.get(id));
    for (const k of Object.keys(total) as (keyof LayoutMetrics)[]) total[k] += m[k];
  }
  return { ...total, ms: Math.round(ms) };
}

describe("layout quality", () => {
  const rows: string[] = [];
  for (const [name, make] of CASES) {
    it(`${name}: no overlaps, stocks level, shorter links than the layered layout`, async () => {
      const before = await measure(make(), layeredLayout);
      const after = await measure(make(), autoLayout);
      rows.push(`| ${name} | ${after.nodes} | ${before.overlaps} → **${after.overlaps}** | ${before.crossings} → **${after.crossings}** | ` +
        `${before.linkLength} → **${after.linkLength}** | ${before.aligned}/${before.chains} → **${after.aligned}/${after.chains}** | ` +
        `${before.detours} → **${after.detours}** | ${before.ms} → **${after.ms}** |`);
      if (process.env.LAYOUT_REPORT) console.log(rows[rows.length - 1]);
      expect(after.overlaps).toBe(0);
      expect(after.aligned).toBeGreaterThanOrEqual(before.aligned);
      expect(after.linkLength).toBeLessThanOrEqual(before.linkLength);
    }, 600_000);
  }
  it("report", () => {
    if (process.env.LAYOUT_REPORT) console.log(["| model | boxes | overlaps | crossings | link length (px) | level stocks | pipe detours | time (ms) |",
      "|---|---|---|---|---|---|---|---|", ...rows].join("\n"));
    expect(rows.length).toBe(CASES.length);
  });
});
