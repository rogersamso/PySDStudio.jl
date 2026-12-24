// The store: operations out, patches in (pure applyPatch), diagnostics and run events,
// errors of send/reload/connect, and whenSent.
import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("../api/client", () => import("../test/api"));
import { api } from "../api/client";
import type { Project, RunRecord } from "../doc/types";
import { applyPatch, connect, onEvent, reload, useProject, whenSent } from "./project";
import { fixture, seed } from "../test/fixtures";

const run = (id: string, createdAt: string, status: RunRecord["status"] = "done"): RunRecord =>
  ({ id, name: id, status, createdAt, params: {} });

beforeEach(() => vi.resetAllMocks());

describe("applyPatch", () => {
  it("merges every kind of entity: replaced, added, deleted (null); keeps the rest", () => {
    const p = fixture("features");
    const pop = p.doc.variables.find((v) => v.id === "population")!;
    const np = applyPatch(p, {
      variables: { population: { ...pop, unit: "people" }, broken: null, fresh: { id: "fresh", name: "fresh", component: "main", kind: "auxiliary", dims: [], unit: "" } },
      components: { retailer_c: null }, dimensions: { tech: null }, inputs: { scenario: null },
      units: { extra: { symbol: "extra", name: "Extra", definition: "" } }, code: {},
      time: { ...p.doc.time, stop: 99 }, numerics: "python",
      layout: { nodes: { population: { x: 1, y: 2 } }, regions: { nope: null } },
      lenses: [], stories: [], dirty: true,
    }, 7);
    expect(np.version).toBe(7);
    expect(np.dirty).toBe(true);
    expect(np.doc.variables.find((v) => v.id === "population")!.unit).toBe("people");
    expect(np.doc.variables.some((v) => v.id === "broken")).toBe(false);
    expect(np.doc.variables.at(-1)!.id).toBe("fresh");
    expect(np.doc.components.map((c) => c.id)).toEqual(["main"]);
    expect(np.doc.dimensions.map((d) => d.name)).toEqual(["region", "coast"]);
    expect(np.doc.inputs).toEqual([]);
    expect(np.doc.units.at(-1)!.symbol).toBe("extra");
    expect(np.doc.time.stop).toBe(99);
    expect(np.doc.numerics).toBe("python");
    expect(np.layout.nodes.population).toEqual({ x: 1, y: 2 });
    expect(p.doc.variables.find((v) => v.id === "population")!.unit).toBe("person");   // pure
  });

  it("an automatic layout patch (no dirty) keeps the project as clean or dirty as it was", () => {
    const p = fixture("teacup");
    expect(applyPatch({ ...p, dirty: false }, { layout: { nodes: { x: { x: 1, y: 1 } } } }, 2).dirty).toBe(false);
    expect(applyPatch({ ...p, dirty: true }, { layout: { nodes: { x: { x: 1, y: 1 } } } }, 2).dirty).toBe(true);
  });

  it("a save patch clears dirty and may carry the new name and path", () => {
    const p = fixture("teacup");
    const np = applyPatch(p, { dirty: false, name: "cup", path: "/x" }, 2);
    expect([np.dirty, np.name, np.path]).toEqual([false, "cup", "/x"]);
  });
});

describe("send", () => {
  it("applies the reply's patch when it is newer", async () => {
    seed("teacup");
    vi.mocked(api.ops).mockResolvedValueOnce({ version: 3, applied: [], patch: { numerics: "python" } });
    await useProject.getState().send([{ op: "setNumerics", numerics: "python" }]);
    expect(api.ops).toHaveBeenCalledWith([{ op: "setNumerics", numerics: "python" }], 0);
    expect(useProject.getState().project!.doc.numerics).toBe("python");
    vi.mocked(api.ops).mockResolvedValueOnce({ version: 2, applied: [], patch: { numerics: "julia" } });
    await useProject.getState().send([]);
    expect(useProject.getState().project!.doc.numerics).toBe("python");   // older: already have it
  });

  it("shows an error; whenSent waits for operations in flight", async () => {
    seed("teacup");
    let fail!: (e: Error) => void;
    vi.mocked(api.ops).mockImplementationOnce(() => new Promise((_, r) => (fail = r)));
    const sent = useProject.getState().send([]);
    let done = false;
    const waiting = whenSent().then(() => (done = true));
    await new Promise((r) => setTimeout(r, 0));
    expect(done).toBe(false);
    fail(new Error("conflict"));
    await sent;
    await waiting;
    expect(done).toBe(true);
    expect(useProject.getState().error).toBe("conflict");
    useProject.getState().setError(null);
    expect(useProject.getState().error).toBeNull();
  });
});

describe("events", () => {
  it("diagnostics replace a variable's list (and clear stale ones)", () => {
    seed("features");
    onEvent({ type: "diagnostics", diagnostics: { population: [{ severity: "warning", message: "units", source: "units" }] }, global: [] });
    const vars = useProject.getState().vars;
    expect(vars.get("population")!.diagnostics![0].message).toBe("units");
    expect(vars.get("broken")!.diagnostics).toEqual([]);
    useProject.setState({ project: null });
    onEvent({ type: "diagnostics", diagnostics: {}, global: [] });
  });

  it("run events keep the runs sorted by creation; deleted runs leave (and the active run)", () => {
    seed("teacup");
    onEvent({ type: "run", run: run("b", "2026-01-02") });
    onEvent({ type: "run", run: run("a", "2026-01-01", "running") });
    onEvent({ type: "run", run: run("a", "2026-01-01") });
    expect(useProject.getState().runs.map((r) => [r.id, r.status])).toEqual([["a", "done"], ["b", "done"]]);
    useProject.getState().setActiveRun("b");
    onEvent({ type: "run", run: { ...run("b", "2026-01-02"), status: "deleted" } });
    expect(useProject.getState().runs.map((r) => r.id)).toEqual(["a"]);
    expect(useProject.getState().activeRun).toBeNull();
    useProject.getState().setActiveRun("a");
    onEvent({ type: "run", run: { ...run("x", "2026-01-03"), status: "deleted" } });
    expect(useProject.getState().activeRun).toBe("a");
  });

  it("ops events without a project or already applied are ignored", () => {
    useProject.setState({ project: null });
    onEvent({ type: "ops", ops: [], version: 1, by: "x", patch: {} });
    onEvent({ type: "ping", version: 9 });
    const p = seed("teacup");
    onEvent({ type: "ops", ops: [], version: p.version, by: "x", patch: { numerics: "python" } });
    expect(useProject.getState().project!.doc.numerics).toBe("julia");
    onEvent({ type: "ops", ops: [], version: p.version + 1, by: "x", patch: { numerics: "python" } });
    expect(useProject.getState().project!.doc.numerics).toBe("python");
  });
});

describe("reload and connect errors", () => {
  it("a failed reload shows the error", async () => {
    seed("teacup");
    vi.mocked(api.project).mockRejectedValueOnce(new Error("engine gone"));
    await reload();
    expect(useProject.getState().error).toBe("engine gone");
  });

  it("connect loads the project and the runs, or shows why not", async () => {
    vi.mocked(api.project).mockResolvedValueOnce(fixture("arrays") as Project as never);
    vi.mocked(api.runs).mockResolvedValueOnce([run("r", "2026")] as never);
    const close = await connect();
    expect(useProject.getState().project!.name).toBe("arrays");
    expect(useProject.getState().runs.map((r) => r.id)).toEqual(["r"]);
    close();
    vi.mocked(api.project).mockRejectedValueOnce(new Error("refused"));
    await connect();
    expect(useProject.getState().error).toBe("refused");
  });
});
