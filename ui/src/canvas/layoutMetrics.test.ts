// Layout measures: crossings, pipe detours and elbows.
import { describe, expect, it } from "vitest";
import type { Variable } from "../doc/types";
import { fixture } from "../test/fixtures";
import { nodeSize } from "./geometry";
import { countCrossings, countLabelOverlaps, curvePieces, DETOUR_MIN, layoutMetrics, pipeDetour, segmentCrossesBox } from "./layoutMetrics";

const P = (x: number, y: number) => ({ x, y });

describe("pipeDetour", () => {
  it("0 for a straight pipe or a staircase that always heads the same way", () => {
    expect(pipeDetour([P(0, 0), P(100, 0)])).toBe(0);
    expect(pipeDetour([P(0, 0), P(50, 0), P(50, 40), P(100, 40)])).toBe(0);
    expect(pipeDetour([P(0, 0)])).toBe(0);
  });
  it("the length that turns back: round a stock, past the valve and back", () => {
    // out of the tank's left side, round its top, then right
    expect(pipeDetour([P(0, 0), P(-30, 0), P(-30, -60), P(200, -60), P(200, 0)])).toBe(180);
    expect(pipeDetour([P(0, 0), P(0, 20), P(100, 20), P(100, 0)])).toBe(40);
  });
});

describe("countCrossings", () => {
  it("counts lines that cross, not lines that meet at a node", () => {
    expect(countCrossings([[P(0, 0), P(10, 10), "a", "b"], [P(0, 10), P(10, 0), "c", "d"]])).toBe(1);
    expect(countCrossings([[P(0, 0), P(10, 10), "a", "b"], [P(10, 10), P(20, 0), "b", "d"]])).toBe(0);
  });
});

describe("layoutMetrics: pipes", () => {
  const p = fixture("teacup");
  const vars = new Map(p.doc.variables.map((v) => [v.id, v] as [string, Variable]));
  const ids = [...vars.keys()];
  const L = p.layout;
  const at = (over: Record<string, { x: number; y: number }> = {}) => (id: string) =>
    over[id] ?? (id === "cloud:heat_loss_to_room:sink" ? L.clouds["heat_loss_to_room:sink"] : L.nodes[id]);
  const size = (v: Variable) => nodeSize(v, L.nodes[v.id]);

  it("teacup as drawn: its one pipe straight, no detour, no elbow", () => {
    const m = layoutMetrics(vars, ids, at(), { size, pipe: (f) => L.flows[f]?.points });
    expect([m.detours, m.bends, m.chains]).toEqual([0, 0, 0]);
  });

  it("a valve under the tank: the pipe goes down, along and up to the cloud, a detour", () => {
    const m = layoutMetrics(vars, ids, at({ heat_loss_to_room: P(360, 300) }), { size });
    expect(m.detours).toBe(1);
    expect(m.bends).toBeGreaterThan(0);
  });

  it("a pipe end that isn't drawn (no cloud position): the pipe isn't measured", () => {
    const m = layoutMetrics(vars, ids, (id) => (id.startsWith("cloud:") ? undefined : L.nodes[id]));
    expect([m.detours, m.bends]).toEqual([0, 0]);
    expect(DETOUR_MIN).toBeGreaterThan(0);
  });
});

describe("lines over names", () => {
  const box = { id: "b", x: 50, y: 0, w: 40, h: 20, group: "" };
  it("segmentCrossesBox: through, beside, along an edge, ending inside", () => {
    expect(segmentCrossesBox(P(0, 0), P(100, 0), box)).toBe(true);
    expect(segmentCrossesBox(P(0, 30), P(100, 30), box)).toBe(false);
    expect(segmentCrossesBox(P(0, 10), P(100, 10), box)).toBe(false);       // along the edge
    expect(segmentCrossesBox(P(0, 0), P(50, 0), box)).toBe(true);          // ends inside
    expect(segmentCrossesBox(P(0, -50), P(0, 50), box)).toBe(false);        // vertical, beside
    expect(segmentCrossesBox(P(50, -50), P(50, 50), box)).toBe(true);       // vertical, through
    expect(segmentCrossesBox(P(0, 0), P(10, 0), box)).toBe(false);          // stops short
    expect(segmentCrossesBox(P(0, 0), P(100, 0), { ...box, w: 3 })).toBe(false);   // too thin to count
  });
  it("countLabelOverlaps: once per line and box, never the boxes a line joins", () => {
    const boxes = [box, { id: "a", x: 0, y: 0, w: 20, h: 20, group: "" }, { id: "c", x: 100, y: 0, w: 20, h: 20, group: "" }];
    expect(countLabelOverlaps([[P(0, 0), P(100, 0), "a", "c"]], boxes)).toBe(1);
    // the same link in two pieces over the box counts once
    expect(countLabelOverlaps([[P(0, 0), P(50, 0), "a", "c"], [P(50, 0), P(100, 0), "a", "c"]], boxes)).toBe(1);
    expect(countLabelOverlaps([[P(0, 0), P(50, 0), "a", "b"]], boxes)).toBe(0);
  });
  it("a bent link is measured along its curve", () => {
    const pts = curvePieces({ x: 0, y: 0, w: 10, h: 10 }, { x: 100, y: 0, w: 10, h: 10 }, 0.8);
    expect(pts.length).toBe(9);
    expect(Math.max(...pts.map((q) => q.y))).toBeGreaterThan(10);
    const p = fixture("teacup");
    const vars = new Map(p.doc.variables.map((v) => [v.id, v] as [string, Variable]));
    const L = p.layout;
    const at = (id: string) => (id === "cloud:heat_loss_to_room:sink" ? L.clouds["heat_loss_to_room:sink"] : L.nodes[id]);
    const straight = layoutMetrics(vars, [...vars.keys()], at);
    const bent = layoutMetrics(vars, [...vars.keys()], at, { bend: () => 0.5 });
    expect(bent.linkLength).toBe(straight.linkLength);
    expect(bent.labelOverlaps).toBeGreaterThanOrEqual(0);
  });
});
