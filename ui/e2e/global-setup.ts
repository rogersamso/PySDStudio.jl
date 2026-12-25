// Starts what the end-to-end tests drive: the mock engine (ui/mock/engine.mjs) and the Vite dev
// server in front of it, each in a process group of its own (stopped by PID afterwards), with a
// temporary HOME holding models for the file dialogs:
//   models/arrays/arrays.jl (+ arrays.project.json)   opened by the Open dialog
//   imports/teacup.mdl (+ teacup.project.json)        imported by the Import dialog
//   pymodels/teacup.py (+ .mdl), pyonly/teacup.py      Python PySD models, opened read-only
//   (pyonly/teacup_py2dsl.project.json: the mock's stand-in for converting teacup.py's code)
// Ports: E2E_MOCK_PORT (default 8804) and E2E_VITE_PORT (default 5204). The PIDs are written to
// E2E_PID_DIR (default: the temporary HOME) as mock.pid and vite.pid.
import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { TestProject } from "vitest/node";

const here = path.dirname(fileURLToPath(import.meta.url));
const ui = path.resolve(here, "..");
const fixtures = path.resolve(ui, "../test/fixtures");

export const MOCK_PORT = Number(process.env.E2E_MOCK_PORT ?? 8804);
export const VITE_PORT = Number(process.env.E2E_VITE_PORT ?? 5204);

async function waitFor(url: string, ms = 60_000) {
  const until = Date.now() + ms;
  for (;;) {
    try { if ((await fetch(url)).ok) return; } catch { /* not yet */ }
    if (Date.now() > until) throw new Error(`${url} did not answer in ${ms / 1000} s`);
    await new Promise((r) => setTimeout(r, 250));
  }
}

function start(cmd: string, args: string[], env: Record<string, string>, log: string): ChildProcess {
  const out = fs.openSync(log, "w");
  // detached: a new session and process group (setsid), so stopping it stops its children too
  return spawn(cmd, args, { cwd: ui, env: { ...process.env, ...env }, detached: true, stdio: ["ignore", out, out] });
}

function stop(p: ChildProcess | undefined) {
  if (!p?.pid) return;
  try { process.kill(-p.pid, "SIGTERM"); } catch { /* gone */ }
}

/** The mock's stand-in for converting pyonly/teacup.py from its Python code: teacup with one
 *  variable left as a python"…" placeholder (an error until it is written in Julia). */
function convertedTeacup(dir: string) {
  const p = JSON.parse(fs.readFileSync(path.join(fixtures, "teacup.project.json"), "utf8"));
  const code = "(teacup_temperature - room_temperature) / characteristic_time";
  p.path = path.join(dir, "teacup_studio", "teacup_dsl"); p.dirty = true;
  for (const v of p.doc.variables) {
    if (v.id !== "heat_loss_to_room") continue;
    v.equation = `python"${code}"`;
    v.diagnostics = [{ severity: "error", source: "parse", message: `not converted from Python: \`${code}\`. Write it in Julia (the Python code shows what it computes)` }];
  }
  return p;
}

export default async function setup(project: TestProject) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "pysdstudio-e2e-"));
  fs.mkdirSync(path.join(home, "models", "arrays"), { recursive: true });
  fs.copyFileSync(path.join(fixtures, "arrays.project.json"), path.join(home, "models", "arrays", "arrays.project.json"));
  fs.writeFileSync(path.join(home, "models", "arrays", "arrays.jl"), "# arrays model (the mock reads arrays.project.json)\n");
  // a model with no positions yet (as a project without its .studio.json): the map places it
  fs.mkdirSync(path.join(home, "models", "unplaced"), { recursive: true });
  const bare = JSON.parse(fs.readFileSync(path.join(fixtures, "teacup.project.json"), "utf8"));
  bare.name = "unplaced"; bare.path = path.join(home, "models", "unplaced"); bare.dirty = false;
  bare.layout = { ...bare.layout, nodes: {}, flows: {}, clouds: {}, links: {} };
  fs.writeFileSync(path.join(home, "models", "unplaced", "unplaced.project.json"), JSON.stringify(bare));
  fs.writeFileSync(path.join(home, "models", "unplaced", "unplaced.jl"), "# the mock reads unplaced.project.json\n");
  fs.mkdirSync(path.join(home, "imports"));
  fs.copyFileSync(path.join(fixtures, "teacup.project.json"), path.join(home, "imports", "teacup.project.json"));
  fs.writeFileSync(path.join(home, "imports", "teacup.mdl"), "{UTF-8}\n");
  // an import whose diagram has overlapping symbols (test/models/mdl/workforce.mdl, as the engine imports it)
  fs.mkdirSync(path.join(home, "sketches"));
  fs.copyFileSync(path.join(fixtures, "workforce-import.project.json"), path.join(home, "sketches", "workforce.project.json"));
  fs.writeFileSync(path.join(home, "sketches", "workforce.mdl"), "{UTF-8}\n");
  fs.mkdirSync(path.join(home, "saved"));
  // Python PySD models (read-only): pymodels/teacup.py next to its teacup.mdl (Convert opens
  // teacup_dsl.project.json, the mock's stand-in for translating it), pyonly/teacup.py alone
  const py = JSON.parse(fs.readFileSync(path.join(fixtures, "teacup-python.project.json"), "utf8"));
  for (const [sub, withSource] of [["pymodels", true], ["pyonly", false]] as const) {
    const d = path.join(home, sub);
    fs.mkdirSync(d);
    fs.writeFileSync(path.join(d, "teacup.project.json"), JSON.stringify({ ...py, path: d,
      python: { ...py.python, file: path.join(d, "teacup.py"), source: withSource ? path.join(d, "teacup.mdl") : null } }));
    fs.writeFileSync(path.join(d, "teacup.py"), fs.readFileSync(path.join(fixtures, "python", "teacup.py")));
    if (withSource) {
      fs.writeFileSync(path.join(d, "teacup.mdl"), "{UTF-8}\n");
      fs.copyFileSync(path.join(fixtures, "teacup.project.json"), path.join(d, "teacup_dsl.project.json"));
    } else {
      fs.writeFileSync(path.join(d, "teacup_py2dsl.project.json"), JSON.stringify(convertedTeacup(d)));
    }
  }

  const pidDir = process.env.E2E_PID_DIR ?? home;
  fs.mkdirSync(pidDir, { recursive: true });
  const mock = start(process.execPath, ["mock/engine.mjs", path.join(fixtures, "teacup.project.json")],
    { PORT: String(MOCK_PORT), HOME: home, MOCK_RUN_MS: "40" }, path.join(home, "mock.log"));
  const vite = start(process.execPath, ["node_modules/vite/bin/vite.js", "--host", "127.0.0.1", "--port", String(VITE_PORT), "--strictPort"],
    { ENGINE_PORT: String(MOCK_PORT) }, path.join(home, "vite.log"));
  fs.writeFileSync(path.join(pidDir, "mock.pid"), String(mock.pid));
  fs.writeFileSync(path.join(pidDir, "vite.pid"), String(vite.pid));
  try {
    await waitFor(`http://127.0.0.1:${MOCK_PORT}/api/health`);
    await waitFor(`http://127.0.0.1:${VITE_PORT}/`);
  } catch (e) {
    stop(mock); stop(vite);
    throw new Error(`${(e as Error).message}\n--- mock.log\n${fs.readFileSync(path.join(home, "mock.log"), "utf8")}\n--- vite.log\n${fs.readFileSync(path.join(home, "vite.log"), "utf8")}`);
  }
  project.provide("e2e", { home, app: `http://127.0.0.1:${VITE_PORT}/`, engine: `http://127.0.0.1:${MOCK_PORT}`, fixtures });
  return () => {
    stop(mock); stop(vite);
    fs.rmSync(home, { recursive: true, force: true });
  };
}

declare module "vitest" {
  export interface ProvidedContext {
    e2e: { home: string; app: string; engine: string; fixtures: string };
  }
}
