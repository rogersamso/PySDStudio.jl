// The UI's copy of the open project. The engine is the authority: edits go out as
// operations (send), and come back as patches (from the reply or the event stream).
import { create } from "zustand";
import { api, subscribe } from "../api/client";
import { isMtk, isReadOnly, MTK_OPS, VIEW_OPS, type Conversion, type Op, type OpsAnswer, type Patch, type Project, type RunRecord, type ServerEvent, type Variable } from "../doc/types";

/** What the UI says when something tries to edit a read-only (Python PySD) model. */
export const MTK_MESSAGE = "Not in a ModelingToolkit model: the editor changes its code for equations, values, " +
  "initial values, units, descriptions, limits, new and deleted variables, renames, flows and the time settings.";
export const READ_ONLY_MESSAGE = "This is a Python PySD model, open read-only: it can be explored and run, not edited. " +
  "Use Convert to PySD.jl (in the banner) to get a model you can edit.";

export interface ProjectState {
  project: Project | null;
  /** variables by id (kept in step with project.doc.variables) */
  vars: Map<string, Variable>;
  selection: string[];                 // selected Variable ids (or "region:<id>")
  runs: RunRecord[];
  activeRun: string | null;
  error: string | null;
  /** when the open project was last saved (ms), by any client; null = not since it was opened */
  savedAt: number | null;
  /** how the open project was converted from a Python PySD model, until another one is loaded */
  conversion: Conversion | null;
  /** how many times a project was loaded (open, import, new, another client's open): what belongs
   *  to the previous model (check result, compared runs, time cursor) is dropped when it changes */
  loads: number;

  /** open `p`; a Convert's answer carries `conversion`, kept (out of the project) for the notice */
  load: (p: Project) => void;
  setConversion: (c: Conversion | null) => void;
  /** send operations; resolves with the engine's answer, or null when it refused them (error set) */
  send: (ops: Op[]) => Promise<OpsAnswer | null>;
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
  return {
    ...p, doc, layout, version, dirty: patch.dirty ?? p.dirty,   // an automatic layout patch has no `dirty`
    name: patch.name ?? p.name, path: patch.path ?? p.path,
  };
}

const inflight = new Set<Promise<void>>();

/** Resolves when every operation sent so far has been answered (e.g. run after an edit). */
export async function whenSent(): Promise<void> {
  while (inflight.size) await Promise.all([...inflight]);
}

export const useProject = create<ProjectState>((set, get) => ({
  project: null,
  vars: new Map(),
  selection: [],
  runs: [],
  activeRun: null,
  error: null,
  savedAt: null,
  conversion: null,
  loads: 0,

  load: (p) => {
    let project = p, conversion: Conversion | null = null;
    if (p.conversion) ({ conversion, ...project } = p);
    set((s) => ({ project, vars: index(project), selection: [], savedAt: null, conversion, loads: s.loads + 1 }));
  },
  setConversion: (c) => set({ conversion: c }),

  send: async (ops) => {
    // a read-only model takes only what changes how it is drawn (the engine refuses the rest too)
    if (isReadOnly(get().project) && ops.some((op) => !VIEW_OPS.has(op.op))) {
      set({ error: READ_ONLY_MESSAGE });
      return null;
    }
    if (isMtk(get().project) && ops.some((op) => !VIEW_OPS.has(op.op) && !MTK_OPS.has(op.op))) {
      set({ error: MTK_MESSAGE });
      return null;
    }
    let done!: () => void;
    const pending = new Promise<void>((r) => (done = r));
    inflight.add(pending);
    try {
      const r = await api.ops(ops, get().project?.version);
      const p = get().project;
      if (p && r.version > p.version) {
        const np = applyPatch(p, r.patch, r.version);
        set({ project: np, vars: index(np) });
      }
      return r;
    } catch (e) {
      set({ error: (e as Error).message });
      return null;
    } finally {
      inflight.delete(pending);
      done();
    }
  },

  select: (ids) => set({ selection: ids }),
  setError: (e) => set({ error: e }),
  setActiveRun: (id) => set({ activeRun: id }),
}));

/** Whether the open model is read-only (a Python PySD model). */
export const useReadOnly = (): boolean => useProject((s) => isReadOnly(s.project));

// ---------------------------------------------------------------------------
// re-fetching the whole project (GET /api/project)
//
// After a `project` event (another client opened/imported/created a model), a gap in the
// `ops` versions, or a reconnect of the event stream. One request at a time: a reload asked
// while one is in flight runs once more after it, and only the newest answer is kept.

let reloading: Promise<void> | null = null;
const PING_GRACE_MS = 2000;
let reloadAgain = false;

/** Fetch the open project from the engine and show it. Coalesces concurrent calls. */
export function reload(): Promise<void> {
  if (reloading) { reloadAgain = true; return reloading; }
  reloading = (async () => {
    try {
      do {
        reloadAgain = false;
        const np = await api.project();
        if (!reloadAgain) replace(np);
      } while (reloadAgain);
    } catch (e) {
      useProject.getState().setError((e as Error).message);
    } finally {
      reloading = null;
    }
  })();
  return reloading;
}

/** Show a fetched project: the same model keeps its selection (ids that still exist). */
function replace(np: Project) {
  const s = useProject.getState();
  const p = s.project;
  if (p && p.name === np.name && p.path === np.path) {
    const vars = index(np);
    const selection = s.selection.filter((id) => vars.has(id) || id.startsWith("region:"));
    useProject.setState({ project: np, vars, selection });
  } else s.load(np);
}

/** Exposed for tests: the event handler. */
export function onEvent(e: ServerEvent) {
  const s = useProject.getState();
  switch (e.type) {
    case "project": {
      // the engine's version never goes backwards: a version we hold is a project we have
      // (e.g. our own open, loaded from the reply); anything newer is fetched
      const p = s.project;
      if (p && e.version <= p.version && e.name === p.name) return;
      void reload();
      break;
    }
    case "ops": {
      const p = s.project;
      if (!p || e.version <= p.version) return;             // already applied (our own reply)
      if (e.version !== p.version + 1) {                    // missed an event: reload
        void reload();
        return;
      }
      const np = applyPatch(p, e.patch, e.version);
      // a save (ours or another client's) carries the path; an undo back to the saved state doesn't
      useProject.setState(e.patch.dirty === false && e.patch.path !== undefined
        ? { project: np, vars: index(np), savedAt: Date.now() }
        : { project: np, vars: index(np) });
      break;
    }
    case "ping": {
      // the engine is ahead: an event was lost. The ops event of a fresh edit can trail the
      // ping by a moment, so look again shortly before fetching everything.
      const p = s.project;
      if (!p || e.version <= p.version) return;
      setTimeout(() => {
        const q = useProject.getState().project;
        if (q && e.version > q.version) void reload();
      }, PING_GRACE_MS);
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
  const sub = subscribe(onEvent, (reconnected) => {
    // events may have been missed while the stream was down: fetch the project and runs again
    if (!reconnected) return;
    void reload();
    api.runs().then((runs) => useProject.setState({ runs }), () => {});
  });
  try {
    useProject.getState().load(await api.project());
    useProject.setState({ runs: await api.runs() });
  } catch (e) {
    useProject.getState().setError((e as Error).message);
  }
  return sub.close;
}
