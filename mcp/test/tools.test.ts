import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ChildProcess } from "node:child_process";
import { connectClient, startMock, stopMock } from "./helpers.js";

let URL = "";
let mock: ChildProcess;
let c: Awaited<ReturnType<typeof connectClient>>;
const project = async () => (await fetch(`${URL}/api/project`)).json();

beforeAll(async () => {
  ({ child: mock, url: URL } = await startMock());       // a free port: tests never collide
  c = await connectClient(URL);
});
afterAll(async () => {
  await c?.close();
  stopMock(mock);
});

describe("pysdstudio MCP tools", () => {
  it("lists all the tools with descriptions", async () => {
    const { tools } = await c.client.listTools();
    const names = tools.map((t) => t.name).sort();
    for (const n of ["get_model", "get_variable", "list_functions", "get_code", "check_model", "list_runs", "get_results",
      "add_stock", "add_flow", "add_variable", "update_variable", "rename_variable", "delete_variable", "connect_flow",
      "add_component", "set_dimension", "set_time", "set_input", "add_unit", "apply_ops", "undo", "new_model", "open_model",
      "import_model", "save_model", "run_model", "list_dimensions", "redo"]) expect(names).toContain(n);
    for (const t of tools) expect(t.description!.length).toBeGreaterThan(20);
    expect(c.client.getInstructions()).toMatch(/ifelse/);
    expect(c.client.getInstructions()).toMatch(/add_unit/);            // units the engine doesn't know need declaring
  });

  it("get_model summarises the open model", async () => {
    const r = await c.call("get_model");
    expect(r.isError).toBe(false);
    expect(r.text).toMatch(/Model teacup/);
    expect(r.text).toMatch(/stock teacup_temperature \(°F\) d\/dt = - heat_loss_to_room; initial = 180/);
    expect(r.text).toMatch(/Dimensions: cup = \[small, large\]/);
    const t = await c.call("get_model", { max_variables: 2 });
    expect(t.text).toMatch(/5 more variables not shown/);
  });

  it("get_variable shows flow ends and users", async () => {
    const r = await c.call("get_variable", { id: "heat_loss_to_room" });
    expect(r.text).toMatch(/from: teacup_temperature; to: cloud/);
    expect(r.text).toMatch(/used by: teacup_temperature/);
    const bad = await c.call("get_variable", { id: "heat_loss" });
    expect(bad.isError).toBe(true);
    expect(bad.text).toMatch(/Did you mean: heat_loss_to_room/);
  });

  it("builds a predator-prey model that lands in the engine and runs", async () => {
    let r = await c.call("new_model", { name: "predator_prey", force: true });
    expect(r.isError, r.text).toBe(false);
    expect((await project()).name).toBe("predator_prey");
    r = await c.call("set_time", { stop: 50, dt: 0.01, saveat: 0.5, unit: "yr" });
    expect(r.isError, r.text).toBe(false);
    r = await c.call("add_stock", { name: "prey", initial: 40, unit: "animal" });
    expect(r.text).toMatch(/stock prey \(animal\)/);
    await c.call("add_stock", { name: "predator", initial: 9, unit: "animal" });
    r = await c.call("add_flow", { name: "prey_births", equation: "prey_birth_rate * prey", from: null, to: "prey" });
    expect(r.text).toMatch(/unit set to "animal\/yr"/);
    await c.call("add_flow", { name: "prey_deaths", equation: "predation_rate * prey * predator", from: "prey" });
    await c.call("add_flow", { name: "predator_births", equation: "predator_efficiency * predation_rate * prey * predator", to: "predator" });
    await c.call("add_flow", { name: "predator_deaths", equation: "predator_death_rate * predator", from: "predator" });
    for (const [name, eq, unit, limits] of [["prey_birth_rate", 1.1, "1/yr", [0, 3, 0.05]], ["predation_rate", 0.4 / 10, "1/(animal*yr)", [0, 0.1]],
      ["predator_efficiency", 0.25, "", [0, 1]], ["predator_death_rate", 0.4, "1/yr", [0, 2]]] as const) {
      r = await c.call("add_variable", { name, kind: "parameter", equation: eq, unit, limits });
      expect(r.isError, r.text).toBe(false);
    }
    const p = await project();
    const ids = p.doc.variables.map((v: { id: string }) => v.id).sort();
    expect(ids).toEqual(["predation_rate", "predator", "predator_births", "predator_death_rate", "predator_deaths",
      "predator_efficiency", "prey", "prey_birth_rate", "prey_births", "prey_deaths"]);
    const prey = p.doc.variables.find((v: { id: string }) => v.id === "prey");
    expect(prey.inflows).toEqual(["prey_births"]);
    expect(prey.outflows).toEqual(["prey_deaths"]);

    r = await c.call("check_model");
    expect(r.text).toMatch(/^OK/);
    r = await c.call("run_model", { name: "baseline" });
    expect(r.isError, r.text).toBe(false);
    expect(r.text).toMatch(/Run r\d+ "baseline" done/);
    expect(r.text).toMatch(/prey \(animal\): initial 40, final [\d.]+, min [\d.]+ \(t=[\d.]+\), max/);
    expect(r.text).toMatch(/predator \(animal\): initial 9/);

    r = await c.call("get_results", { ids: ["prey"], max_points: 11 });
    const json = JSON.parse(r.text.split("\n").at(-1)!);
    expect(json.time).toHaveLength(11);
    expect(json.time[10]).toBe(50);
    expect(json.series.prey[""]).toHaveLength(11);

    r = await c.call("run_model", { params: { prey_birth_rate: 0.5 }, ids: ["prey"] });
    expect(r.isError, r.text).toBe(false);
    const runs = await (await fetch(`${URL}/api/runs`)).json();
    expect(runs.at(-1).params).toEqual({ prey_birth_rate: 0.5 });
  });

  it("validates names and reports unknown ones", async () => {
    let r = await c.call("add_variable", { name: "Birth Rate", kind: "parameter", equation: 1 });
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/not a valid Julia identifier.*"birth_rate"/);
    r = await c.call("add_variable", { name: "end", kind: "parameter", equation: 1 });
    expect(r.text).toMatch(/Julia keyword/);
    r = await c.call("add_stock", { name: "prey", initial: 1 });
    expect(r.text).toMatch(/already exists/);
    r = await c.call("add_flow", { name: "lonely", equation: 1 });
    expect(r.isError).toBe(true);
    r = await c.call("add_flow", { name: "x_flow", equation: 1, to: "prey_birth_rate" });
    expect(r.text).toMatch(/is a parameter, expected stock/);
  });

  it("returns run errors verbatim", async () => {
    await c.call("update_variable", { id: "prey_births", equation: "prey_birth_rat * prey" });
    const r = await c.call("run_model");
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/UndefVarError: `prey_birth_rat` not defined/);
    const u = await c.call("undo");
    expect(u.text).toMatch(/Undone/);
    expect((await project()).doc.variables.find((v: { id: string }) => v.id === "prey_births").equation).toBe("prey_birth_rate * prey");
  });

  it("updates, renames, connects, deletes", async () => {
    let r = await c.call("update_variable", { id: "prey", initial: 50, description: "hares" });
    expect(r.text).toMatch(/initial = 50/);
    r = await c.call("update_variable", { id: "predator_efficiency", equation: 0.3 });
    expect(r.text).toMatch(/parameter predator_efficiency = 0.3/);
    r = await c.call("rename_variable", { id: "predation_rate", new_name: "attack_rate" });
    expect(r.isError, r.text).toBe(false);
    let p = await project();
    expect(p.doc.variables.find((v: { id: string }) => v.id === "prey_deaths").equation).toBe("attack_rate * prey * predator");
    r = await c.call("connect_flow", { stock: "prey", flow: "prey_deaths", direction: "disconnect" });
    p = await project();
    expect(p.doc.variables.find((v: { id: string }) => v.id === "prey").outflows).toEqual([]);
    await c.call("connect_flow", { stock: "prey", flow: "prey_deaths", direction: "out" });
    await c.call("add_variable", { name: "total", kind: "auxiliary", equation: "prey + predator" });
    r = await c.call("delete_variable", { id: "total" });
    expect(r.text).toMatch(/deleted total/);
  });

  it("components, dimensions, inputs, raw ops, lookups, code, save", async () => {
    let r = await c.call("add_component", { id: "climate", namespace: "climate", title: "Climate" });
    expect(r.isError, r.text).toBe(false);
    r = await c.call("add_variable", { name: "temperature", kind: "auxiliary", equation: "15 + 0.01 * t", unit: "°C", component: "climate" });
    expect(r.text).toMatch(/auxiliary climate\.temperature/);
    r = await c.call("set_dimension", { name: "region", elements: ["north", "south"] });
    expect((await project()).doc.dimensions[0]).toEqual({ name: "region", elements: ["north", "south"] });
    r = await c.call("set_input", { name: "hist", file: "data.xlsx", sheet: "History" });
    expect((await project()).doc.inputs[0].sheet).toBe("History");
    r = await c.call("add_unit", { symbol: "animal" });
    expect(r.isError, r.text).toBe(false);
    expect((await project()).doc.units.find((u: { symbol: string }) => u.symbol === "animal")).toEqual({ symbol: "animal", name: "Unitanimal", definition: "" });
    await c.call("add_unit", { symbol: "herd", definition: "50 animal", name: "Herd" });
    expect((await project()).doc.units.find((u: { symbol: string }) => u.symbol === "herd").definition).toBe("50 animal");
    expect((await c.call("add_unit", { symbol: "bad unit" })).isError).toBe(true);
    r = await c.call("add_variable", { name: "effect", kind: "lookup", points: [[0, 1], [10, 0.5]] });
    expect(r.text).toMatch(/piecewise_linear\(0 => 1, 10 => 0.5\)/);
    r = await c.call("apply_ops", { ops: [{ op: "updateVariable", id: "effect", set: { unit: "1" } }] });
    expect(r.text).toMatch(/lookup effect \(1\)/);
    r = await c.call("get_code");
    expect(r.text).toMatch(/predator_prey\.jl/);
    r = await c.call("save_model", { path: "/tmp/pp" });
    expect(r.text).toMatch(/Saved predator_prey to \/tmp\/pp/);
    r = await c.call("save_model", { path: "/tmp/pp2", name: "pp2" });
    expect(r.text).toMatch(/Saved pp2 to \/tmp\/pp2/);
    expect((await project()).name).toBe("pp2");
    expect((await project()).dirty).toBe(false);
    r = await c.call("list_runs");
    expect(r.text).toMatch(/baseline/);
    r = await c.call("list_functions", { search: "smooth" });
    expect(r.text).toMatch(/smooth\(x, τ/);
    r = await c.call("get_model", { component: "climate" });
    expect(r.text).toMatch(/Variables \(1 in climate\)/);
  });

  it("refuses to replace an unsaved model without force", async () => {
    await c.call("update_variable", { id: "prey", description: "rabbits" });
    const r = await c.call("new_model", { name: "other" });
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/unsaved changes/);
  });
});

describe("no engine", () => {
  it("gives a clear start hint when nothing listens", async () => {
    const d = await connectClient("http://127.0.0.1:9");
    const r = await d.call("get_model");
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/Cannot reach PySDStudio.*studio\(\)/);
    await d.close();
  });
});
