// Keyboard shortcuts of the canvas (design §6): S F A P L R V, Esc, Del, F2, /.
import { useEffect, type RefObject } from "react";
import type { Op } from "../doc/types";
import { useProject } from "../store/project";
import { editKey, useCanvas } from "./state";
import { cloudKey } from "./model";
import type { SceneBuilder } from "./build";

/** Is the user typing somewhere (inputs, the equation editor)? */
export function typingIn(t: EventTarget | null): boolean {
  const el = t as HTMLElement | null;
  if (!el || !el.closest) return false;
  return !!el.closest("input, textarea, select, [contenteditable=''], [contenteditable='true'], .cm-editor");
}

/** Operations that delete the given variables, and their layout (pipes, clouds, links). */
export function deleteOps(ids: string[]): Op[] {
  const s = useProject.getState();
  const p = s.project;
  if (!p) return [];
  const ops: Op[] = [];
  const flows: Record<string, null> = {}, clouds: Record<string, null> = {}, links: Record<string, null> = {};
  const regions: Record<string, null> = {};
  const gone = new Set<string>();
  const deleting = new Set(ids);
  for (const id of ids) {
    if (id.startsWith("region:")) {
      const key = id.slice(7);
      // (its variables deleted in the same batch, as Cut does, don't count)
      const members = p.doc.variables.filter((v) => (p.layout.nodes[v.id]?.region ?? v.component) === key && !deleting.has(v.id));
      if (members.length) { s.setError(`Region "${key}" still has ${members.length} variables: move or delete them first`); continue; }
      if (p.doc.components.some((c) => c.id === key)) ops.push({ op: "deleteComponent", id: key });
      else regions[key] = null;
      continue;
    }
    const v = s.vars.get(id);
    if (!v) continue;
    gone.add(id);
    ops.push({ op: "deleteVariable", id });
    if (v.kind === "flow") {
      if (p.layout.flows[id]) flows[id] = null;
      for (const end of ["source", "sink"] as const) if (p.layout.clouds[cloudKey(id, end)]) clouds[cloudKey(id, end)] = null;
    }
  }
  for (const k of Object.keys(p.layout.links)) {
    const [a, b] = k.split("->");
    if (gone.has(a) || gone.has(b)) links[k] = null;
  }
  const set = { flows, clouds, links, regions };
  if (Object.values(set).some((m) => Object.keys(m).length)) ops.push({ op: "layout", set });
  return ops;
}

// The global keys (tools, Esc → select, Delete, /, Ctrl+Z/Y/S) belong to shell/shortcuts.ts.
// The canvas adds only what is its own: Esc closes inline rename and search, F2/Enter renames,
// and it opens its search on the shell's "pysdstudio:search" event.
export function useCanvasKeys(_builder: RefObject<SceneBuilder>) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (typingIn(e.target) || e.defaultPrevented) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const k = e.key.toLowerCase();
      if (k === "escape") {
        useCanvas.getState().setEditing(null);
        useCanvas.getState().setSearchOpen(false);
        return;                         // not prevented: the shell also switches to select
      }
      if (k === "f2" || k === "enter") {
        const sel = useProject.getState().selection;
        if (sel.length === 1 && useProject.getState().vars.has(sel[0])) {
          e.preventDefault();
          useCanvas.getState().setEditing(editKey(sel[0]));
        }
      }
    };
    const onSearch = () => useCanvas.getState().setSearchOpen(true);
    window.addEventListener("keydown", onKey);
    window.addEventListener("pysdstudio:search", onSearch);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("pysdstudio:search", onSearch);
    };
  }, []);
}
