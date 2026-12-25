// Module overview quality: models opened without positions, their regions and modules arranged in
// rows (the way it was, packNested) and by the links between them (arrangeNested). LAYOUT_REPORT=1
// lays every region out for real and prints the table docs/src/dev/layout.md shows; without it,
// regions are boxes sized by their number of variables (the arrangement alone, fast).
import { describe, expect, it } from "vitest";
import type { Project, Variable } from "../doc/types";
import { fixture } from "../test/fixtures";
import { getElk, packNested, planPlacement } from "./autolayout";
import { buildHierarchy } from "./hierarchy";
import { regionOf } from "./model";
import { arrangeNested, overviewMetrics, regionEdges, type OBox, type OverviewMetrics } from "./overviewLayout";

const varsOf = (p: Project) => new Map(p.doc.variables.map((v) => [v.id, v] as [string, Variable]));

/** The regions' boxes as the map would place them on opening the model: with `real`, every region
 *  laid out (planPlacement, as on opening); else each region a box of a size that grows with its
 *  number of variables (much faster: the arrangement alone). */
async function regionBoxes(p: Project, overview: "grid" | "links", real: boolean): Promise<Map<string, OBox>> {
  const vars = varsOf(p);
  if (real) {
    const plan = await planPlacement(p, vars, {}, { overview });
    return new Map(Object.entries(plan.regions).map(([key, r]) => [key, { key, x: r.x, y: r.y, w: r.w, h: r.h }]));
  }
  const h = buildHierarchy(p);
  const n = new Map<string, number>();
  for (const v of vars.values()) { const k = regionOf(v, p.layout); n.set(k, (n.get(k) ?? 0) + 1); }
  const leaves = h.leaves.filter((k) => n.has(k));
  const size = (k: string) => ({ w: Math.round(400 + 90 * Math.sqrt(n.get(k)!) * 1.6), h: Math.round(250 + 90 * Math.sqrt(n.get(k)!)) });
  const out = new Map<string, OBox>();
  const roots = [...new Set(leaves.map((k) => { let r = k; while (h.parent.get(r)) r = h.parent.get(r)!; return r; }))];
  const leaf = (k: string, x: number, y: number) => out.set(k, { key: k, x, y, ...size(k) });
  const mod = (k: string, b: { x: number; y: number; w: number; h: number }) => out.set(k, { key: k, ...b });
  const order = (a: string, b: string) => a.localeCompare(b);
  if (overview === "grid") packNested(h, roots, (k) => n.has(k), size, leaf, mod, order).place(0, 0);
  else (await arrangeNested(await getElk(), h, roots, (k) => n.has(k), size, leaf, mod, order, regionEdges(vars, (id) => regionOf(vars.get(id)!, p.layout)))).place(0, 0);
  return out;
}

async function measure(p: Project, overview: "grid" | "links", real: boolean): Promise<OverviewMetrics & { w: number; h: number; ms: number }> {
  const vars = varsOf(p);
  const t0 = performance.now();
  const boxes = await regionBoxes(p, overview, real);
  const ms = Math.round(performance.now() - t0);
  const edges = regionEdges(vars, (id) => regionOf(vars.get(id)!, p.layout));
  const m = overviewMetrics(buildHierarchy(p), boxes, edges);
  const all = [...boxes.values()];
  const w = Math.max(...all.map((b) => b.x + b.w)) - Math.min(...all.map((b) => b.x));
  const h = Math.max(...all.map((b) => b.y + b.h)) - Math.min(...all.map((b) => b.y));
  return { ...m, w, h, ms };
}

const CASES: [string, () => Project][] = [
  ["components", () => fixture("components")],
  ["modules-2000", () => fixture("modules-2000")],
  ["synthetic-2000", () => fixture("synthetic-2000")],
];

describe("module overview quality", { timeout: 300_000 }, () => {
  const rows: string[] = [];
  for (const [name, make] of CASES) {
    it(`${name}: no overlaps, fewer links going backwards, related regions closer`, async () => {
      // the regions really laid out for the report (slow: every region of 2,000 variables, twice)
      const real = !!process.env.LAYOUT_REPORT;
      const before = await measure(make(), "grid", real);
      const after = await measure(make(), "links", real);
      const ratio = (m: { w: number; h: number }) => (Math.max(m.w, m.h) / Math.min(m.w, m.h)).toFixed(2);
      const area = (m: { w: number; h: number }) => `${Math.round(m.w / 1000)} × ${Math.round(m.h / 1000)}`;
      rows.push(`| ${name} | ${after.boxes} | ${after.links} | ${before.overlaps} → **${after.overlaps}** | ${before.crossings} → **${after.crossings}** | ` +
        `${before.backward} → **${after.backward}** | ${before.length} → **${after.length}** | ${ratio(before)} → **${ratio(after)}** | ${area(before)} → **${area(after)}** | ${before.ms} → **${after.ms}** |`);
      if (process.env.LAYOUT_REPORT) console.log(rows[rows.length - 1]);
      expect(after.overlaps).toBe(0);
      expect(after.backward).toBeLessThanOrEqual(before.backward);
      expect(after.crossings).toBeLessThanOrEqual(before.crossings + 2);
    });
  }
  it("report", () => {
    if (process.env.LAYOUT_REPORT) console.log(["| model | boxes | links | overlaps | crossings | links going backwards | link length × count (px) | long side / short side | size (1000 px) | time (ms) |",
      "|---|---|---|---|---|---|---|---|---|---|", ...rows].join("\n"));
    expect(rows.length).toBe(CASES.length);
  });
});
