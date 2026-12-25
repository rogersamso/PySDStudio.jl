// Project-level actions used by the toolbar, the dialogs and the keyboard shortcuts.
import { useCanvas } from "../canvas/state";
import { deleteOps } from "../canvas/keys";
import { api } from "../api/client";
import { useProject } from "../store/project";
import { useUi } from "./ui";

function fail(e: unknown) {
  useProject.getState().setError((e as Error).message);
}

/** Commit whatever is being typed (editors commit on blur) before a project action. */
function commitTyping() {
  const a = document.activeElement as HTMLElement | null;
  if (a && a !== document.body) a.blur();
}

/** Save; `name` renames the model (Save as a new name). */
export async function save(path?: string, name?: string): Promise<boolean> {
  commitTyping();
  const p = useProject.getState().project;
  if (!p) return false;
  if (!path && !p.path) { useUi.getState().setDialog("saveAs"); return false; }
  // let blur commits reach the engine first
  await new Promise((r) => setTimeout(r, 150));
  try { await writeProject(path, name); return true; } catch (e) { fail(e); return false; }
}

/** Save without touching focus (autosave: the user may be typing). Throws on failure. */
export async function writeProject(path?: string, name?: string): Promise<void> {
  const r = await api.save(path, name);
  const cur = useProject.getState().project;
  if (cur) useProject.setState({ project: { ...cur, path: r.path, name: r.name ?? cur.name, dirty: false }, savedAt: Date.now() });
}

// open/import/new: false on failure (the file dialog then stays open)
export async function openProject(path: string): Promise<boolean> {
  try { useProject.getState().load(await api.open(path)); return true; } catch (e) { fail(e); return false; }
}
export async function importModel(path: string, into?: string): Promise<boolean> {
  try {
    const p = await api.import(path, into);
    useCanvas.getState().setTidyAfterImport(true);     // the map removes the diagram's overlaps once
    useProject.getState().load(p);
    return true;
  } catch (e) { fail(e); return false; }
}
export async function newProject(name: string): Promise<boolean> {
  try { useProject.getState().load(await api.newProject(name)); return true; } catch (e) { fail(e); return false; }
}
export async function undo() {
  commitTyping();
  try { await api.undo(); } catch (e) { fail(e); }
}
export async function redo() {
  commitTyping();
  try { await api.redo(); } catch (e) { fail(e); }
}

/** Delete the selected variables (regions are left to the canvas). */
/** Delete the selection: variables (with their pipes, clouds and links) and empty regions. */
export async function deleteSelection() {
  const s = useProject.getState();
  if (!s.selection.length) return;
  const ops = deleteOps(s.selection);
  if (!ops.length) return;
  await s.send(ops);
  s.select([]);
}

export async function checkModel() {
  try {
    const r = await api.check(true);
    useUi.setState({ check: { at: Date.now(), ok: r.ok, global: r.global, byVar: r.diagnostics } });
  } catch (e) { fail(e); }
}

/** Ask before throwing away unsaved changes. */
export function confirmDiscard(): boolean {
  const p = useProject.getState().project;
  return !p?.dirty || window.confirm("The model has unsaved changes. Continue without saving?");
}

/** Convert to PySD.jl: the engine translates the model a Python PySD model came from (the .mdl or
 *  XMILE file next to its .py) again, as an import, or else converts its Python code, and opens it;
 *  the runs made so far stay. The answer's `conversion` (kept by the store) feeds the notice. */
export async function convertToJulia(): Promise<boolean> {
  if (!confirmDiscard()) return false;
  try {
    const p = await api.convert();
    useCanvas.getState().setTidyAfterImport(true);     // as an import: the diagram's overlaps go once
    useProject.getState().load(p);
    return true;
  } catch (e) { fail(e); return false; }
}
