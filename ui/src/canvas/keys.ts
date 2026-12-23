// Keyboard shortcuts of the canvas (design §6): S F A P L R V, Esc, Del, F2, /.
import { useEffect, type RefObject } from "react";
import type { Op } from "../doc/types";
import { useProject } from "../store/project";
import { useTool, type Tool } from "./tools";
import { editKey, useCanvas } from "./state";
import { cloudKey, linkKey } from "./model";
import type { SceneBuilder } from "./build";

const KEYS: Record<string, Tool> = {
  s: "stock", f: "flow", a: "auxiliary", p: "parameter", l: "link", r: "region", v: "select",
};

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
  for (const id of ids) {
    if (id.startsWith("region:")) {
      const key = id.slice(7);
      const members = p.doc.variables.filter((v) => (p.layout.nodes[v.id]?.region ?? v.component) === key);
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
  void linkKey;
  const set = { flows, clouds, links, regions };
  if (Object.values(set).some((m) => Object.keys(m).length)) ops.push({ op: "layout", set });
  return ops;
}

export function useCanvasKeys(_builder: RefObject<SceneBuilder>) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (typingIn(e.target) || e.defaultPrevented) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const k = e.key.toLowerCase();
      if (k === "escape") {
        useTool.getState().setTool("select");
        useCanvas.getState().setEditing(null);
        useCanvas.getState().setSearchOpen(false);
        return;
      }
      if (e.key === "/") {
        e.preventDefault();
        useCanvas.getState().setSearchOpen(true);
        return;
      }
      if (k === "delete" || k === "backspace") {
        const sel = useProject.getState().selection;
        if (!sel.length) return;
        e.preventDefault();
        const ops = deleteOps(sel);
        if (ops.length) useProject.getState().send(ops).then(() => useProject.getState().select([]));
        return;
      }
      if (k === "f2" || k === "enter") {
        const sel = useProject.getState().selection;
        if (sel.length === 1 && useProject.getState().vars.has(sel[0])) {
          e.preventDefault();
          useCanvas.getState().setEditing(editKey(sel[0]));
        }
        return;
      }
      if (!e.shiftKey && KEYS[k]) {
        e.preventDefault();
        useTool.getState().setTool(KEYS[k]);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
}
