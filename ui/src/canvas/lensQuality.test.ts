// Lens layout quality: the lenses a user opens on the repository's fixtures (what drives each flow,
// what a variable affects, its loops, a path, a filter), laid out with the old layered layout and
// with the two-phase lens layout (lensLayout.ts). LAYOUT_REPORT=1 prints the table
// docs/src/dev/layout.md shows.
import { describe, expect, it } from "vitest";
import type { LensQuery, Point, Project, Variable } from "../doc/types";
import { buildGraph, lensMembers, loopsThrough, shortestPath } from "../lenses/graph";
import { fixture } from "../test/fixtures";
import { layeredLayout } from "./autolayout";
import { CLOUD, extraWidth, nodeSize } from "./geometry";
import { lensLayout } from "./lensLayout";
import { layoutMetrics, type LayoutMetrics } from "./layoutMetrics";

const varsOf = (p: Project) => new Map(p.doc.variables.map((v) => [v.id, v] as [string, Variable]));

/** The lenses tried on a model: for its first flows what drives them (2 steps back) and their
 *  loops, for its first auxiliaries what they touch (1 step each way), a path from a parameter to a
 *  stock, and a filter on its stocks and flows. At most `max` of each kind. */
function lensesOf(p: Project, max = 6): LensQuery[] {
  const vars = varsOf(p), g = buildGraph(vars.values());
  const of = (k: string) => p.doc.variables.filter((v) => v.kind === k).map((v) => v.id);
  const out: LensQuery[] = [];
  for (const f of of("flow").slice(0, max)) out.push({ kind: "neighbourhood", of: f, up: 2, down: 0 });
  for (const a of of("auxiliary").slice(0, max)) out.push({ kind: "neighbourhood", of: a, up: 1, down: 1 });
  let loops = 0;
  for (const f of of("flow")) {
    const l = loopsThrough(g, f, 5).find((c) => c.length >= 3);
    if (l && loops++ < max) out.push({ kind: "loop", ids: l });
  }
  let paths = 0;
  for (const a of of("parameter")) for (const s of of("stock")) {
    const path = paths < max ? shortestPath(g, a, s) : null;
    if (path && path.length >= 3) { out.push({ kind: "path", from: a, to: s }); paths++; break; }
  }
  if (of("stock").length) out.push({ kind: "filter", kinds: ["stock", "flow"] });
  return out;
}

/** How far the focus is from the middle of the drawing: 0 at the centre, 1 at a corner. */
function focusOffset(pos: Map<string, Point>, focus: string, vars: Map<string, Variable>): number {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [id, q] of pos) {
    const v = vars.get(id), s = v ? { w: nodeSize(v).w + extraWidth(v), h: nodeSize(v).h } : CLOUD;
    x0 = Math.min(x0, q.x - s.w / 2); x1 = Math.max(x1, q.x + s.w / 2);
    y0 = Math.min(y0, q.y - s.h / 2); y1 = Math.max(y1, q.y + s.h / 2);
  }
  const f = pos.get(focus)!, hw = (x1 - x0) / 2, hh = (y1 - y0) / 2;
  return Math.hypot((f.x - (x0 + hw)) / Math.max(hw, 1), (f.y - (y0 + hh)) / Math.max(hh, 1)) / Math.SQRT2;
}

type Method = (ids: string[], vars: Map<string, Variable>, focus: string[]) => Promise<{ positions: Map<string, Point> }>;
const OLD: Method = (ids, vars) => layeredLayout(ids, vars);
const NEW: Method = lensLayout;

/** The focus is measured in neighbourhoods of at least this many variables (in two or three, any
 *  one is near an edge). */
const FOCUS_MIN = 5;

interface LensTotals extends LayoutMetrics { lenses: number; focus: number; worstFocus: number; ms: number }

/** Every lens of `p` laid out by `method`, the metrics added up (focus: mean offset over the
 *  neighbourhood lenses of FOCUS_MIN variables or more, and the worst). */
async function measure(p: Project, method: Method): Promise<LensTotals> {
  const vars = varsOf(p), g = buildGraph(vars.values());
  const t: LensTotals = { nodes: 0, overlaps: 0, crossings: 0, linkLength: 0, chains: 0, aligned: 0, detours: 0, bends: 0, lenses: 0, focus: 0, worstFocus: 0, ms: 0 };
  let focused = 0;
  for (const q of lensesOf(p)) {
    const m = lensMembers(g, vars, q);
    const ids = [...m.ids];
    if (ids.length < 2) continue;
    const t0 = performance.now();
    const pos = (await method(ids, vars, m.focus)).positions;
    t.ms += performance.now() - t0;
    const r = layoutMetrics(vars, ids, (id) => pos.get(id));
    for (const k of Object.keys(r) as (keyof LayoutMetrics)[]) t[k] += r[k];
    t.lenses++;
    if (q.kind === "neighbourhood" && ids.length >= FOCUS_MIN) {
      const o = focusOffset(pos, q.of, vars);
      t.focus += o; t.worstFocus = Math.max(t.worstFocus, o); focused++;
    }
  }
  t.focus = focused ? t.focus / focused : 0;
  t.ms = Math.round(t.ms);
  return t;
}

const CASES: [string, () => Project][] = [
  ["teacup", () => fixture("teacup")],
  ["workforce-import", () => fixture("workforce-import")],
  ["features", () => fixture("features")],
  ["components", () => fixture("components")],
  ["arrays", () => fixture("arrays")],
  ["synthetic-2000", () => fixture("synthetic-2000")],
];

const f2 = (x: number) => x.toFixed(2);

describe("lens layout quality", { timeout: 300_000 }, () => {
  const rows: string[] = [];
  let crossingsBefore = 0, crossingsAfter = 0;
  for (const [name, make] of CASES) {
    it(`${name}: lenses without overlaps, few crossings, shorter links, the focus central`, async () => {
      const before = await measure(make(), OLD);
      const after = await measure(make(), NEW);
      rows.push(`| ${name} | ${after.lenses} | ${after.nodes} | ${before.overlaps} → **${after.overlaps}** | ${before.crossings} → **${after.crossings}** | ` +
        `${before.linkLength} → **${after.linkLength}** | ${before.aligned}/${before.chains} → **${after.aligned}/${after.chains}** | ` +
        `${before.detours} → **${after.detours}** | ${f2(before.focus)} (${f2(before.worstFocus)}) → **${f2(after.focus)} (${f2(after.worstFocus)})** | ${before.ms} → **${after.ms}** |`);
      if (process.env.LAYOUT_REPORT) console.log(rows[rows.length - 1]);
      expect(after.lenses).toBeGreaterThan(0);
      expect(after.overlaps).toBe(0);
      // few crossings: a few more on a model at most, fewer in all (see "report")
      crossingsBefore += before.crossings; crossingsAfter += after.crossings;
      expect(after.crossings).toBeLessThanOrEqual(before.crossings + 5);
      expect(after.aligned).toBeGreaterThanOrEqual(before.aligned);
      expect(after.detours).toBeLessThanOrEqual(before.detours);
      expect(after.linkLength).toBeLessThanOrEqual(before.linkLength);
      // the focus no further out than it was, on average, and never in a corner
      expect(after.focus).toBeLessThanOrEqual(before.focus + 0.05);
      expect(after.worstFocus).toBeLessThanOrEqual(0.7);
    });
  }
  it("report", () => {
    if (process.env.LAYOUT_REPORT) console.log(["| model | lenses | boxes | overlaps | crossings | link length (px) | level stocks | pipe detours | focus offset, mean (worst) | time (ms) |",
      "|---|---|---|---|---|---|---|---|---|---|", ...rows].join("\n"));
    expect(rows.length).toBe(CASES.length);
    expect(crossingsAfter).toBeLessThanOrEqual(crossingsBefore);
  });
});
