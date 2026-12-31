// A ModelingToolkit model (design.md §8, "ModelingToolkit models", "Editing ModelingToolkit models")
// through the MCP tools: open, summary, edits written into its code, those it can't take refused with
// the way out, code, check, runs, no export, convert_model.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { connectClient, startMock, stopMock } from "./helpers.js";
import { readOnlyText } from "../src/tools.js";
import { isMtk, isReadOnly, isTranslated, modelSummary } from "../src/format.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const FIX = path.resolve(here, "../../test/fixtures");
let URL = "";
let mock: ChildProcess;
let c: Awaited<ReturnType<typeof connectClient>>;
let dir = "";

/** An MTK model next to its .mdl (and the mock's stand-in for its translation), and one without. */
function models() {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "mcp-mtk-"));
  const { python: _python, ...base } = JSON.parse(fs.readFileSync(path.join(FIX, "teacup-python.project.json"), "utf8"));
  for (const [sub, withSource] of [["with", true], ["without", false]] as const) {
    const d = path.join(dir, sub);
    fs.mkdirSync(d);
    const p = { ...base, backend: "mtk", path: d,
      mtk: { file: path.join(d, "teacup.jl"), files: ["teacup.jl"], source: withSource ? path.join(d, "teacup.mdl") : null,
             packages: ["ModelingToolkit", "OrdinaryDiffEq"] } };
    fs.writeFileSync(path.join(d, "teacup.project.json"), JSON.stringify(p));
    fs.writeFileSync(path.join(d, "teacup.jl"), "# teacup.jl: translated by PySD (ModelingToolkit)\n@named sys = System(eqs, t)\n");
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

describe("ModelingToolkit models", () => {
  it("open_model opens the .jl; get_model says it is edited in its code, how it runs and what it needs", async () => {
    const r = await c.call("open_model", { path: path.join(dir, "with", "teacup.jl"), force: true });
    expect(r.isError).toBe(false);
    expect(r.text).toMatch(/A ModelingToolkit model .*edits are written into it/);
    expect(r.text).not.toMatch(/Read-only/);
    expect(r.text).toMatch(/first run of a session loads the model/);
    expect(r.text).toMatch(/convert_model makes a PySD\.jl project of it \(from .*teacup\.mdl\)/);
    expect(r.text).toMatch(/Packages it needs .*: ModelingToolkit, OrdinaryDiffEq/);
    expect((await c.call("get_code")).text).toMatch(/@named sys = System/);
    expect((await c.call("check_model")).isError).toBe(false);
  });

  it("edits its code takes go to the engine; the others refuse, saying what to do", async () => {
    const u = await c.call("update_variable", { id: "room_temperature", equation: "60" });
    expect(u.isError).toBe(false);
    for (const [name, args] of [
      ["set_dimension", { name: "d", elements: ["a", "b"] }],
      ["add_unit", { symbol: "cup" }],
      ["copy_variables", { ids: ["room_temperature"] }],
    ] as const) {
      const r = await c.call(name, args as Record<string, unknown>);
      expect(r.isError, name).toBe(true);
      expect(r.text, name).toMatch(/is a ModelingToolkit model, edited in its own code/);
      expect(r.text, name).toMatch(/convert_model/);
    }
    // a raw batch reaches the engine, which refuses what the code can't take
    const r = await c.call("apply_ops", { ops: [{ op: "setDimension", dimension: { name: "d", elements: ["a"] } }] });
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/HTTP 409.*not in a ModelingToolkit model/s);
    const s = await c.call("save_model", {});
    expect(s.isError).toBe(false);
    expect(s.text).toMatch(/teacup\.jl/);
    const x = await c.call("export_xmile", { return_text: true });
    expect(x.isError).toBe(true);
    expect(x.text).toMatch(/is a ModelingToolkit model: convert_model first/);
  });

  it("runs with ModelingToolkit", async () => {
    const r = await c.call("run_model", {});
    expect(r.isError).toBe(false);
    expect((await c.call("list_runs")).text).toMatch(/Run \d+ \(MTK\)/);
  });

  it("convert_model: from the original model; without it, says what to do", async () => {
    const r = await c.call("convert_model");
    expect(r.isError).toBe(false);
    expect(r.text).toMatch(/^Converted by translating teacup\.mdl again\./);
    expect(r.text).not.toMatch(/Read-only/);
    expect((await c.call("list_runs")).text).toMatch(/\(MTK\)/);

    await c.call("open_model", { path: path.join(dir, "without", "teacup.jl"), force: true });
    expect((await c.call("get_model")).text).toMatch(/It can't be converted: the \.mdl\/XMILE it came from isn't next to it/);
    const e = await c.call("set_dimension", { name: "d", elements: ["a"] });
    expect(e.text).toMatch(/put the \.mdl or XMILE file it was translated from next to teacup\.jl/);
    const n = await c.call("convert_model", { force: true });
    expect(n.isError).toBe(true);
    expect(n.text).toMatch(/put the \.mdl or XMILE file it was translated from next to teacup\.jl/);
  });

  it("readOnlyText and isReadOnly without file info", () => {
    expect(readOnlyText({ name: "m", backend: "mtk" } as never)).toMatch(/\(m\.jl\) is a ModelingToolkit model/);
    expect(isReadOnly({ backend: "mtk" } as never)).toBe(false);
    expect(isMtk({ backend: "mtk" } as never)).toBe(true);
    expect(isTranslated({ backend: "mtk" } as never)).toBe(true);
    expect(isTranslated({ backend: "julia" } as never)).toBe(false);
    expect(isReadOnly({ backend: "python" } as never)).toBe(true);
    expect(isReadOnly({ backend: "julia" } as never)).toBe(false);
    expect(isReadOnly({} as never)).toBe(false);
    const p = JSON.parse(fs.readFileSync(path.join(FIX, "teacup.project.json"), "utf8"));
    expect(modelSummary({ ...p, backend: "mtk" })).toMatch(/A ModelingToolkit model \(a \.jl file\)/);
  });
});
