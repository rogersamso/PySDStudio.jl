import { describe, expect, it } from "vitest";
import ELK from "elkjs/lib/elk.bundled.js";
import type { ELK as ElkApi } from "elkjs/lib/elk-api";
import type { Project, Variable } from "../doc/types";
import { fixture } from "../test/fixtures";
import { layoutGraph, planPlacement } from "./autolayout";
import { varRect } from "./build";
import { countCrossings, layoutMetrics } from "./layoutMetrics";
import { newVariable } from "./model";
import { overlappingPairs } from "./overlaps";
import { batches, blocksOf, COMPARE_MAX, freeSpot, graphMetrics, layeredDrawing, settle, twoPhaseLayout, type LGraph, type LNode } from "./twoPhase";

const elk = new ELK() as ElkApi;
const varsOf = (p: Project) => new Map(p.doc.variables.map((v) => [v.id, v] as [string, Variable]));
const n = (id: string, kind: LNode["kind"], w = 120, h = 28): LNode => ({ id, kind, w, h });

/** Two chains (a → b, c alone) and variables around them; x, y linked to nothing. */
const graph = (): LGraph => ({
  nodes: [n("a", "stock", 128, 96), n("b", "stock", 128, 96), n("f", "flow", 90, 42), n("c", "stock", 128, 96),
    n("g", "flow", 90, 42), n("cloud:g:source", "cloud", 40, 40), n("p", "aux"), n("q", "aux"), n("r", "aux"),
    n("s", "aux"), n("t", "aux"), n("x", "aux"), n("y", "aux")],
  pipes: [{ flow: "f", source: "a", sink: "b" }, { flow: "g", source: "cloud:g:source", sink: "c" }],
  links: [{ from: "p", to: "f" }, { from: "q", to: "f" }, { from: "a", to: "q" }, { from: "r", to: "g" }, { from: "q", to: "r" },
    { from: "s", to: "t" }],
});

describe("two-phase layout: blocks", () => {
  it("joins chains linked through variables, keeps unlinked groups apart, gathers loose variables", () => {
    const bs = blocksOf(graph());
    expect(bs).toHaveLength(3);
    const [main, st, loose] = bs;
    expect(main.backbone.sort()).toEqual(["a", "b", "c", "cloud:g:source", "f", "g"]);
    expect(main.others.sort()).toEqual(["p", "q", "r"]);
    // q links chain a-b with chain c (through r): one affinity edge between the chains
    expect(main.affinity).toHaveLength(1);
    // p is nearest the valve f; q is as near a as f, and a comes first
    expect([main.attached.get("f"), main.attached.get("a"), main.attached.get("g")]).toEqual([1, 1, 1]);
    expect(st).toMatchObject({ backbone: [], others: ["s", "t"] });
    expect(loose).toMatchObject({ backbone: [], others: ["x", "y"], loose: true });
  });

  it("batches variables by the chain they are near, at most `max` each", () => {
    const near = new Map([["u", 2], ["v", 1], ["w", 1], ["z", 2]]);
    expect(batches({ others: ["u", "v", "w", "z", "k"], near }, 2)).toEqual([["k", "v"], ["w", "u"], ["z"]]);
  });
});

describe("two-phase layout", { timeout: 60_000 }, () => {
  it("lines up a chain, keeps clouds level with their valves and leaves no overlaps", async () => {
    const g = graph();
    const r = await twoPhaseLayout(g, elk);
    const at = (id: string) => r.positions.get(id)!;
    expect(at("a").y).toBe(at("b").y);
    expect(at("f").y).toBe(at("a").y);
    expect(at("f").x).toBeGreaterThan(at("a").x);
    expect(at("b").x).toBeGreaterThan(at("f").x);
    expect(at("cloud:g:source").y).toBe(at("g").y);
    const size = new Map(g.nodes.map((x) => [x.id, x]));
    const boxes = [...r.positions].map(([id, q]) => ({ id, ...q, w: size.get(id)!.w, h: size.get(id)!.h, group: "" }));
    expect(overlappingPairs(boxes)).toEqual([]);
    for (const b of boxes) {
      expect(b.x - b.w / 2).toBeGreaterThanOrEqual(-0.01);
      expect(b.y - b.h / 2).toBeGreaterThanOrEqual(-0.01);
      expect(b.x + b.w / 2).toBeLessThanOrEqual(r.w + 0.01);
    }
  });

  it("is deterministic: the same graph gives the same drawing", async () => {
    const vars = varsOf(fixture("workforce-import"));
    const ids = [...vars.keys()];
    const a = await twoPhaseLayout(layoutGraph(ids, vars), elk);
    const b = await twoPhaseLayout(layoutGraph(ids, vars), new ELK() as ElkApi);
    expect(JSON.stringify([...b.positions])).toBe(JSON.stringify([...a.positions]));
  }, 60_000);

  it("a graph with nothing to lay out gives an empty drawing", async () => {
    expect(await twoPhaseLayout({ nodes: [], pipes: [], links: [] }, elk)).toEqual({ positions: new Map(), w: 0, h: 0 });
  });

  it("settle: VPSC first, the nearest free spot when only fixed boxes could make room", () => {
    const size = new Map([["l", { w: 100, h: 30 }], ["m", { w: 100, h: 30 }], ["k", { w: 100, h: 30 }]]);
    const pos = new Map([["l", { x: 0, y: 0 }], ["m", { x: 104, y: 0 }], ["k", { x: 52, y: 0 }]]);
    // k is caught between two fixed boxes; a fixed wall above and below too
    const walls = [{ id: "w1", x: 52, y: -40, w: 400, h: 40, group: "", fixed: true }, { id: "w2", x: 52, y: 40, w: 400, h: 40, group: "", fixed: true }];
    settle(["l", "m", "k"], new Set(["k"]), pos, size, walls);
    const boxes = [...pos].map(([id, q]) => ({ id, ...q, ...size.get(id)!, group: "" }));
    expect(overlappingPairs([...boxes, ...walls])).toEqual([]);
    expect(pos.get("l")).toEqual({ x: 0, y: 0 });
  });

  it("freeSpot returns the point itself when it is free, else a spot clear of the others", () => {
    expect(freeSpot({ x: 0, y: 0 }, { w: 10, h: 10 }, [])).toEqual({ x: 0, y: 0 });
    const others = [{ id: "o", x: 0, y: 0, w: 50, h: 50, group: "" }];
    const q = freeSpot({ x: 0, y: 0 }, { w: 10, h: 10 }, others);
    expect(Math.abs(q.x) >= 30 || Math.abs(q.y) >= 30).toBe(true);
  });
});

describe("two-phase layout for lenses", { timeout: 60_000 }, () => {
  /** A variable with three causes, each with two causes of its own (what drives `z`, 2 steps). */
  const tree = (): LGraph => {
    const nodes = [n("z", "aux")], links: LGraph["links"] = [];
    for (const i of [1, 2, 3]) {
      nodes.push(n(`c${i}`, "aux"));
      links.push({ from: `c${i}`, to: "z" });
      for (const j of [1, 2]) { nodes.push(n(`c${i}${j}`, "aux")); links.push({ from: `c${i}${j}`, to: `c${i}` }); }
    }
    return { nodes, pipes: [], links };
  };
  const offset = (r: { positions: Map<string, { x: number; y: number }>; w: number; h: number }, id: string) => {
    const q = r.positions.get(id)!;
    return Math.hypot((q.x - r.w / 2) / (r.w / 2), (q.y - r.h / 2) / (r.h / 2)) / Math.SQRT2;
  };

  it("the focus of a block with no stock goes in the middle, its causes round it, no overlaps", async () => {
    const plain = await twoPhaseLayout(tree(), elk);
    const lens = await twoPhaseLayout(tree(), elk, { focus: ["z"] });
    expect(offset(plain, "z")).toBeGreaterThan(0.5);          // layered: at one side
    expect(offset(lens, "z")).toBeLessThan(0.2);
    const boxes = tree().nodes.map((x) => ({ id: x.id, ...lens.positions.get(x.id)!, w: x.w, h: x.h, group: "" }));
    expect(overlappingPairs(boxes)).toEqual([]);
    // the next step out is further from the focus than the first
    const d = (a: string) => Math.hypot(lens.positions.get(a)!.x - lens.positions.get("z")!.x, lens.positions.get(a)!.y - lens.positions.get("z")!.y);
    expect(d("c11")).toBeGreaterThan(d("c1"));
  });

  it("compare: the plain layered drawing is kept when it crosses less, else the two-phase one", async () => {
    const g = graph();
    const two = await twoPhaseLayout(g, elk);
    const flat = await layeredDrawing(g, elk);
    const best = await twoPhaseLayout(g, elk, { compare: true });
    const score = (r: typeof two) => { const m = graphMetrics(g, r.positions); return m.crossings + m.unlevel + 2 * m.detours; };
    expect(score(best)).toBe(Math.min(score(two), score(flat)));
    expect([two.positions, flat.positions]).toContainEqual(best.positions);
    const boxes = g.nodes.map((x) => ({ id: x.id, ...flat.positions.get(x.id)!, w: x.w, h: x.h, group: "" }));
    expect(overlappingPairs(boxes)).toEqual([]);
  });

  it("compare: skipped for a graph of fewer than three or more than COMPARE_MAX nodes", async () => {
    const small: LGraph = { nodes: [n("a", "aux"), n("b", "aux")], pipes: [], links: [{ from: "a", to: "b" }] };
    expect(await twoPhaseLayout(small, elk, { compare: true })).toEqual(await twoPhaseLayout(small, elk));
    const big: LGraph = { nodes: Array.from({ length: COMPARE_MAX + 1 }, (_, i) => n(`v${i}`, "aux", 60, 20)), pipes: [], links: [] };
    expect(await twoPhaseLayout(big, elk, { compare: true })).toEqual(await twoPhaseLayout(big, elk));
  });

  it("graphMetrics: crossings, stocks out of level, pipes going round, link length", () => {
    const g: LGraph = { nodes: [n("a", "stock", 128, 96), n("b", "stock", 128, 96), n("f", "flow", 90, 42), n("p", "aux"), n("q", "aux")],
      pipes: [{ flow: "f", source: "a", sink: "b" }], links: [{ from: "p", to: "q" }] };
    const at = (xs: Record<string, [number, number]>) => new Map(Object.entries(xs).map(([k, [x, y]]) => [k, { x, y }]));
    expect(graphMetrics(g, at({ a: [0, 0], b: [400, 0], f: [200, 0], p: [100, -100], q: [100, 100] })))
      .toEqual({ crossings: 1, unlevel: 0, detours: 0, linkLength: 200 });
    // b lower than a; the valve under a: the pipe goes down and back
    const m = graphMetrics(g, at({ a: [0, 0], b: [400, 50], f: [0, 200], p: [500, 0], q: [600, 0] }));
    expect([m.crossings, m.unlevel, m.detours]).toEqual([0, 1, 1]);
    // a pipe whose ends aren't drawn isn't measured
    expect(graphMetrics(g, at({ f: [0, 0] }))).toEqual({ crossings: 0, unlevel: 0, detours: 0, linkLength: 0 });
  });
});

describe("incremental placement", { timeout: 60_000 }, () => {
  it("places several new variables near their neighbours, apart from everything; nothing else moves", async () => {
    const p = fixture("teacup");
    const c = p.doc.components[0];
    const add = (name: string, deps: string[]) => p.doc.variables.push({ ...newVariable("auxiliary", name, c), equation: deps.join(" + "), deps });
    add("new_a", ["room_temperature", "teacup_temperature"]);
    add("new_b", ["room_temperature", "teacup_temperature"]);       // the same barycentre as new_a
    add("new_c", ["new_a"]);
    const before = JSON.stringify(p.layout);
    const vars = varsOf(p);
    const plan = await planPlacement(p, vars, {});
    expect(Object.keys(plan.nodes).sort()).toEqual(["new_a", "new_b", "new_c"]);
    expect(JSON.stringify(p.layout)).toBe(before);
    const boxes = p.doc.variables.map((v) => ({ id: v.id, ...varRect(v, plan.nodes[v.id] ?? p.layout.nodes[v.id], p.layout), group: "" }));
    expect(overlappingPairs(boxes)).toEqual([]);
    const mid = { x: (p.layout.nodes.room_temperature.x + p.layout.nodes.teacup_temperature.x) / 2, y: (p.layout.nodes.room_temperature.y + p.layout.nodes.teacup_temperature.y) / 2 };
    for (const id of ["new_a", "new_b"]) expect(Math.hypot(plan.nodes[id].x - mid.x, plan.nodes[id].y - mid.y)).toBeLessThan(200);
  });

  it("a new flow between two stocks sits between them; a flow from nowhere gets its clouds", async () => {
    const p = fixture("teacup");
    const c = p.doc.components[0];
    p.doc.variables.push({ ...newVariable("stock", "jug", c), deps: [] });
    p.layout.nodes.jug = { x: p.layout.nodes.teacup_temperature.x + 600, y: p.layout.nodes.teacup_temperature.y };
    p.doc.variables.push({ ...newVariable("flow", "pour", c), deps: [] }, { ...newVariable("flow", "rain", c), deps: [] });
    const cup = p.doc.variables.find((v) => v.id === "teacup_temperature")!;
    cup.outflows = [...(cup.outflows ?? []), "pour"];
    p.doc.variables.find((v) => v.id === "jug")!.inflows = ["pour", "rain"];
    const plan = await planPlacement(p, varsOf(p), {});
    const a = p.layout.nodes.teacup_temperature, b = p.layout.nodes.jug;
    expect(plan.nodes.pour.x).toBeGreaterThan(a.x);
    expect(plan.nodes.pour.x).toBeLessThan(b.x);
    expect(plan.clouds["rain:source"]).toBeTruthy();
    expect(plan.clouds["pour:source"]).toBeUndefined();
  });
});

describe("layout metrics", () => {
  it("counts crossings, link length, level stocks and overlaps", () => {
    const P = (x: number, y: number) => ({ x, y });
    expect(countCrossings([[P(0, 0), P(10, 10), "a", "b"], [P(0, 10), P(10, 0), "c", "d"]])).toBe(1);
    expect(countCrossings([[P(0, 0), P(10, 10), "a", "b"], [P(0, 10), P(10, 0), "b", "d"]])).toBe(0);   // meet at b
    const p = fixture("teacup");
    const vars = varsOf(p);
    const m = layoutMetrics(vars, [...vars.keys()], (id) => p.layout.nodes[id] ?? p.layout.clouds[id.replace(/^cloud:/, "")]);
    expect(m.overlaps).toBe(0);
    expect(m.linkLength).toBeGreaterThan(0);
    expect(m.nodes).toBe(8);                                 // seven variables and the cloud
    const stacked = layoutMetrics(vars, [...vars.keys()], () => ({ x: 0, y: 0 }));
    expect(stacked.overlaps).toBeGreaterThan(0);
  });
});
