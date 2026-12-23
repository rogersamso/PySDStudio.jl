// The UI's copy of the open project. The engine is the authority: edits go out as
// operations (send), and come back as patches (from the reply or the event stream).
import { create } from "zustand";
import { api, subscribe } from "../api/client";
import type { Op, Patch, Project, RunRecord, ServerEvent, Variable } from "../doc/types";

export interface ProjectState {
  project: Project | null;
  /** variables by id (kept in step with project.doc.variables) */
  vars: Map<string, Variable>;
  selection: string[];                 // selected Variable ids (or "region:<id>")
  runs: RunRecord[];
  activeRun: string | null;
  error: string | null;

  load: (p: Project) => void;
  send: (ops: Op[]) => Promise<void>;
  select: (ids: string[]) => void;
  setError: (e: string | null) => void;
  setActiveRun: (id: string | null) => void;
}

function index(p: Project | null): Map<string, Variable> {
  return new Map((p?.doc.variables ?? []).map((v) => [v.id, v]));
}

function mergeRecord<T>(list: T[], key: (x: T) => string, patch?: Record<string, T | null>): T[] {
  if (!patch) return list;
  const out: T[] = [];
  const seen = new Set<string>();
  for (const x of list) {
    const k = key(x);
    seen.add(k);
    if (k in patch) {
      const v = patch[k];
      if (v != null) out.push(v);
    } else out.push(x);
  }
  for (const [k, v] of Object.entries(patch)) if (!seen.has(k) && v != null) out.push(v);
  return out;
}

function mergeMap<T>(rec: Record<string, T>, patch?: Record<string, T | null>): Record<string, T> {
  if (!patch) return rec;
  const out = { ...rec };
  for (const [k, v] of Object.entries(patch)) {
    if (v == null) delete out[k];
    else out[k] = v;
  }
  return out;
}

/** Apply an engine patch to a project (pure). */
export function applyPatch(p: Project, patch: Patch, version: number): Project {
  const d = p.doc;
  const doc = {
    ...d,
    variables: mergeRecord(d.variables, (v) => v.id, patch.variables),
    components: mergeRecord(d.components, (c) => c.id, patch.components),
    dimensions: mergeRecord(d.dimensions, (x) => x.name, patch.dimensions),
    inputs: mergeRecord(d.inputs, (x) => x.name, patch.inputs),
    units: mergeRecord(d.units, (x) => x.symbol, patch.units),
    code: mergeRecord(d.code, (x) => x.id, patch.code),
    time: patch.time ?? d.time,
    numerics: patch.numerics ?? d.numerics,
  };
  const l = p.layout;
  const pl = patch.layout ?? {};
  const layout = {
    ...l,
    nodes: mergeMap(l.nodes, pl.nodes),
    flows: mergeMap(l.flows, pl.flows),
    clouds: mergeMap(l.clouds, pl.clouds),
    regions: mergeMap(l.regions, pl.regions),
    links: mergeMap(l.links, pl.links),
    lenses: patch.lenses ?? l.lenses,
    stories: patch.stories ?? l.stories,
  };
  return { ...p, doc, layout, version, dirty: patch.dirty ?? true };
}

export const useProject = create<ProjectState>((set, get) => ({
  project: null,
  vars: new Map(),
  selection: [],
  runs: [],
  activeRun: null,
  error: null,

  load: (p) => set({ project: p, vars: index(p), selection: [] }),

  send: async (ops) => {
    try {
      const r = await api.ops(ops, get().project?.version);
      const p = get().project;
      if (p && r.version > p.version) {
        const np = applyPatch(p, r.patch, r.version);
        set({ project: np, vars: index(np) });
      }
    } catch (e) {
      set({ error: (e as Error).message });
    }
  },

  select: (ids) => set({ selection: ids }),
  setError: (e) => set({ error: e }),
  setActiveRun: (id) => set({ activeRun: id }),
}));

function onEvent(e: ServerEvent) {
  const s = useProject.getState();
  switch (e.type) {
    case "project":
      s.load(e.project);
      break;
    case "ops": {
      const p = s.project;
      if (!p || e.version <= p.version) return;             // already applied (our own reply)
      if (e.version !== p.version + 1) {                    // missed an event: reload
        api.project().then((np) => useProject.setState({ project: np, vars: index(np) }));
        return;
      }
      const np = applyPatch(p, e.patch, e.version);
      useProject.setState({ project: np, vars: index(np) });
      break;
    }
    case "diagnostics": {
      const p = s.project;
      if (!p) return;
      const variables = p.doc.variables.map((v) =>
        e.diagnostics[v.id] || v.diagnostics?.length ? { ...v, diagnostics: e.diagnostics[v.id] ?? [] } : v);
      const np = { ...p, doc: { ...p.doc, variables } };
      useProject.setState({ project: np, vars: index(np) });
      break;
    }
    case "run": {
      const others = s.runs.filter((r) => r.id !== e.run.id);
      if (e.run.status === "deleted") {
        useProject.setState({ runs: others, activeRun: s.activeRun === e.run.id ? null : s.activeRun });
        break;
      }
      const runs = others.concat(e.run)
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
      useProject.setState({ runs });
      break;
    }
  }
}

/** Connect to the engine: load the open project and follow its events. */
export async function connect(): Promise<() => void> {
  const unsub = subscribe(onEvent);
  try {
    useProject.getState().load(await api.project());
    useProject.setState({ runs: await api.runs() });
  } catch (e) {
    useProject.getState().setError((e as Error).message);
  }
  return unsub;
}
