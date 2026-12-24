// Unsaved changes: the browser's "leave the page?" warning, and an opt-in autosave.
//
// Autosave is OFF by default. A save rewrites the model's DSL files (deterministic output:
// a hand-written model may be reformatted the first time), and people keep their models
// in git or edit them by hand too: writing the files must be their choice. Once switched on
// (status bar), it is remembered by this browser (localStorage) and saves AUTOSAVE_SECONDS
// after the last change, only for a project that already has a folder: a model that has
// never been saved is never written anywhere by itself.
import type { Project } from "../doc/types";
import { useProject } from "../store/project";
import { writeProject } from "./actions";
import { useUi } from "./ui";

export const AUTOSAVE_KEY = "pysdstudio-autosave";     // ui.ts reads it for the initial state
export const AUTOSAVE_SECONDS = 10;

export function setAutosave(on: boolean) {
  try { localStorage.setItem(AUTOSAVE_KEY, on ? "on" : "off"); } catch { /* private mode: this tab only */ }
  useUi.setState({ autosave: on });
}

/** Whether an autosave may write `p` now. */
export function canAutosave(p: Project | null, on: boolean): boolean {
  return on && !!p && p.dirty && !!p.path;
}

/** Start autosaving (follows the toggle and the project). Returns a stopper. */
export function installAutosave(): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let saving = false;
  let failedAt = -1;                 // version whose autosave failed: wait for the next change

  const schedule = () => {
    clearTimeout(timer);
    const p = useProject.getState().project;
    if (!canAutosave(p, useUi.getState().autosave) || p!.version === failedAt) return;
    timer = setTimeout(run, AUTOSAVE_SECONDS * 1000);
  };
  const run = async () => {
    const p = useProject.getState().project;
    if (!canAutosave(p, useUi.getState().autosave)) return;
    if (saving) { schedule(); return; }
    saving = true;
    try {
      await writeProject();
    } catch (e) {
      failedAt = p!.version;
      useProject.getState().setError(`Autosave failed: ${(e as Error).message}`);
    } finally {
      saving = false;
    }
  };

  const offProject = useProject.subscribe((s, prev) => {
    const a = s.project, b = prev.project;
    if (a?.version !== b?.version || a?.dirty !== b?.dirty || a?.path !== b?.path) schedule();
  });
  const offUi = useUi.subscribe((s, prev) => { if (s.autosave !== prev.autosave) schedule(); });
  schedule();
  return () => { clearTimeout(timer); offProject(); offUi(); };
}

/** Warn before leaving the page (reload, close, navigate) while the project has unsaved changes. */
export function installUnsavedGuard(): () => void {
  const warn = (e: BeforeUnloadEvent) => {
    if (!useProject.getState().project?.dirty) return;
    e.preventDefault();
    e.returnValue = "";              // older browsers need it set
  };
  window.addEventListener("beforeunload", warn);
  return () => window.removeEventListener("beforeunload", warn);
}

/** "just now", "12 s ago", "3 min ago", or the time of day. */
export function formatAgo(then: number, now: number): string {
  const s = Math.max(0, Math.round((now - then) / 1000));
  if (s < 5) return "just now";
  if (s < 60) return `${s} s ago`;
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  return "at " + new Date(then).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}
