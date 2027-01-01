// export_mtk against the mock engine: written into <name>_mtk/ next to the project or into a folder, its
// code returned, refused for an unsaved model without a path, for translated models, and for what
// PySD.jl can't write as ModelingToolkit code.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { connectClient, startMock, stopMock } from "./helpers.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const FIX = path.resolve(here, "../../test/fixtures");
let url = "";
let mock: ChildProcess;
let c: Awaited<ReturnType<typeof connectClient>>;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mcp-mtkexport-"));

const open = (fixture: string) => fetch(`${url}/api/project/open`, { method: "POST", headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ path: path.join(FIX, `${fixture}.project.json`) }) });

beforeAll(async () => {
  const m = await startMock();
  mock = m.child; url = m.url;
  c = await connectClient(url);
});
afterAll(async () => { await c?.close(); stopMock(mock); fs.rmSync(dir, { recursive: true, force: true }); });

describe("export_mtk", () => {
  it("an unsaved model: needs a path, or gives the code", async () => {
    await open("teacup");
    let r = await c.call("export_mtk");
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/isn't saved yet: give a `path`/);
    r = await c.call("export_mtk", { return_text: true });
    expect(r.isError).toBe(false);
    expect(r.text).toMatch(/^teacup\.jl:\n\n# Model teacup\n/);
  });

  it("into a folder, and next to a saved model (<name>_mtk/)", async () => {
    await open("teacup");
    const out = path.join(dir, "out");
    let r = await c.call("export_mtk", { path: out });
    expect(r.isError).toBe(false);
    expect(r.text).toContain(`Wrote ${out}/teacup.jl.`);
    expect(r.text).toContain("open_model");
    expect(fs.readFileSync(path.join(out, "teacup.jl"), "utf8")).toMatch(/^# Model teacup/);
    const folder = path.join(dir, "teacup");
    expect((await c.call("save_model", { path: folder })).isError).toBe(false);
    r = await c.call("export_mtk");
    expect(r.text).toContain(`Wrote ${folder}/teacup_mtk/teacup.jl.`);
    expect(fs.existsSync(path.join(folder, "teacup_mtk", "teacup.jl"))).toBe(true);
  });

  it("what PySD.jl can't write yet: the engine says which", async () => {
    await open("teacup");
    await c.call("add_variable", { name: "last", kind: "auxiliary", equation: "previous(teacup_temperature)" });
    const r = await c.call("export_mtk", { return_text: true });
    expect(r.isError).toBe(true);
    expect(r.text).toContain("`previous` isn't written as ModelingToolkit code yet");
  });

  it("a Python PySD model: convert it first", async () => {
    const d = path.join(dir, "py");
    fs.mkdirSync(d, { recursive: true });
    const py = JSON.parse(fs.readFileSync(path.join(FIX, "teacup-python.project.json"), "utf8"));
    fs.writeFileSync(path.join(d, "teacup.project.json"), JSON.stringify({ ...py, path: d, python: { ...py.python, file: path.join(d, "teacup.py"), source: null } }));
    fs.writeFileSync(path.join(d, "teacup.py"), "# teacup.py\n");
    await c.call("open_model", { path: path.join(d, "teacup.py"), force: true });
    const r = await c.call("export_mtk");
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/Python PySD model: convert_model first/);
  });
});
