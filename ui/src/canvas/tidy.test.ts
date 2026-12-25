import { describe, expect, it } from "vitest";
import type { Point, Project, Variable } from "../doc/types";
import { fixture } from "../test/fixtures";
import { planPlacement } from "./autolayout";
import { computeScene } from "./build";
import { countOverlaps, overlapBoxes } from "./tidyOverlaps";
import { layoutScopeOf, planAutoLayout } from "./tidy";

const varsOf = (p: Project) => new Map(p.doc.variables.map((v) => [v.id, v] as [string, Variable]));
const sceneOf = (p: Project, vars: Map<string, Variable>) => computeScene(p, vars, (id: string): Point | undefined => p.layout.nodes[id]);

/** The first `n` components of the modules fixture (two modules deep), placed as the map would. */
async function modules(n: number): Promise<Project> {
  const p = fixture("modules-2000");
  const keep = new Set(p.doc.components.slice(0, n).map((c) => c.id));
  p.doc.components = p.doc.components.filter((c) => keep.has(c.id));
  p.doc.variables = p.doc.variables.filter((v) => keep.has(v.component));
  const ids = new Set(p.doc.variables.map((v) => v.id));
  for (const v of p.doc.variables) v.deps = v.deps?.filter((d) => ids.has(d));
  const plan = await planPlacement(p, varsOf(p), {});
  for (const [id, q] of Object.entries(plan.nodes)) p.layout.nodes[id] = q;
  for (const [k, q] of Object.entries(plan.clouds)) p.layout.clouds[k] = q;
  for (const [k, r] of Object.entries(plan.regions)) p.layout.regions[k] = r;
  return p;
}

describe("auto layout on request", { timeout: 60_000 }, () => {
  it("the scope of a selection: its region, two variables or more, else nothing", () => {
    const vars = varsOf(fixture("teacup"));
    expect(layoutScopeOf(["region:teacup_view"], vars)).toEqual({ region: "teacup_view" });
    expect(layoutScopeOf(["room_temperature", "cup_volume"], vars)).toEqual({ ids: ["room_temperature", "cup_volume"] });
    expect(layoutScopeOf(["room_temperature"], vars)).toBeNull();
    expect(layoutScopeOf([], vars)).toBeNull();
  });

  it("the whole map: every region laid out again inside its module, modules around them", async () => {
    const p = await modules(6);
    const vars = varsOf(p);
    const set = (await planAutoLayout(p, vars, { all: true }, sceneOf(p, vars)))!;
    expect(Object.keys(set.nodes!)).toHaveLength(p.doc.variables.length);
    const r = set.regions!;
    expect(r["group:Climate"]).toBeTruthy();
    expect(r["group:Climate/Carbon cycle"]!.parent).toBe("group:Climate");
    expect(r.climate_carbon_cycle_1!.parent).toBe("group:Climate/Carbon cycle");
    // each component inside its module, which is inside its parent
    const inside = (a: { x: number; y: number; w: number; h: number }, b: { x: number; y: number; w: number; h: number }) =>
      a.x >= b.x && a.y >= b.y && a.x + a.w <= b.x + b.w && a.y + a.h <= b.y + b.h;
    expect(inside(r.climate_carbon_cycle_1!, r["group:Climate/Carbon cycle"]!)).toBe(true);
    expect(inside(r["group:Climate/Carbon cycle"]!, r["group:Climate"]!)).toBe(true);
    const after: Project = { ...p, layout: { ...p.layout, nodes: { ...p.layout.nodes, ...set.nodes } as Project["layout"]["nodes"],
      clouds: { ...p.layout.clouds, ...set.clouds } as Project["layout"]["clouds"] } };
    expect(countOverlaps(overlapBoxes(after, vars, { all: true }))).toBe(0);
  });

  it("a region needs two variables; a selection is nudged off the variables around it", async () => {
    const p = fixture("teacup");
    const vars = varsOf(p);
    const sc = sceneOf(p, vars);
    expect(await planAutoLayout(p, vars, { region: "nowhere" }, sc)).toBeNull();
    expect(await planAutoLayout(p, vars, { ids: ["room_temperature"] }, sc)).toBeNull();
    const set = (await planAutoLayout(p, vars, { ids: ["room_temperature", "characteristic_time", "cup_volume"] }, sc))!;
    expect(Object.keys(set.nodes!).sort()).toEqual(["characteristic_time", "cup_volume", "room_temperature"]);
    const after: Project = { ...p, layout: { ...p.layout, nodes: { ...p.layout.nodes, ...set.nodes } as Project["layout"]["nodes"] } };
    expect(countOverlaps(overlapBoxes(after, vars, { all: true }))).toBe(0);
    // a region without a stored box still gets laid out (no size to change)
    const q = fixture("teacup");
    q.layout.regions = {};
    const vq = varsOf(q);
    const r = (await planAutoLayout(q, vq, { region: "teacup_view" }, sceneOf(q, vq)))!;
    expect(Object.keys(r.nodes!)).toHaveLength(7);
    expect(r.regions).toBeUndefined();
  });
});
