import { describe, expect, it } from "vitest";
import { axisLabel, buildPlotData, elementAllowed, tableRows } from "../plotData";
import type { Variable } from "../../doc/types";

const v = (id: string, unit: string, dims: string[] = []): Variable => ({ id, name: id, component: "c", kind: "stock", dims, unit });
const vars = new Map([["prey", v("prey", "animal")], ["pred", v("pred", "animal")], ["pop", v("pop", "person", ["region"])]]);

describe("plot data", () => {
  it("colours follow the variable, dashes follow the run", () => {
    const d = buildPlotData({
      runs: [
        { id: "r2", name: "B", data: { time: [0, 1], series: { prey: { "": [1, 2] }, pred: { "": [3, 4] } } } },
        { id: "r1", name: "A", data: { time: [0, 1], series: { prey: { "": [5, 6] }, pred: { "": [7, 8] } } } },
      ],
      ids: ["prey", "pred"], vars, elements: () => [], timeUnit: "yr",
    });
    expect(d.series.map((s) => [s.label, s.color, s.dash])).toEqual([
      ["prey · B", 0, 0], ["pred · B", 1, 0], ["prey · A", 0, 1], ["pred · A", 1, 1]]);
    expect(axisLabel(d.series)).toBe("animal");
  });
  it("aligns runs with different time axes", () => {
    const d = buildPlotData({
      runs: [
        { id: "a", name: "a", data: { time: [0, 2], series: { prey: { "": [1, 3] } } } },
        { id: "b", name: "b", data: { time: [0, 1, 2], series: { prey: { "": [1, 2, 3] } } } },
      ],
      ids: ["prey"], vars, elements: () => [], timeUnit: "",
    });
    expect(d.time).toEqual([0, 1, 2]);
    expect(d.series[0].values).toEqual([1, null, 3]);
  });
  it("filters array elements per dimension", () => {
    expect(elementAllowed("north,small", [["north"], undefined])).toBe(true);
    expect(elementAllowed("south,small", [["north"], undefined])).toBe(false);
    const d = buildPlotData({
      runs: [{ id: "a", name: "a", data: { time: [0], series: { pop: { north: [1], south: [2] } } } }],
      ids: ["pop"], vars, elements: () => [["south"]], timeUnit: "",
    });
    expect(d.series.map((s) => s.label)).toEqual(["pop[south]"]);
  });
  it("mixed units and table striding", () => {
    expect(axisLabel([{ unit: "a" }, { unit: "b" }] as never)).toBe("mixed units");
    const rows = tableRows({ time: Array.from({ length: 1001 }, (_, i) => i), series: [], timeUnit: "" }, 100);
    expect(rows.length).toBeLessThanOrEqual(102);
    expect(rows.at(-1)).toBe(1000);
  });
});
