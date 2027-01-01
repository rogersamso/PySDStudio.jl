import { describe, expect, it } from "vitest";
import { initialResults, newestDone, reduce, runButtonState, runToReplace, startHeight, type Action } from "../state";
import type { RunRecord } from "../../doc/types";

const run = (id: string, status: RunRecord["status"], error?: string): RunRecord =>
  ({ id, name: `Run ${id}`, status, createdAt: id, params: {}, error });
const apply = (...as: Action[]) => as.reduce(reduce, initialResults);

describe("results reducer", () => {
  it("starts at 300 px, less on a short window, never under 220 (room for a readable plot)", () => {
    expect(startHeight(1200)).toBe(300);
    expect(startHeight(800)).toBe(256);
    expect(startHeight(600)).toBe(220);
  });

  it("slider runs replace each other unless kept or renamed", () => {
    let s = apply({ type: "started", id: "r1", bySlider: true });
    expect(runToReplace(s)).toBe("r1");
    s = reduce(s, { type: "started", id: "r2", bySlider: true });
    expect(runToReplace(s)).toBe("r2");
    s = reduce(s, { type: "keep", id: "r2" });
    expect(runToReplace(s)).toBeNull();
    s = reduce(s, { type: "started", id: "r3", bySlider: true });
    s = reduce(s, { type: "rename", id: "r3", name: "high growth" });
    expect(runToReplace(s)).toBeNull();
    expect(s.localNames.r3).toBe("high growth");
    expect(s.kept).toEqual(["r2", "r3"]);
  });

  it("another model: run names, compared runs, picks and sliders go; the panel's layout stays", () => {
    const s = apply({ type: "setView", view: "table" }, { type: "started", id: "r1", bySlider: true }, { type: "rename", id: "r1", name: "a" },
      { type: "toggleCompare", id: "r1" }, { type: "slider", id: "k", value: 2 }, { type: "pick", ids: ["x"] },
      { type: "setElements", key: "x|0", elements: ["A"] }, { type: "dismissError", id: "r1" }, { type: "modelChanged" });
    expect([s.localNames, s.compare, s.sliderValues, s.picked, s.elements, s.kept, s.myRuns, s.sliderRun, s.dismissedError])
      .toEqual([{}, [], {}, [], {}, [], [], null, null]);
    expect(s.followSelection).toBe(true);                              // the picks went: the plot follows the map again
    expect(s.view).toBe("table");
  });

  it("a Run-button run doesn't change the slider run", () => {
    const s = apply({ type: "started", id: "r1", bySlider: true }, { type: "started", id: "r2", bySlider: false });
    expect(s.sliderRun).toBe("r1");
    expect(s.myRuns).toEqual(["r1", "r2"]);
  });

  it("deleting a run forgets it everywhere", () => {
    const s = apply({ type: "started", id: "r1", bySlider: true }, { type: "toggleCompare", id: "r1" },
      { type: "rename", id: "r1", name: "x" }, { type: "runDeleted", id: "r1" });
    expect(s.compare).toEqual([]);
    expect(s.localNames).toEqual({});
    expect(s.sliderRun).toBeNull();
    expect(s.kept).toEqual([]);
    expect(s.myRuns).toEqual([]);
  });

  it("picking by hand stops following the canvas; toggles add and remove", () => {
    let s = apply({ type: "togglePick", id: "a", current: ["x"] });
    expect(s.followSelection).toBe(false);
    expect(s.picked).toEqual(["x", "a"]);
    s = reduce(s, { type: "togglePick", id: "x", current: s.picked });
    expect(s.picked).toEqual(["a"]);
    s = reduce(s, { type: "follow", on: true });
    expect(s.followSelection).toBe(true);
  });

  it("a new map selection takes over from hand picks, but not once follow is switched off", () => {
    let s = apply({ type: "togglePick", id: "a", current: ["x"] }, { type: "canvasSelected" });
    expect(s.followSelection).toBe(true);
    expect(s.picked).toEqual(["x", "a"]);                             // kept: they come back when nothing is selected
    s = reduce(s, { type: "follow", on: false });
    expect(reduce(s, { type: "canvasSelected" }).followSelection).toBe(false);
    s = reduce(s, { type: "follow", on: true });
    expect(s.followOff).toBe(false);
    expect(reduce(s, { type: "canvasSelected" })).toBe(s);              // already following: nothing to change
  });

  it("element choices: null means all", () => {
    let s = apply({ type: "setElements", key: "v|0", elements: ["north"] });
    expect(s.elements).toEqual({ "v|0": ["north"] });
    s = reduce(s, { type: "setElements", key: "v|0", elements: null });
    expect(s.elements).toEqual({});
  });

  it("clamps the panel height", () => {
    expect(apply({ type: "setHeight", height: 20 }).height).toBe(140);
    expect(apply({ type: "setHeight", height: 5000 }).height).toBe(900);
    // the side columns: dragged within limits, back to the default with null
    expect(apply({ type: "setWidth", side: "right", width: 420.4 }).rightWidth).toBe(420);
    expect(apply({ type: "setWidth", side: "right", width: 20 }).rightWidth).toBe(150);
    expect(apply({ type: "setWidth", side: "left", width: 5000 }).leftWidth).toBe(900);
    const wide = apply({ type: "setWidth", side: "left", width: 400 });
    expect(wide.rightWidth).toBe(270);
    expect(reduce(wide, { type: "setWidth", side: "left", width: null }).leftWidth).toBe(250);
  });
});

describe("run button state", () => {
  it("is busy while any run is queued or running", () => {
    expect(runButtonState([run("1", "done"), run("2", "running")], initialResults).busy).toBe(true);
    expect(runButtonState([run("1", "done")], initialResults).busy).toBe(false);
  });
  it("shows the error of the latest run until dismissed", () => {
    const runs = [run("1", "done"), run("2", "error", "UndefVarError: `x` not defined")];
    const st = runButtonState(runs, initialResults);
    expect(st.error).toEqual({ id: "2", name: "Run 2", text: "UndefVarError: `x` not defined" });
    expect(runButtonState(runs, { ...initialResults, dismissedError: "2" }).error).toBeNull();
    expect(runButtonState([...runs, run("3", "done")], initialResults).error).toBeNull();
  });
  it("prefers this tab's runs for the error", () => {
    const runs = [run("1", "error", "boom"), run("2", "done")];
    expect(runButtonState(runs, { myRuns: ["1"], dismissedError: null }).error?.id).toBe("1");
  });
  it("newestDone skips unfinished runs", () => {
    expect(newestDone([run("1", "done"), run("2", "running")])).toBe("1");
    expect(newestDone([run("1", "error")])).toBeNull();
  });
});
