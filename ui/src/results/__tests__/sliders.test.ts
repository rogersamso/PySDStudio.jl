import { describe, expect, it } from "vitest";
import { baseRun, changedParams, needsRunValue, niceStep, runValueOf, scalarValue, sliderFor, snap } from "../sliderValues";
import type { RunRecord, Variable } from "../../doc/types";

const param = (p: Partial<Variable>): Variable =>
  ({ id: "k", name: "k", component: "c", kind: "parameter", dims: [], unit: "1/yr", value: "0.5", ...p });

describe("slider steps", () => {
  it("niceStep rounds to 1-2-5", () => {
    expect(niceStep(0.013)).toBe(0.01);
    expect(niceStep(0.03)).toBe(0.02);
    expect(niceStep(0.04)).toBe(0.05);
    expect(niceStep(8)).toBe(10);
    expect(niceStep(250)).toBe(200);
    expect(niceStep(0)).toBe(1);
  });
  it("uses limits[2] as the step when given", () => {
    expect(sliderFor(param({ limits: [0, 1, 0.05] }))).toMatchObject({ min: 0, max: 1, step: 0.05, value: 0.5 });
  });
  it("derives a step from the range otherwise", () => {
    expect(sliderFor(param({ limits: [0, 2] }))?.step).toBe(0.02);
    expect(sliderFor(param({ value: "300", limits: [0, 1000] }))?.step).toBe(10);
  });
  it("fills infinite bounds from the value", () => {
    expect(sliderFor(param({ value: "70", limits: [-459.67, null] }))).toMatchObject({ min: -459.67, max: 140 });
    expect(sliderFor(param({ value: "10", limits: [0, null] }))).toMatchObject({ min: 0, max: 20 });
    expect(sliderFor(param({ value: "0.2", limits: [0, null] }))).toMatchObject({ min: 0, max: 1.2 });
    expect(sliderFor(param({ value: "-5", limits: [null, 0] }))).toMatchObject({ min: -10, max: 0 });
  });
  it("no slider without limits, for arrays, expressions or non-parameters", () => {
    expect(sliderFor(param({}))).toBeNull();
    expect(sliderFor(param({ limits: [0, 1], dims: ["region"] }))).toBeNull();
    expect(sliderFor(param({ limits: [0, 1], value: "a * 2" }))).toBeNull();
    expect(sliderFor(param({ limits: [0, 1], kind: "auxiliary" }))).toBeNull();
  });
  it("parses scalar values", () => {
    expect(scalarValue(param({ value: "1_000" }))).toBe(1000);
    expect(scalarValue(param({ value: "2.5e-3" }))).toBe(0.0025);
    expect(scalarValue(param({ value: "[1, 2]" }))).toBeNull();
  });
  it("snaps to the grid without float noise", () => {
    const s = { min: 0, max: 1, step: 0.1 };
    expect(snap(s, 0.30000000000000004)).toBe(0.3);
    expect(snap(s, 0.77)).toBe(0.8);
    expect(snap(s, 7)).toBe(1);
    expect(snap({ min: -459.67, max: 140, step: 5 }, 70)).toBe(70.33);
  });
  it("sends only changed values", () => {
    const specs = [sliderFor(param({ limits: [0, 1] }))!, sliderFor(param({ id: "m", value: "2", limits: [0, 4] }))!];
    expect(changedParams(specs, { k: 0.5, m: 3 })).toEqual({ m: 3 });
  });
  it("takes the value of an Excel constant from a run", () => {
    const xl = param({ value: 'constant(world, "k")', limits: [0, 10] });
    expect(needsRunValue(xl)).toBe(true);
    expect(needsRunValue(param({ limits: [0, 1] }))).toBe(false);
    expect(needsRunValue(param({ value: "x", limits: [0, 1], dims: ["r"] }))).toBe(false);
    expect(sliderFor(xl)).toBeNull();
    expect(sliderFor(xl, 4)).toMatchObject({ min: 0, max: 10, value: 4 });
    expect(sliderFor(param({ limits: [0, 1] }), 0.9)?.value).toBe(0.5);   // the file's number wins
    const data = { time: [0, 1], series: { k: { "": [4, 4] }, bad: { "": [null as unknown as number] } } };
    expect(runValueOf(data, "k")).toBe(4);
    expect(runValueOf(data, "bad")).toBeUndefined();
    expect(runValueOf(null, "k")).toBeUndefined();
  });
  it("the base run is the newest finished run that changed no parameter", () => {
    const r = (id: string, status: RunRecord["status"], params = {}): RunRecord => ({ id, name: id, status, createdAt: "", params });
    expect(baseRun([r("a", "done"), r("b", "done", { k: 2 }), r("c", "running")])).toBe("a");
    expect(baseRun([r("a", "done"), r("d", "done")])).toBe("d");
    expect(baseRun([r("b", "done", { k: 2 }), r("e", "error")])).toBeNull();
  });
});
