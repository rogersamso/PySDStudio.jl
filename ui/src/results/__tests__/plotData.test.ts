import { describe, expect, it } from "vitest";
import { axisLabel, buildPlotData, elementAllowed, fairShare, fmt, limitIds, MAX_PLOT_LINES, omittedNote, snappedFmt, snapZero, tableRows, valueRange } from "../plotData";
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
  it("draws at most MAX_PLOT_LINES lines of a huge array, and says how many it left out", () => {
    const big: Record<string, number[]> = {};
    for (let i = 0; i < 3920; i++) big[`e${i}`] = [i, i + 1];
    const d = buildPlotData({
      runs: [{ id: "a", name: "a", data: { time: [0, 1], series: { pop: big, prey: { "": [1, 2] } } } }],
      ids: ["prey", "pop"], vars, elements: () => [], timeUnit: "",
    });
    expect(d.series.length).toBe(MAX_PLOT_LINES);
    expect(d.series[0].label).toBe("prey");                 // the order of the ids is kept
    expect(d.omitted).toBe(3921 - MAX_PLOT_LINES);
  });
  it("shares the line budget between compared runs, with the same lines in each", () => {
    const els = (k: number) => Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`e${i}`, [k]]));
    const d = buildPlotData({
      runs: [1, 2, 3].map((k) => ({ id: `r${k}`, name: `R${k}`, data: { time: [0], series: { pop: els(k) } } })),
      ids: ["pop"], vars, elements: () => [], timeUnit: "", maxLines: 12,
    });
    expect(d.series.length).toBe(12);
    expect(d.omitted).toBe(6);
    const per = (r: string) => d.series.filter((s) => s.runId === r).map((s) => s.element);
    expect(per("r1")).toEqual(["e0", "e1", "e2", "e3"]);
    expect(per("r3")).toEqual(per("r1"));
  });
  it("shares the lines fairly between variables, small ones first served", () => {
    expect(fairShare([1, 3920], 60)).toEqual([1, 59]);
    expect(fairShare([464, 3920], 60)).toEqual([30, 30]);
    expect(fairShare([5, 40, 40], 60)).toEqual([5, 28, 27]);
    expect(fairShare([3, 3, 3], 2)).toEqual([1, 1, 0]);
    expect(fairShare([0, 2], 10)).toEqual([0, 2]);
    // a big array picked last still gets lines
    const big = Object.fromEntries(Array.from({ length: 500 }, (_, i) => [`e${i}`, [i]]));
    const d = buildPlotData({
      runs: [{ id: "a", name: "a", data: { time: [0], series: { pop: big, pred: big } } }],
      ids: ["pred", "pop"], vars, elements: () => [], timeUnit: "", maxLines: 10,
    });
    expect(d.series.filter((s) => s.varId === "pop").length).toBe(5);
    expect(d.omitted).toBe(990);
  });
  it("small plots leave nothing out", () => {
    const d = buildPlotData({
      runs: [{ id: "a", name: "a", data: { time: [0], series: { prey: { "": [1] } } } }],
      ids: ["prey"], vars, elements: () => [], timeUnit: "",
    });
    expect(d.omitted).toBe(0);
    expect(omittedNote(0, 0)).toBe("");
  });
  it("limits the variables fetched and names what is left out", () => {
    const ids = Array.from({ length: 500 }, (_, i) => `v${i}`);
    expect(limitIds(ids, 30)).toEqual({ ids: ids.slice(0, 30), omitted: 470 });
    expect(limitIds(["a"], 30)).toEqual({ ids: ["a"], omitted: 0 });
    expect(omittedNote(470, 0)).toBe("470 more variables not plotted: pick fewer variables or elements.");
    expect(omittedNote(1, 3860)).toBe("1 more variable not plotted; 3860 more lines not drawn: pick fewer variables or elements.");
  });
});

describe("float noise", () => {
  it("snapZero: noise next to the range's scale is 0, real values stay", () => {
    expect(snapZero(2.2e-16, 0, 1)).toBe(0);
    expect(snapZero(-3e-13, -500, 2000)).toBe(0);
    expect(snapZero(1e-9, 0, 1)).toBe(1e-9);
    expect(snapZero(2.2e-16, 2.2e-16, 2.2e-16)).toBe(0);     // flat run: absolute epsilon
    expect(snapZero(1e-6, 1e-6, 1e-6)).toBe(1e-6);
    expect(snapZero(1e-15, 0, 1e-14)).toBe(1e-15);           // tiny but meaningful scale
    expect(snapZero(Number.NaN, 0, 1)).toBeNaN();
  });
  it("valueRange skips null and non-finite; snappedFmt formats per series", () => {
    expect(valueRange([null, 3, Number.NaN, -1, undefined])).toEqual([-1, 3]);
    expect(valueRange([])).toEqual([Infinity, -Infinity]);
    const f = snappedFmt([1, 0.5, 2.2e-16]);
    expect([f(2.2e-16), f(0.5), f(null)]).toEqual(["0", "0.5", "–"]);
    expect(fmt(2.2e-16)).toBe("2.200e-16");
  });
});
