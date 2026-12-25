// Tidy overlaps on a project: which boxes move, the one layout operation it sends, pipes, clouds and
// regions following, and nothing at all for a layout without overlaps.
import { describe, expect, it, vi } from "vitest";
vi.mock("../api/client", () => import("../test/api"));
import type { Op, Project } from "../doc/types";
import { useProject } from "../store/project";
import { fixture, seed, spySend } from "../test/fixtures";
import { varRect } from "./build";
import { overlappingPairs } from "./overlaps";
import { countOverlaps, extraWidth, overlapBoxes, pipeTies, planFromMoves, scopeOf, solveOverlaps, tidyOverlaps } from "./tidyOverlaps";

type LayoutOp = Extract<Op, { op: "layout" }>;

/** teacup with some variables moved (centres). */
function crowded(moves: Record<string, { x: number; y: number }>): Project {
  const p = seed("teacup");
  const nodes = { ...p.layout.nodes };
  for (const [id, q] of Object.entries(moves)) nodes[id] = { ...nodes[id], ...q };
  const q = { ...p, layout: { ...p.layout, nodes } };
  useProject.getState().load(q);
  return q;
}
const vars = () => useProject.getState().vars;

/** Overlapping pairs of the variables after a layout `set`, as drawn. */
function overlapsAfter(p: Project, set: LayoutOp["set"]) {
  const nodes = { ...p.layout.nodes, ...set.nodes };
  const boxes = [...vars().values()].filter((v) => nodes[v.id]).map((v) => {
    const r = varRect(v, nodes[v.id]!, p.layout);
    return { id: v.id, ...r, group: "all" };
  });
  return overlappingPairs(boxes);
}

describe("overlapBoxes and scopes", () => {
  it("every placed variable and cloud, grouped by region; the hand-made fixture has no overlaps", () => {
    const p = seed("teacup");
    const bs = overlapBoxes(p, vars(), { all: true });
    expect(bs.map((b) => b.id).sort()).toEqual([
      "characteristic_time", "cloud:heat_loss_to_room:sink", "cooling_effect", "cup_volume", "heat_loss_to_room",
      "room_temperature", "smoothed_loss", "teacup_temperature"]);
    expect(new Set(bs.map((b) => b.group))).toEqual(new Set(["teacup_view"]));
    expect(bs.every((b) => !b.fixed)).toBe(true);
    expect(countOverlaps(bs)).toBe(0);
  });

  it("chosen variables move; the rest of their region are obstacles; other regions are left out", () => {
    const p = seed("teacup");
    const bs = overlapBoxes(p, vars(), { ids: ["cup_volume", "heat_loss_to_room"] });
    expect(bs.filter((b) => !b.fixed).map((b) => b.id).sort()).toEqual(["cloud:heat_loss_to_room:sink", "cup_volume", "heat_loss_to_room"]);
    expect(bs.find((b) => b.id === "teacup_temperature")!.fixed).toBe(true);
    expect(overlapBoxes(p, vars(), { region: "elsewhere" })).toEqual([]);
    expect(overlapBoxes(p, vars(), { region: "teacup_view" }).length).toBe(8);
  });

  it("a cloud without a saved spot sits by its valve", () => {
    const p = seed("teacup");
    const q = { ...p, layout: { ...p.layout, clouds: {} } };
    const c = overlapBoxes(q, vars(), { all: true }).find((b) => b.id.startsWith("cloud:"))!;
    expect(Math.abs(c.y - p.layout.nodes.heat_loss_to_room.y)).toBeLessThan(80);
  });

  it("a pill's box counts what it shows beyond its name: value and unit, dimensions, operator badges", () => {
    const base = { id: "x", name: "x", component: "c", dims: [] as string[], unit: "" };
    expect(extraWidth({ ...base, kind: "auxiliary" })).toBe(0);
    expect(extraWidth({ ...base, kind: "stock", dims: ["region"] })).toBe(0);
    expect(extraWidth({ ...base, kind: "parameter", value: "x * 2" })).toBe(0);           // not shown
    const p = extraWidth({ ...base, kind: "parameter", value: "230", unit: "Tasks/wk" });
    expect(p).toBeGreaterThan(70);
    expect(extraWidth({ ...base, kind: "parameter", value: "230" })).toBeLessThan(p);
    expect(extraWidth({ ...base, kind: "auxiliary", dims: ["cup"] })).toBeGreaterThan(20);
    expect(extraWidth({ ...base, kind: "auxiliary", extra: { operators: ["smooth", 3] } })).toBeGreaterThan(40);
  });

  it("scopeOf: a region, some variables, or nothing", () => {
    const vs = fixture("teacup").doc.variables;
    const m = new Map(vs.map((v) => [v.id, v]));
    expect(scopeOf(["region:teacup_view", "cup_volume"], m)).toEqual({ region: "teacup_view" });
    expect(scopeOf(["cup_volume", "cloud:x:sink"], m)).toEqual({ ids: ["cup_volume"] });
    expect(scopeOf([], m)).toBeNull();
  });
});

describe("tidyOverlaps", () => {
  it("nothing to do on a layout without overlaps: no operation (a hand-made layout stays as it is)", async () => {
    seed("teacup");
    const calls = spySend();
    expect(await tidyOverlaps(useProject.getState().project!, vars(), { all: true })).toEqual({ moved: 0, overlaps: 0, distance: 0 });
    expect(calls).toEqual([]);
  });

  it("one undoable layout operation; no overlaps after; small moves; untouched variables stay out", async () => {
    // cup volume dropped on top of cooling effect, characteristic time half over room temperature
    const p = crowded({ cup_volume: { x: 180, y: 384 }, characteristic_time: { x: 600, y: 380 } });
    expect(countOverlaps(overlapBoxes(p, vars(), { all: true }))).toBe(2);
    const calls = spySend();
    const r = await tidyOverlaps(p, vars(), { all: true });
    expect(r.overlaps).toBe(2);
    expect(r.moved).toBeGreaterThanOrEqual(2);
    expect(calls.length).toBe(1);
    expect(calls[0].length).toBe(1);
    const op = calls[0][0] as LayoutOp;
    expect(op.op).toBe("layout");
    expect(op.auto).toBeUndefined();                            // asked for: an edit, undoable
    expect(overlapsAfter(p, op.set)).toEqual([]);
    expect(Object.keys(op.set.nodes!).sort()).not.toContain("smoothed_loss");
    expect(Object.keys(op.set.nodes!)).not.toContain("teacup_temperature");
    // each moved variable moved less than its own width
    for (const [id, q] of Object.entries(op.set.nodes!)) {
      const before = p.layout.nodes[id];
      expect(Math.hypot(q!.x - before.x, q!.y - before.y)).toBeLessThan(varRect(vars().get(id)!, before, p.layout).w);
      expect(q).toMatchObject({ ...before, x: q!.x, y: q!.y });   // size and region kept
    }
  });

  it("a selection: only the chosen variable moves out of the way", async () => {
    const p = crowded({ cup_volume: { x: 180, y: 384 } });
    const calls = spySend();
    await tidyOverlaps(p, vars(), { ids: ["cup_volume"] });
    expect(Object.keys((calls[0][0] as LayoutOp).set.nodes!)).toEqual(["cup_volume"]);
  });

  it("solveOverlaps runs in the page without workers (tests)", async () => {
    const m = await solveOverlaps([{ id: "a", x: 0, y: 0, w: 50, h: 20, group: "g" }, { id: "b", x: 5, y: 0, w: 50, h: 20, group: "g" }]);
    expect(m.size).toBe(2);
  });
});

describe("planFromMoves", () => {
  it("a pipe follows its valve, stock and cloud; a moved cloud is saved; the region grows", () => {
    const p = seed("teacup");
    const set = planFromMoves(p, vars(), new Map([
      ["teacup_temperature", { x: 350, y: 240 }],                // stock: the pipe's first point
      ["heat_loss_to_room", { x: 630, y: 250 }],                 // valve: middle points (none here)
      ["cloud:heat_loss_to_room:sink", { x: 900, y: 230 }],      // cloud: the last point
      ["cup_volume", { x: 60, y: 30 }],                          // out of the region's box: it grows
    ]));
    expect(set.nodes!.teacup_temperature!).toEqual({ ...p.layout.nodes.teacup_temperature, x: 350, y: 240 });
    expect(set.clouds).toEqual({ "heat_loss_to_room:sink": { x: 900, y: 230 } });
    expect(set.flows!.heat_loss_to_room!.points).toEqual([{ x: 431, y: 240 }, { x: 880, y: 230 }]);
    const r = set.regions!.teacup_view!;
    expect(r.x).toBeLessThan(100);
    expect(r.y).toBeLessThan(60);
    expect(r.x + r.w).toBe(860);                                 // the far edges stay
    expect(r.title).toBe("Teacup");
  });

  it("a pipe with a middle point moves it with the valve; nothing else moves nothing", () => {
    const p = seed("teacup");
    const q = { ...p, layout: { ...p.layout, flows: { heat_loss_to_room: { points: [{ x: 441, y: 230 }, { x: 620, y: 230 }, { x: 840, y: 230 }] } } } };
    const set = planFromMoves(q, vars(), new Map([["heat_loss_to_room", { x: 620, y: 260 }]]));
    expect(set.flows!.heat_loss_to_room!.points).toEqual([{ x: 441, y: 230 }, { x: 620, y: 260 }, { x: 840, y: 230 }]);
    expect(set.regions).toBeUndefined();                          // still inside its box
    const none = planFromMoves(q, vars(), new Map([["smoothed_loss", { x: 790, y: 120 }]]));
    expect(none.flows).toBeUndefined();
    expect(planFromMoves(q, vars(), new Map([["ghost", { x: 1, y: 1 }]])).nodes).toEqual({});
  });
});

describe("pipeTies", () => {
  it("teacup: the valve level with its tank and its cloud, tied along x", () => {
    const p = seed("teacup");
    const ties = pipeTies(vars(), overlapBoxes(p, vars(), { all: true }));
    expect(ties).toEqual([
      { a: "teacup_temperature", b: "heat_loss_to_room", axis: "x" },
      { a: "cloud:heat_loss_to_room:sink", b: "heat_loss_to_room", axis: "x" },
    ]);
  });
  it("a valve above its tank is tied along y; one off to the side and off level is not tied", () => {
    const p = crowded({ heat_loss_to_room: { x: 365, y: 100 } });
    const ties = pipeTies(vars(), overlapBoxes(p, vars(), { all: true }));
    expect(ties).toContainEqual({ a: "teacup_temperature", b: "heat_loss_to_room", axis: "y" });
    const q = crowded({ heat_loss_to_room: { x: 620, y: 120 } });
    expect(pipeTies(vars(), overlapBoxes(q, vars(), { all: true })).some((t) => t.a === "teacup_temperature")).toBe(false);
  });
  it("a valve dragged onto its tank: Tidy sends it back beside the tank, level, in one operation", async () => {
    crowded({ heat_loss_to_room: { x: 420, y: 235 } });
    const sent = spySend();
    const r = await tidyOverlaps(useProject.getState().project!, vars(), { all: true });
    expect(r.moved).toBeGreaterThan(0);
    const set = (sent[0] as LayoutOp[])[0].set;
    const tank = set.nodes!.teacup_temperature ?? useProject.getState().project!.layout.nodes.teacup_temperature;
    expect(set.nodes!.heat_loss_to_room!.y - tank.y).toBe(5);
  });
});
