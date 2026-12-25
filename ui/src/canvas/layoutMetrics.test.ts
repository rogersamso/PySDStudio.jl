// Layout measures: crossings, pipe detours and elbows.
import { describe, expect, it } from "vitest";
import type { Variable } from "../doc/types";
import { fixture } from "../test/fixtures";
import { nodeSize } from "./geometry";
import { countCrossings, DETOUR_MIN, layoutMetrics, pipeDetour } from "./layoutMetrics";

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
