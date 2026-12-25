// A read-only Python PySD model (design.md §8) through the MCP tools: open, summary, edit tools
// refused with the way out, runs, convert_model.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { connectClient, startMock, stopMock } from "./helpers.js";
import { readOnlyText } from "../src/tools.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const FIX = path.resolve(here, "../../test/fixtures");
let URL = "";
let mock: ChildProcess;
let c: Awaited<ReturnType<typeof connectClient>>;
let dir = "";

/** A Python model next to its .mdl (and the mock's stand-in for its translation), and one without. */
function models() {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "mcp-python-"));
  const py = JSON.parse(fs.readFileSync(path.join(FIX, "teacup-python.project.json"), "utf8"));
  for (const [sub, withSource] of [["with", true], ["without", false]] as const) {
    const d = path.join(dir, sub);
    fs.mkdirSync(d);
    const p = { ...py, path: d, python: { ...py.python, file: path.join(d, "teacup.py"), source: withSource ? path.join(d, "teacup.mdl") : null } };
    fs.writeFileSync(path.join(d, "teacup.project.json"), JSON.stringify(p));
    fs.writeFileSync(path.join(d, "teacup.py"), "# teacup.py: translated by PySD\n");
    if (withSource) {
      fs.writeFileSync(path.join(d, "teacup.mdl"), "{UTF-8}\n");
      fs.copyFileSync(path.join(FIX, "teacup.project.json"), path.join(d, "teacup_dsl.project.json"));
    }
  }
}

beforeAll(async () => {
  models();
  ({ child: mock, url: URL } = await startMock());
  c = await connectClient(URL);
});
afterAll(async () => {
  await c?.close();
  stopMock(mock);
  fs.rmSync(dir, { recursive: true, force: true });
});

describe("Python PySD models (read-only)", () => {
  it("open_model opens a .py; get_model says it is read-only", async () => {
    const r = await c.call("open_model", { path: path.join(dir, "with", "teacup.py"), force: true });
    expect(r.isError).toBe(false);
    expect(r.text).toMatch(/Read-only: a Python PySD model/);
    expect(r.text).toMatch(/convert_model makes it editable/);
    expect((await c.call("get_model")).text).toMatch(/heat_loss_to_room/);
    expect((await c.call("get_code")).text).toMatch(/teacup\.py/);
  });

  it("edit tools refuse, saying what to do", async () => {
    for (const [name, args] of [
      ["add_variable", { name: "x", kind: "parameter", value: "1" }],
      ["update_variable", { id: "room_temperature", value: "60" }],
      ["delete_variable", { id: "room_temperature" }],
      ["set_time", { stop: 10 }],
      ["copy_variables", { ids: ["room_temperature"] }],
    ] as const) {
      const r = await c.call(name, args as Record<string, unknown>);
      expect(r.isError, name).toBe(true);
      expect(r.text, name).toMatch(/read-only/);
      expect(r.text, name).toMatch(/convert_model/);
    }
    // a raw batch reaches the engine, which refuses it too
    const r = await c.call("apply_ops", { ops: [{ op: "deleteVariable", id: "room_temperature" }] });
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/HTTP 409.*read-only/s);
  });

  it("runs with Python PySD", async () => {
    const r = await c.call("run_model", { params: { characteristic_time: 5 } });
    expect(r.isError).toBe(false);
    expect((await c.call("list_runs")).text).toMatch(/Run \d+ \(Python\)/);
  });

  it("convert_model: needs the original model next to it; keeps the runs", async () => {
    const r = await c.call("convert_model");
    expect(r.isError).toBe(false);
    expect(r.text).toMatch(/Model teacup/);
    expect(r.text).not.toMatch(/Read-only/);
    expect((await c.call("list_runs")).text).toMatch(/\(Python\)/);
    const again = await c.call("convert_model");
    expect(again.isError).toBe(true);
    expect(again.text).toMatch(/already a PySD\.jl model/);

    await c.call("open_model", { path: path.join(dir, "without", "teacup.py"), force: true });
    const e = await c.call("add_stock", { name: "s", initial: "1" });
    expect(e.text).toMatch(/put the \.mdl\/XMILE file/);
    const n = await c.call("convert_model", { force: true });
    expect(n.isError).toBe(true);
    expect(n.text).toMatch(/can't convert teacup\.py/);
  });

  it("convert_model asks before dropping unsaved layout", async () => {
    await c.call("open_model", { path: path.join(dir, "with", "teacup.py"), force: true });
    await c.call("apply_ops", { ops: [{ op: "layout", set: { nodes: { room_temperature: { x: 1, y: 2 } } } }] });
    const r = await c.call("convert_model");
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/unsaved layout changes/);
  });

  it("readOnlyText without python info", () => {
    expect(readOnlyText({ name: "m", backend: "python" } as never)).toMatch(/\(m\.py\)/);
  });
});
