// Run actions: start, delete, slider runs that replace the previous slider run.
import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("../../api/client", () => import("../../test/api"));
import { api } from "../../api/client";
import { useProject } from "../../store/project";
import type { RunRecord } from "../../doc/types";
import { deleteRun, pendingReplace, runLabel, settleReplacements, sliderRun, startRun } from "../actions";
import { initialResults, useResults } from "../state";

const run = (id: string, status: RunRecord["status"] = "done", params = {}): RunRecord =>
  ({ id, name: `Run ${id}`, status, createdAt: `2026-12-24T10:00:0${id}`, params });

beforeEach(() => {
  vi.resetAllMocks();
  useResults.setState({ ...initialResults });
  useProject.setState({ runs: [], activeRun: null, error: null });
  pendingReplace.clear();
});

describe("startRun", () => {
  it("starts a run and remembers it as ours", async () => {
    vi.mocked(api.run).mockResolvedValueOnce({ id: "7" });
    expect(await startRun({ name: "base", params: { a: 1 } })).toBe("7");
    expect(api.run).toHaveBeenCalledWith({ name: "base", params: { a: 1 } });
    expect(useResults.getState().myRuns).toEqual(["7"]);
  });
  it("waits for edits still on their way, so the run has them", async () => {
    let answer!: (v: unknown) => void;
    vi.mocked(api.ops).mockReturnValueOnce(new Promise((r) => { answer = r; }) as never);
    vi.mocked(api.run).mockResolvedValueOnce({ id: "8" });
    void useProject.getState().send([{ op: "updateVariable", id: "x", set: { value: "2" } }]);
    const started = startRun();
    await new Promise((r) => setTimeout(r, 10));
    expect(api.run).not.toHaveBeenCalled();
    answer({ version: 0, applied: [], patch: {} });
    expect(await started).toBe("8");
    expect(api.run).toHaveBeenCalledTimes(1);
  });
  it("shows why a run didn't start", async () => {
    vi.mocked(api.run).mockRejectedValueOnce(new Error("busy"));
    expect(await startRun()).toBeNull();
    expect(useProject.getState().error).toBe("Run failed to start: busy");
  });
});

describe("deleteRun", () => {
  it("drops the run here (and the active run)", async () => {
    useProject.setState({ runs: [run("1"), run("2")], activeRun: "2" });
    useResults.setState({ compare: ["2"] });
    await deleteRun("2");
    expect(api.deleteRun).toHaveBeenCalledWith("2");
    expect(useProject.getState().runs.map((r) => r.id)).toEqual(["1"]);
    expect(useProject.getState().activeRun).toBeNull();
    expect(useResults.getState().compare).toEqual([]);
  });
  it("a run the engine no longer has is dropped too; other errors are shown", async () => {
    useProject.setState({ runs: [run("1"), run("2")], activeRun: "1" });
    vi.mocked(api.deleteRun).mockRejectedValueOnce(new Error("no run 2"));
    await deleteRun("2");
    expect(useProject.getState().runs.map((r) => r.id)).toEqual(["1"]);
    expect(useProject.getState().activeRun).toBe("1");
    vi.mocked(api.deleteRun).mockRejectedValueOnce(new Error("disk full"));
    await deleteRun("1");
    expect(useProject.getState().runs.map((r) => r.id)).toEqual(["1"]);
    expect(useProject.getState().error).toBe("Could not delete the run: disk full");
  });
});

describe("slider runs", () => {
  const specs = [{ id: "a", label: "a", unit: "", min: 0, max: 10, step: 1, value: 5 }];

  it("sends only changed values; the next slider run replaces the previous one once done", async () => {
    vi.mocked(api.run).mockResolvedValueOnce({ id: "1" });
    await sliderRun(specs);
    expect(api.run).toHaveBeenLastCalledWith({ name: "Model values", params: {} });
    expect(useResults.getState().sliderRun).toBe("1");
    useResults.getState().dispatch({ type: "slider", id: "a", value: 7 });
    vi.mocked(api.run).mockResolvedValueOnce({ id: "2" });
    await sliderRun(specs);
    expect(api.run).toHaveBeenLastCalledWith({ name: "Sliders", params: { a: 7 } });
    expect(pendingReplace.get("2")).toBe("1");
    useProject.setState({ runs: [run("1"), run("2", "running")] });
    settleReplacements();
    expect(api.deleteRun).not.toHaveBeenCalled();
    useProject.setState({ runs: [run("1"), run("2")] });
    settleReplacements();
    expect(api.deleteRun).toHaveBeenCalledWith("1");
    expect(pendingReplace.size).toBe(0);
  });

  it("a kept run is not replaced; a vanished new run is forgotten", async () => {
    pendingReplace.set("2", "1");
    pendingReplace.set("9", "8");
    useResults.setState({ kept: ["1"] });
    useProject.setState({ runs: [run("1"), run("2", "error")] });
    settleReplacements();
    expect(api.deleteRun).not.toHaveBeenCalled();
    expect(pendingReplace.size).toBe(0);
  });

  it("shows why a slider run didn't start", async () => {
    vi.mocked(api.run).mockRejectedValueOnce(new Error("no model"));
    await sliderRun(specs);
    expect(useProject.getState().error).toBe("Run failed to start: no model");
  });
});

describe("runLabel", () => {
  it("prefers the name typed here", () => {
    expect(runLabel(run("1"), {})).toBe("Run 1");
    expect(runLabel(run("1"), { "1": "baseline" })).toBe("baseline");
  });
});
