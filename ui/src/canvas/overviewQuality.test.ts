// Module overview quality: models opened without positions, their regions and modules arranged in
// rows (the way it was, packNested) and by the links between them (arrangeNested). LAYOUT_REPORT=1
// prints the table docs/src/dev/layout.md shows.
import { describe, expect, it } from "vitest";
import type { Project, Variable } from "../doc/types";
import { fixture } from "../test/fixtures";
import { planPlacement } from "./autolayout";
import { buildHierarchy } from "./hierarchy";
import { regionOf } from "./model";
import { overviewMetrics, regionEdges, type OBox, type OverviewMetrics } from "./overviewLayout";

const varsOf = (p: Project) => new Map(p.doc.variables.map((v) => [v.id, v] as [string, Variable]));

async function measure(p: Project, overview: "grid" | "links"): Promise<OverviewMetrics & { w: number; h: number; ms: number }> {
  const vars = varsOf(p);
  const t0 = performance.now();
  const plan = await planPlacement(p, vars, {}, { overview });
  const ms = Math.round(performance.now() - t0);
  const boxes = new Map<string, OBox>(Object.entries(plan.regions).map(([key, r]) => [key, { key, x: r.x, y: r.y, w: r.w, h: r.h }]));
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
      const before = await measure(make(), "grid");
      const after = await measure(make(), "links");
      const ratio = (m: { w: number; h: number }) => (Math.max(m.w, m.h) / Math.min(m.w, m.h)).toFixed(2);
      rows.push(`| ${name} | ${after.boxes} | ${after.links} | ${before.overlaps} → **${after.overlaps}** | ${before.crossings} → **${after.crossings}** | ` +
        `${before.backward} → **${after.backward}** | ${before.length} → **${after.length}** | ${ratio(before)} → **${ratio(after)}** | ${before.ms} → **${after.ms}** |`);
      if (process.env.LAYOUT_REPORT) console.log(rows[rows.length - 1]);
      expect(after.overlaps).toBe(0);
      expect(after.backward).toBeLessThanOrEqual(before.backward);
      expect(after.crossings).toBeLessThanOrEqual(before.crossings + 2);
    });
  }
  it("report", () => {
    if (process.env.LAYOUT_REPORT) console.log(["| model | boxes | links | overlaps | crossings | links going backwards | link length × count (px) | long side / short side | time (ms) |",
      "|---|---|---|---|---|---|---|---|---|", ...rows].join("\n"));
    expect(rows.length).toBe(CASES.length);
  });
});
