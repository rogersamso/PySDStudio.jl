// More of the tools against the mock engine (teacup): read tools with and without data,
// refusals with their advice, run errors, results filtered by element, model replacement.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ChildProcess } from "node:child_process";
import { connectClient, startMock, stopMock } from "./helpers.js";

let mock: ChildProcess;
let mockUrl: string;
let c: Awaited<ReturnType<typeof connectClient>>;

beforeAll(async () => {
  ({ child: mock, url: mockUrl } = await startMock().then(async (m) => { c = await connectClient(m.url); return m; }));
});
afterAll(async () => { await c?.close(); stopMock(mock); });

describe("read tools", () => {
  it("list_dimensions, list_functions (category, search, none), get_code (one file, unknown file)", async () => {
    expect((await c.call("list_dimensions")).text).toMatch(/^cup = \[/);
    const all = (await c.call("list_functions")).text;
    expect(all.split("\n").length).toBeGreaterThan(5);
    const mem = (await c.call("list_functions", { category: "memory" })).text;
    expect(mem).toMatch(/smooth/);
    expect((await c.call("list_functions", { search: "zzzz" })).text).toBe("No matching functions.");
    const files = (await c.call("get_code")).text;
    const name = /# ===== (\S+\.jl)/.exec(files)![1];
    expect((await c.call("get_code", { file: name })).text.startsWith(`# ${name}`)).toBe(true);
    const r = await c.call("get_code", { file: "nope.jl" });
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/No file "nope.jl"/);
  });

  it("list_runs and get_results before any run", async () => {
    expect((await c.call("list_runs")).text).toMatch(/No runs yet/);
    const r = await c.call("get_results");
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/No finished run/);
  });

  it("check_model", async () => {
    expect((await c.call("check_model")).text).toMatch(/OK|Builds|Problems/);
  });
});

describe("edit refusals and advice", () => {
  it("unknown component, missing equation, lookup from points", async () => {
    let r = await c.call("add_stock", { name: "s2", initial: 1, component: "nowhere" });
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/No component "nowhere"/);
    r = await c.call("add_variable", { name: "nothing_yet", kind: "auxiliary" });
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/Give an `equation`/);
    r = await c.call("add_variable", { name: "effect", kind: "lookup", points: [[0, 1], [1, 0.5]] });
    expect(r.isError).toBe(false);
    expect((await c.call("get_variable", { id: "effect" })).text).toMatch(/piecewise_linear\(0 => 1, 1 => 0.5\)/);
  });

  it("update_variable: stocks keep their kind and rate, initial only for stocks, something to change", async () => {
    let r = await c.call("update_variable", { id: "teacup_temperature", kind: "auxiliary" });
    expect(r.text).toMatch(/A stock can't change kind/);
    r = await c.call("update_variable", { id: "teacup_temperature", equation: "1" });
    expect(r.text).toMatch(/A stock's rate comes from its flows/);
    r = await c.call("update_variable", { id: "room_temperature", initial: 3 });
    expect(r.text).toMatch(/is not a stock/);
    r = await c.call("update_variable", { id: "room_temperature" });
    expect(r.text).toMatch(/Nothing to change/);
    r = await c.call("update_variable", { id: "smoothed_loss", kind: "parameter" });       // the expression moves to `value`
    expect(r.isError).toBe(false);
    expect((await c.call("get_variable", { id: "smoothed_loss" })).text).toMatch(/parameter/);
    r = await c.call("update_variable", { id: "teacup_temperature", initial: 190, unit: "°F", limits: null });
    expect(r.isError).toBe(false);
  });

  it("rename, delete with users, connect an auxiliary as a flow, bad names", async () => {
    let r = await c.call("rename_variable", { id: "cup_volume", new_name: "1bad" });
    expect(r.isError).toBe(true);
    r = await c.call("delete_variable", { id: "characteristic_time" });
    expect(r.text).toMatch(/still used by heat_loss_to_room/);
    await c.call("undo");                                                  // keep the model runnable
    await c.call("add_variable", { name: "spill", kind: "auxiliary", equation: "1" });
    r = await c.call("connect_flow", { stock: "teacup_temperature", flow: "spill", direction: "out" });
    expect(r.isError).toBe(false);
    expect((await c.call("get_variable", { id: "spill" })).text).toMatch(/flow/);
    r = await c.call("connect_flow", { stock: "teacup_temperature", flow: "spill", direction: "disconnect" });
    expect(r.isError).toBe(false);
    expect((await c.call("add_component", { id: "ok", namespace: "2bad" })).isError).toBe(true);
    expect((await c.call("set_dimension", { name: "size", elements: ["small", "1big"] })).isError).toBe(true);
    expect((await c.call("set_time", {})).text).toMatch(/Give at least one/);
    expect((await c.call("set_input", { name: "bad name", file: "a.xlsx", sheet: "S" })).isError).toBe(true);
    expect((await c.call("undo")).text).toMatch(/Undone/);
    expect((await c.call("redo")).text).toMatch(/Redone/);
  });
});

describe("runs", () => {
  it("unknown parameters are refused; a run's arrays can be filtered by element", async () => {
    let r = await c.call("run_model", { params: { nope: 1 } });
    expect(r.isError).toBe(true);
    await c.call("set_dimension", { name: "cup", elements: ["small", "large"] });
    r = await c.call("run_model", { ids: ["cup_volume", "ghost_var"] });
    expect(r.text).toMatch(/Not in the results: ghost_var/);
    r = await c.call("get_results", { ids: ["cup_volume", "teacup_temperature"], elements: ["small"], max_points: 3 });
    expect(r.text).toMatch(/returning 3/);
    const json = JSON.parse(r.text.split("\n").at(-1)!);
    expect(Object.keys(json.series.cup_volume ?? {}).every((k) => k.includes("small"))).toBe(true);
    expect((await c.call("list_runs")).text).toMatch(/done/);
  });

  it("a run cancelled in the editor while run_model waits is reported as cancelled", async () => {
    const waiting = c.call("run_model");
    const headers = { Authorization: "Bearer test" };
    let id: string | undefined;
    for (let i = 0; i < 100 && !id; i++) {
      const runs = await (await fetch(`${mockUrl}/api/runs`, { headers })).json() as { id: string; status: string }[];
      id = runs.find((r) => r.status === "queued" || r.status === "running")?.id;
      if (!id) await new Promise((res) => setTimeout(res, 5));
    }
    expect(id).toBeDefined();
    expect((await fetch(`${mockUrl}/api/runs/${id}/cancel`, { method: "POST", headers })).status).toBe(200);
    const r = await waiting;
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/was cancelled/);
  });

  it("a run that fails reports the error; the runs list shows it", async () => {
    await c.call("update_variable", { id: "room_temperature", equation: "undefined_thing * 2" });
    const r = await c.call("run_model");
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/failed/);
    expect((await c.call("list_runs")).text).toMatch(/error:/);
    const g = await c.call("get_results", { run_id: /(\S+) "[^"]*" error/.exec((await c.call("list_runs")).text)![1] });
    expect(g.isError).toBe(true);
    expect(g.text).toMatch(/is error/);
  });
});

describe("project", () => {
  it("open and import refuse to replace unsaved changes unless forced", async () => {
    for (const tool of ["open_model", "import_model"]) {
      const r = await c.call(tool, { path: "/nowhere/x.mdl" });
      expect(r.isError).toBe(true);
      expect(r.text).toMatch(/unsaved changes/);
    }
    expect((await c.call("open_model", { path: "/nowhere", force: true })).isError).toBe(false);   // the mock keeps its model
    const r = await c.call("apply_ops", { ops: [{ op: "noSuchOp" }] });
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/The engine rejected this \(HTTP 400\)/);
  });

  it("new_model checks the name and opens an empty model; the first variable makes a component", async () => {
    expect((await c.call("new_model", { name: "Bad Name", force: true })).isError).toBe(true);
    const r = await c.call("new_model", { name: "fresh", force: true });
    expect(r.text).toMatch(/New model "fresh"/);
    expect((await c.call("list_dimensions")).text).toMatch(/No dimensions/);
    const a = await c.call("add_variable", { name: "k", kind: "parameter", value: 2 });
    expect(a.isError).toBe(false);
  });
});
