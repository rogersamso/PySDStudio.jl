// export_xmile against the mock engine: written next to the project or at a path, its text
// returned, the warnings listed, refused for an unsaved model without a path and for a Python model.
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
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mcp-xmile-"));

const open = (fixture: string) => fetch(`${url}/api/project/open`, { method: "POST", headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ path: path.join(FIX, `${fixture}.project.json`) }) });

beforeAll(async () => {
  const m = await startMock();
  mock = m.child; url = m.url;
  c = await connectClient(url);
});
afterAll(async () => { await c?.close(); stopMock(mock); fs.rmSync(dir, { recursive: true, force: true }); });

describe("export_xmile", () => {
  it("an unsaved model: needs a path, or gives the text", async () => {
    await open("teacup");
    let r = await c.call("export_xmile");
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/isn't saved yet: give a `path`/);
    r = await c.call("export_xmile", { return_text: true });
    expect(r.isError).toBe(false);
    expect(r.text).toMatch(/^teacup\.xmile:\nEverything was exported\./);
    expect(r.text).toContain("<xmile version=\"1.0\"");
  });

  it("at a path: the file is written; warnings and notes are listed", async () => {
    await open("features");
    const file = path.join(dir, "out", "features.xmile");
    const r = await c.call("export_xmile", { path: file });
    expect(r.isError).toBe(false);
    expect(r.text).toContain(`Wrote ${file}.`);
    expect(r.text).toMatch(/2 warnings \(written as placeholders\):/);
    expect(r.text).toMatch(/- production: the equation of `production` not exported/);
    expect(r.text).toMatch(/Notes:\n {2}- XMILE has no save interval\./);
    expect(fs.readFileSync(file, "utf8")).toContain("<vendor>PySDStudio</vendor>");
  });

  it("a saved model: next to it; one warning reads in the singular", async () => {
    await open("teacup");
    const folder = path.join(dir, "teacup");
    expect((await c.call("save_model", { path: folder })).isError).toBe(false);
    await c.call("add_variable", { name: "noise", kind: "auxiliary", equation: "random_0_1()" });
    const r = await c.call("export_xmile");
    expect(r.text).toContain(`Wrote ${folder}/teacup.xmile.`);
    expect(r.text).toMatch(/1 warning \(written as placeholders\):\n {2}- noise:/);
    expect(fs.existsSync(path.join(folder, "teacup.xmile"))).toBe(true);
  });

  it("a Python PySD model: convert it first", async () => {
    const d = path.join(dir, "py");
    fs.mkdirSync(d, { recursive: true });
    const py = JSON.parse(fs.readFileSync(path.join(FIX, "teacup-python.project.json"), "utf8"));
    fs.writeFileSync(path.join(d, "teacup.project.json"), JSON.stringify({ ...py, path: d, python: { ...py.python, file: path.join(d, "teacup.py"), source: null } }));
    fs.writeFileSync(path.join(d, "teacup.py"), "# teacup.py\n");
    await c.call("open_model", { path: path.join(d, "teacup.py"), force: true });
    const r = await c.call("export_xmile");
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/Python PySD model: convert_model first/);
  });
});
