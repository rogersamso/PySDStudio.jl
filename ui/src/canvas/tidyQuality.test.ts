// Tidy overlaps and pipes, on the repository's fixtures: a valve dragged onto its stock, a stock
// dragged onto its valve, a variable dropped on a valve; then Tidy overlaps, without and with the
// pipe ties (pipeTies). With them no tidy leaves a pipe going round its stock. LAYOUT_REPORT=1 prints
// the table docs/src/dev/layout.md shows.
import { describe, expect, it } from "vitest";
import type { Layout, Point, Project, Variable } from "../doc/types";
import { fixture } from "../test/fixtures";
import { planPlacement } from "./autolayout";
import { defaultCloud } from "./build";
import { nodeSize } from "./geometry";
import { layoutMetrics } from "./layoutMetrics";
import { cloudKey, flowEnds } from "./model";
import { removeOverlaps, type OTie } from "./overlaps";
import { countOverlaps, overlapBoxes, pipeTies, planFromMoves } from "./tidyOverlaps";

const varsOf = (p: Project) => new Map(p.doc.variables.map((v) => [v.id, v] as [string, Variable]));

/** A fixture with every variable placed (as the map places a model without a sketch). */
async function placed(name: string): Promise<Project> {
  const p = fixture(name);
  const plan = await planPlacement(p, varsOf(p), {});
  for (const [id, q] of Object.entries(plan.nodes)) p.layout.nodes[id] = q;
  for (const [k, q] of Object.entries(plan.clouds)) p.layout.clouds[k] = q;
  for (const [k, r] of Object.entries(plan.regions)) p.layout.regions[k] = r;
  return p;
}

/** The metrics of the whole drawing as the map shows it (saved sizes, clouds and pipes). */
function measure(p: Project, vars: Map<string, Variable>) {
  const L = p.layout;
  const ends = flowEnds(vars.values());
  const at = (id: string): Point | undefined => {
    if (!id.startsWith("cloud:")) return L.nodes[id];
    const key = id.slice(6), cut = key.lastIndexOf(":");
    const f = key.slice(0, cut), end = key.slice(cut + 1) as "source" | "sink";
    const valve = L.nodes[f], other = end === "source" ? ends.get(f)?.sink : ends.get(f)?.source;
    return L.clouds[key] ?? (valve ? defaultCloud(valve, other ? L.nodes[other] : undefined, end) : undefined);
  };
  return layoutMetrics(vars, [...vars.keys()], at, { size: (v) => nodeSize(v, L.nodes[v.id]), pipe: (f) => L.flows[f]?.points });
}

/** Tidy overlaps of everything (as tidyOverlaps does), with or without the pipe ties. */
function tidied(p: Project, vars: Map<string, Variable>, withTies: boolean): Project {
  const boxes = overlapBoxes(p, vars, { all: true });
  const ties: OTie[] = withTies ? pipeTies(vars, boxes) : [];
  const set = planFromMoves(p, vars, removeOverlaps(boxes, undefined, ties));
  // (Tidy overlaps only sets things: no null, which would delete)
  const L = { ...p.layout, nodes: { ...p.layout.nodes, ...set.nodes }, clouds: { ...p.layout.clouds, ...set.clouds },
    regions: { ...p.layout.regions, ...set.regions }, flows: { ...p.layout.flows, ...set.flows } } as Layout;
  return { ...p, layout: L };
}

/** The drawing with some variables moved to new centres. */
function moved(p: Project, moves: Record<string, Point>): Project {
  const nodes = { ...p.layout.nodes };
  for (const [id, q] of Object.entries(moves)) nodes[id] = { ...nodes[id], x: Math.round(q.x), y: Math.round(q.y) };
  return { ...p, layout: { ...p.layout, nodes } };
}

/** The drawing as it is (when it has overlaps), then the mishaps tried on each flow with a stock at one end (at most `max` flows). */
function mishaps(p: Project, vars: Map<string, Variable>, max = 12): [string, Record<string, Point>][] {
  const out: [string, Record<string, Point>][] = [["the drawing as it is", {}]];
  const L = p.layout;
  for (const [f, e] of [...flowEnds(vars.values())].slice(0, max)) {
    const v = L.nodes[f];
    const s = e.source ?? e.sink;
    if (!v || !s || !L.nodes[s]) continue;
    const q = L.nodes[s], side = Math.sign(v.x - q.x) || 1;
    const w = nodeSize(vars.get(s)!, q).w;
    out.push([`valve ${f} dragged onto its stock`, { [f]: { x: q.x + side * w / 4, y: q.y + 5 } }]);
    out.push([`stock ${s} dragged onto the valve of ${f}`, { [s]: { x: v.x - side * 20, y: v.y + 8 } }]);
    const aux = vars.get(f)!.deps?.find((d) => vars.get(d)?.kind !== "stock" && L.nodes[d]);
    if (aux) out.push([`${aux} dropped on the valve of ${f}`, { [aux]: { x: v.x + 10, y: v.y - 5 } }]);
  }
  return out;
}

const CASES: [string, () => Promise<Project>][] = [
  ["teacup", async () => fixture("teacup")],
  ["workforce-import", async () => fixture("workforce-import")],
  ["arrays", async () => fixture("arrays")],
  ["components (auto layout)", () => placed("components")],
  ["features (auto layout)", () => placed("features")],
];

describe("Tidy overlaps keeps pipes straight", { timeout: 120_000 }, () => {
  const rows: string[] = [];
  for (const [name, make] of CASES) {
    it(`${name}: no tidy leaves a pipe going round its stock`, async () => {
      const p = await make();
      const vars = varsOf(p);
      const base = measure(p, vars);
      let tries = 0, before = 0, after = 0, bendsBefore = 0, bendsAfter = 0, overlapsLeft = 0;
      const worse: string[] = [];
      for (const [what, moves] of mishaps(p, vars)) {
        const q = moved(p, moves);
        if (!countOverlaps(overlapBoxes(q, vars, { all: true }))) continue;
        tries++;
        const old = measure(tidied(q, vars, false), vars), now = tidied(q, vars, true), m = measure(now, vars);
        before += Math.max(0, old.detours - base.detours); after += Math.max(0, m.detours - base.detours);
        bendsBefore += old.bends; bendsAfter += m.bends;
        overlapsLeft += countOverlaps(overlapBoxes(now, vars, { all: true }));
        if (m.detours > base.detours) worse.push(what);
      }
      rows.push(`| ${name} | ${tries} | ${base.detours} | ${before} → **${after}** | ${bendsBefore} → **${bendsAfter}** |`);
      if (process.env.LAYOUT_REPORT) console.log(rows[rows.length - 1]);
      expect(tries).toBeGreaterThan(0);
      expect(worse).toEqual([]);
      expect(overlapsLeft).toBe(0);
      expect(bendsAfter).toBeLessThanOrEqual(bendsBefore);
    });
  }
  it("report", () => {
    if (process.env.LAYOUT_REPORT) console.log(["| model | mishaps tidied | detours as drawn | pipe detours made by Tidy | pipe elbows after Tidy |",
      "|---|---|---|---|---|", ...rows].join("\n"));
    expect(rows.length).toBe(CASES.length);
  });

  it("teacup: the valve dragged onto the tank goes back beside it, level, and the pipe runs straight", () => {
    const p = fixture("teacup");
    const vars = varsOf(p);
    const q = moved(p, { heat_loss_to_room: { x: 420, y: 235 } });
    const old = tidied(q, vars, false), now = tidied(q, vars, true);
    expect(measure(old, vars).detours).toBe(1);               // without the ties: under the tank, round it
    const m = measure(now, vars);
    expect(m.detours).toBe(0);
    const tank = now.layout.nodes.teacup_temperature, valve = now.layout.nodes.heat_loss_to_room;
    expect(Math.abs(valve.y - tank.y)).toBe(5);               // the offset it was dropped with
    expect(valve.x - nodeSize(vars.get("heat_loss_to_room")!).w / 2).toBeGreaterThan(tank.x + nodeSize(vars.get("teacup_temperature")!, tank).w / 2);
    expect(cloudKey("heat_loss_to_room", "sink") in now.layout.clouds).toBe(true);
  });
});
