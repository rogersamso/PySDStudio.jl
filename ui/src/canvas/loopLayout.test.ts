// A feedback loop drawn as a circle (loopLayout.ts): runs and chains, the circle, neighbours
// outside it, the bends of its arrows, and the worker's choice of drawing (layoutJob.ts).
import { describe, expect, it } from "vitest";
import ELK from "elkjs/lib/elk.bundled.js";
import type { ELK as ElkApi } from "elkjs/lib/elk-api";
import { overlappingPairs } from "./overlaps";
import { joinRuns, loopBends, loopLayout, loopRuns, R_MIN, VALVE_PAIR } from "./loopLayout";
import { pipeRoute } from "./geometry";
import { DETOUR_MIN, pipeDetour } from "./layoutMetrics";
import { runLayout } from "./layoutJob";
import type { LGraph, LNode } from "./twoPhase";

const aux = (id: string, w = 100): LNode => ({ id, w, h: 28, kind: "aux" });
const stock = (id: string): LNode => ({ id, w: 120, h: 80, kind: "stock" });
const flow = (id: string): LNode => ({ id, w: 90, h: 26, kind: "flow" });
const cloud = (id: string): LNode => ({ id, w: 40, h: 40, kind: "cloud" });
const ring = (ids: string[]) => ids.map((from, i) => ({ from, to: ids[(i + 1) % ids.length] }));

/** The flows whose pipes turn back (layoutMetrics' detours). */
function detours(g: LGraph, pos: Map<string, { x: number; y: number }>): string[] {
  const rect = (id: string) => ({ ...pos.get(id)!, w: g.nodes.find((n) => n.id === id)!.w, h: g.nodes.find((n) => n.id === id)!.h });
  return g.pipes.filter((p) => [p.flow, p.source, p.sink].every((id) => pos.has(id)))
    .filter((p) => pipeDetour(pipeRoute(rect(p.source), pos.get(p.flow)!, rect(p.sink))) > DETOUR_MIN).map((p) => p.flow);
}

function noOverlaps(g: LGraph, pos: Map<string, { x: number; y: number }>) {
  const boxes = g.nodes.map((n) => ({ id: n.id, ...pos.get(n.id)!, w: n.w, h: n.h, group: "" }));
  expect(overlappingPairs(boxes, 0)).toEqual([]);
}

describe("loopRuns / joinRuns", () => {
  it("a loop of auxiliaries: one run each", () => {
    const g: LGraph = { nodes: ["a", "b", "c"].map((id) => aux(id)), pipes: [], links: ring(["a", "b", "c"]) };
    expect(loopRuns(g, ["a", "b", "c"])).toEqual([["a"], ["b"], ["c"]]);
    expect(loopRuns(g, ["a"])).toEqual([["a"]]);
    expect(loopRuns(g, ["x"])).toEqual([]);
  });

  it("a stock and its flow in a row are one run; the run doesn't wrap round", () => {
    // S → A → F, F the outflow of S; the loop listed from F
    const g: LGraph = { nodes: [stock("S"), aux("A"), flow("F"), cloud("c")], pipes: [{ flow: "F", source: "S", sink: "c" }], links: [{ from: "S", to: "A" }, { from: "A", to: "F" }] };
    expect(loopRuns(g, ["F", "S", "A"])).toEqual([["F", "S"], ["A"]]);
    expect(loopRuns(g, ["S", "A", "F"])).toEqual([["A"], ["F", "S"]]);
  });

  it("the whole loop one chain (a stock and its flow): one run", () => {
    const g: LGraph = { nodes: [stock("S"), flow("F"), cloud("c")], pipes: [{ flow: "F", source: "S", sink: "c" }], links: [{ from: "S", to: "F" }] };
    expect(loopRuns(g, ["S", "F"])).toEqual([["S", "F"]]);
  });

  it("a variable between two runs that a pipe joins: one chain with a bump", () => {
    // F0 → S1, S1 → A → F1 (outflow of S1 into S2), S2 → B → F0
    const g: LGraph = {
      nodes: [flow("F0"), stock("S1"), aux("A"), flow("F1"), stock("S2"), aux("B"), cloud("c")],
      pipes: [{ flow: "F0", source: "c", sink: "S1" }, { flow: "F1", source: "S1", sink: "S2" }],
      links: [{ from: "S1", to: "A" }, { from: "A", to: "F1" }, { from: "S2", to: "B" }, { from: "B", to: "F0" }],
    };
    const runs = joinRuns(g, loopRuns(g, ["F0", "S1", "A", "F1", "S2", "B"]));
    expect(runs.map((u) => u.loop)).toEqual([["F0", "S1", "A", "F1", "S2"], ["B"]]);
    expect([...runs[0].bumps]).toEqual(["A"]);
  });

  it("a flow back between two stocks of a chain: drawn beside the other one", () => {
    // S1 → F1 → S2 → F2 → S1 (F2 runs S2 → S1)
    const g: LGraph = {
      nodes: [stock("S1"), flow("F1"), stock("S2"), flow("F2")],
      pipes: [{ flow: "F1", source: "S1", sink: "S2" }, { flow: "F2", source: "S2", sink: "S1" }],
      links: [{ from: "S1", to: "F1" }, { from: "S2", to: "F2" }],
    };
    const [run] = joinRuns(g, loopRuns(g, ["F2", "S1", "F1", "S2"]));
    expect([...run.parallel]).toEqual(["F2"]);
    const r = loopLayout(g, ["F2", "S1", "F1", "S2"]);
    const p = r.positions;
    // the stocks level; the two valves side by side across their line, half VALVE_PAIR each side,
    // both inside the stocks' height: both pipes straight
    expect(p.get("S1")!.y).toBe(p.get("S2")!.y);
    expect(p.get("F2")!.x).toBeGreaterThan(Math.min(p.get("S1")!.x, p.get("S2")!.x));
    expect(p.get("F2")!.x).toBeLessThan(Math.max(p.get("S1")!.x, p.get("S2")!.x));
    const off = (f: string) => p.get(f)!.y - p.get("S1")!.y;
    expect(Math.abs(off("F1"))).toBe(VALVE_PAIR / 2);
    expect(off("F2")).toBe(-off("F1"));
    expect(detours(g, p)).toEqual([]);
    noOverlaps(g, p);
  });
});

describe("loopLayout", () => {
  const ids = ["a", "b", "c", "d", "e", "f"];
  const g: LGraph = { nodes: ids.map((id) => aux(id, 90 + id.charCodeAt(0) % 3 * 20)), pipes: [], links: ring(ids) };

  it("auxiliaries round a circle, clockwise from the top, the middle free; arrows bent outwards", () => {
    const r = loopLayout(g, ids);
    expect(r.circle.r).toBeGreaterThanOrEqual(R_MIN);
    const ang = ids.map((id) => { const q = r.positions.get(id)!; return Math.atan2(q.y - r.circle.y, q.x - r.circle.x); });
    // each on the circle (give or take the overlap removal)
    for (const id of ids) {
      const q = r.positions.get(id)!;
      expect(Math.abs(Math.hypot(q.x - r.circle.x, q.y - r.circle.y) - r.circle.r)).toBeLessThan(r.circle.r * 0.25);
    }
    // the first at the top, then clockwise (angles growing, on screen y points down)
    expect(ang[0]).toBeCloseTo(-Math.PI / 2, 0);
    const unwrapped = ang.map((a) => (a < ang[0] - 1e-6 ? a + 2 * Math.PI : a));
    for (let i = 1; i < ids.length; i++) expect(unwrapped[i]).toBeGreaterThan(unwrapped[i - 1]);
    noOverlaps(g, r.positions);
    // every link of the loop gets a bend, and a positive bend means outwards for its direction
    expect(Object.keys(r.bends).sort()).toEqual(ring(ids).map((l) => `${l.from}->${l.to}`).sort());
    for (const l of ring(ids)) {
      const p = r.positions.get(l.from)!, q = r.positions.get(l.to)!, b = r.bends[`${l.from}->${l.to}`];
      const len = Math.hypot(q.x - p.x, q.y - p.y), nx = -(q.y - p.y) / len, ny = (q.x - p.x) / len;
      const mid = { x: (p.x + q.x) / 2 + nx * b * len / 4, y: (p.y + q.y) / 2 + ny * b * len / 4 };
      expect(Math.hypot(mid.x - r.circle.x, mid.y - r.circle.y)).toBeGreaterThan(Math.hypot((p.x + q.x) / 2 - r.circle.x, (p.y + q.y) / 2 - r.circle.y));
    }
    // the drawing starts at 0,0 and holds everything
    for (const q of r.positions.values()) { expect(q.x).toBeGreaterThanOrEqual(0); expect(q.y).toBeGreaterThanOrEqual(0); expect(q.x).toBeLessThanOrEqual(r.w); expect(q.y).toBeLessThanOrEqual(r.h); }
  });

  it("same graph, same drawing", () => {
    expect([...loopLayout(g, ids).positions]).toEqual([...loopLayout(g, ids).positions]);
  });

  it("a stock and its flow stay a straight chain, the cloud continuing it", () => {
    const g2: LGraph = {
      nodes: [stock("S"), aux("A"), aux("B"), flow("F"), cloud("cloud:F:sink")],
      pipes: [{ flow: "F", source: "S", sink: "cloud:F:sink" }],
      links: [{ from: "S", to: "A" }, { from: "A", to: "B" }, { from: "B", to: "F" }],
    };
    const r = loopLayout(g2, ["S", "A", "B", "F"]);
    const p = r.positions;
    const same = (a: string, b: string) => p.get(a)!.y === p.get(b)!.y || p.get(a)!.x === p.get(b)!.x;
    expect(same("F", "S")).toBe(true);
    expect(same("F", "cloud:F:sink")).toBe(true);
    noOverlaps(g2, p);
    // the stock's link to its own flow is no loop link here; the others follow the circle
    expect(Object.keys(r.bends).sort()).toEqual(["A->B", "B->F", "S->A"]);
  });

  it("a lone chain (a stock and its outflow): the closing arrow arcs above it, the mark between", () => {
    const g3: LGraph = { nodes: [stock("S"), flow("F"), cloud("cloud:F:sink")], pipes: [{ flow: "F", source: "S", sink: "cloud:F:sink" }], links: [{ from: "S", to: "F" }] };
    const r = loopLayout(g3, ["S", "F"]);
    const s = r.positions.get("S")!, f = r.positions.get("F")!;
    expect(s.y).toBe(f.y);
    expect(r.circle.y).toBeLessThan(s.y);
    // the arc's middle is above the chain
    const b = r.bends["S->F"], dx = f.x - s.x, dy = f.y - s.y, len = Math.hypot(dx, dy);
    expect((s.y + f.y) / 2 + (dx / len) * b * len / 4).toBeLessThan(s.y);
  });

  it("a variable that only touches the loop goes outside the circle, near what it touches", () => {
    const g4: LGraph = { nodes: [...g.nodes, aux("n"), aux("m")], pipes: [], links: [...ring(ids), { from: "n", to: "c" }, { from: "m", to: "n" }] };
    const r = loopLayout(g4, ids);
    const d = (id: string) => { const q = r.positions.get(id)!; return Math.hypot(q.x - r.circle.x, q.y - r.circle.y); };
    expect(d("n")).toBeGreaterThan(r.circle.r);
    expect(d("m")).toBeGreaterThan(d("n"));
    const c = r.positions.get("c")!, n = r.positions.get("n")!, a = r.positions.get("a")!;
    expect(Math.hypot(n.x - c.x, n.y - c.y)).toBeLessThan(Math.hypot(n.x - a.x, n.y - a.y));
    noOverlaps(g4, r.positions);
  });

  it("flows off the loop: straight out of their stock on the circle, their clouds further out", () => {
    const g5: LGraph = {
      nodes: [stock("S"), aux("A"), aux("B"), flow("F"), cloud("cloud:F:source"), flow("G"), cloud("cloud:G:sink"), flow("H"), cloud("cloud:H:sink"), aux("Z"), flow("K"), cloud("k1"), cloud("k2")],
      pipes: [{ flow: "F", source: "cloud:F:source", sink: "S" }, { flow: "G", source: "S", sink: "cloud:G:sink" }, { flow: "H", source: "S", sink: "cloud:H:sink" },
        { flow: "K", source: "k1", sink: "k2" }],
      links: [{ from: "S", to: "A" }, { from: "A", to: "B" }, { from: "B", to: "F" }, { from: "S", to: "G" }, { from: "S", to: "H" }, { from: "Z", to: "K" }, { from: "A", to: "Z" }],
    };
    const r = loopLayout(g5, ["S", "A", "B", "F"]);
    const p = r.positions;
    const inLine = (a: string, b: string) => Math.abs(p.get(a)!.y - p.get(b)!.y) < 1 || Math.abs(p.get(a)!.x - p.get(b)!.x) < 1;
    expect(inLine("G", "cloud:G:sink")).toBe(true);
    expect(inLine("K", "k1") && inLine("K", "k2")).toBe(true);
    noOverlaps(g5, p);
  });

  it("a flow off the loop between two stocks on it: beside the loop's flow between them, both pipes straight", () => {
    // the loop S1 → F1 → S2 → A → S1; G (another loop's) also runs S1 → S2
    const g7: LGraph = {
      nodes: [stock("S1"), flow("F1"), stock("S2"), aux("A"), flow("G"), aux("B")],
      pipes: [{ flow: "F1", source: "S1", sink: "S2" }, { flow: "G", source: "S1", sink: "S2" }],
      links: [{ from: "S1", to: "F1" }, { from: "S2", to: "A" }, { from: "A", to: "S1" }, { from: "B", to: "G" }, { from: "S2", to: "B" }],
    };
    const p = loopLayout(g7, ["S1", "F1", "S2", "A"]).positions;
    const g = p.get("G")!, s1 = p.get("S1")!, s2 = p.get("S2")!;
    expect(g.x).toBeGreaterThan(Math.min(s1.x, s2.x));
    expect(g.x).toBeLessThan(Math.max(s1.x, s2.x));
    expect(detours(g7, p)).toEqual([]);
    noOverlaps(g7, p);
    // with no flow of the loop between them: halfway, on their line
    const g8: LGraph = { ...g7, pipes: [{ flow: "G", source: "S1", sink: "S2" }], nodes: g7.nodes.filter((n) => n.id !== "F1"),
      links: [{ from: "S1", to: "A" }, { from: "A", to: "S2" }, { from: "S2", to: "S1" }, { from: "B", to: "G" }, { from: "S2", to: "B" }] };
    const q = loopLayout(g8, ["S1", "A", "S2"]).positions;
    expect(detours(g8, q)).toEqual([]);
  });

  it("two flows out of a stock on the circle to the same stock off it: side by side, both straight", () => {
    const g9: LGraph = {
      nodes: [stock("S"), aux("A"), aux("B"), stock("T"), flow("F"), flow("G")],
      pipes: [{ flow: "F", source: "S", sink: "T" }, { flow: "G", source: "S", sink: "T" }],
      links: ring(["S", "A", "B"]).concat([{ from: "A", to: "F" }, { from: "B", to: "G" }]),
    };
    const p = loopLayout(g9, ["S", "A", "B"]).positions;
    expect(detours(g9, p)).toEqual([]);
    noOverlaps(g9, p);
  });

  it("a flow off the loop between a stock off it and clouds: each cloud on the far side of the valve from the stock", () => {
    const g10: LGraph = {
      nodes: [aux("A"), aux("B"), aux("C"), stock("T"), flow("F"), cloud("cloud:F:sink"), flow("G"), cloud("cloud:G:source")],
      pipes: [{ flow: "F", source: "T", sink: "cloud:F:sink" }, { flow: "G", source: "cloud:G:source", sink: "T" }],
      links: ring(["A", "B", "C"]).concat([{ from: "A", to: "T" }, { from: "T", to: "F" }, { from: "T", to: "G" }]),
    };
    const p = loopLayout(g10, ["A", "B", "C"]).positions;
    expect(detours(g10, p)).toEqual([]);
    noOverlaps(g10, p);
  });

  it("variables linked to nothing still get a place, outside", () => {
    const g6: LGraph = { nodes: [...g.nodes, aux("lone")], pipes: [], links: ring(ids) };
    const r = loopLayout(g6, ids);
    const q = r.positions.get("lone")!;
    expect(Math.hypot(q.x - r.circle.x, q.y - r.circle.y)).toBeGreaterThan(r.circle.r);
  });

  it("loopBends: no bend for a link the graph doesn't have, a stock's link to its own flow clears the pipe", () => {
    const g7: LGraph = { nodes: [stock("S"), flow("F"), aux("A"), cloud("c")], pipes: [{ flow: "F", source: "S", sink: "c" }], links: [{ from: "S", to: "F" }, { from: "F", to: "A" }] };
    const pos = new Map([["S", { x: 0, y: 0 }], ["F", { x: 200, y: 0 }], ["A", { x: 100, y: 200 }]]);
    const b = loopBends(g7, ["S", "F", "A"], pos, { x: 100, y: 80, r: 120 });
    expect(Object.keys(b).sort()).toEqual(["F->A", "S->F"]);
    expect(Math.abs(b["S->F"])).toBe(0.8);
  });
});

describe("runLayout", () => {
  const elk = new ELK() as ElkApi;
  it("a loop is drawn as a circle; a loop not in the graph, or no loop, by the two-phase layout", async () => {
    const g: LGraph = { nodes: ["a", "b", "c"].map((id) => aux(id)), pipes: [], links: ring(["a", "b", "c"]) };
    expect((await runLayout(g, elk, { loop: ["a", "b", "c"] })).circle).toBeTruthy();
    expect((await runLayout(g, elk, { loop: ["a", "x"] })).circle).toBeUndefined();
    const plain = await runLayout(g, elk);
    expect(plain.circle).toBeUndefined();
    expect(plain.positions.size).toBe(3);
  });
});
