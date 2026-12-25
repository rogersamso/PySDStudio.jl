// Test fixtures: the project JSON files the engine tests and the mock engine use (test/fixtures).
/// <reference types="node" />
import fs from "node:fs";
import path from "node:path";
import type { Project, Variable } from "../doc/types";
import { useProject } from "../store/project";

const DIR = path.join(__dirname, "../../../test/fixtures");

/** A fresh copy of a fixture project, e.g. "teacup.project.json". */
export function fixture(name: string): Project {
  return JSON.parse(fs.readFileSync(path.join(DIR, name.endsWith(".json") ? name : `${name}.project.json`), "utf8"));
}

/** Load a fixture into the store (as connect() does), with an optional selection. */
export function seed(name: string, selection: string[] = []): Project {
  const p = fixture(name);
  useProject.getState().load(p);
  useProject.setState({ selection, runs: [], activeRun: null, error: null });
  return p;
}

/** The variable `id` of the open project. */
export function v(id: string): Variable {
  const x = useProject.getState().vars.get(id);
  if (!x) throw new Error(`no variable ${id}`);
  return x;
}

/** Replace the store's `send` with a spy (the operations a component sends). */
export function spySend() {
  const calls: import("../doc/types").Op[][] = [];
  const send = async (ops: import("../doc/types").Op[]) => { calls.push(ops); return null; };
  useProject.setState({ send });
  return calls;
}
