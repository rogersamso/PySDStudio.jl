// The equation editor that last had focus, so the Insert menu (and link drawing) can type into it.
import type { EditorView } from "@codemirror/view";
import { snippet } from "@codemirror/autocomplete";

let active: EditorView | null = null;
let activeKey: string | null = null;

export function setActiveEditor(view: EditorView | null, key: string | null = null) {
  active = view;
  activeKey = key;
}
export function getActiveEditor(): { view: EditorView | null; key: string | null } {
  if (active && !active.dom.isConnected) active = null;
  return { view: active, key: activeKey };
}

/** Insert a template (CodeMirror snippet syntax) at the cursor of the active editor. Returns false if none. */
export function insertTemplate(template: string): boolean {
  const { view } = getActiveEditor();
  if (!view) return false;
  const { from, to } = view.state.selection.main;
  view.focus();
  snippet(template)(view, null, from, to);
  return true;
}

/** Insert plain text at the cursor of a view (with spaces around it when needed). */
export function insertText(view: EditorView, text: string) {
  const { from, to } = view.state.selection.main;
  const doc = view.state.doc;
  const before = from > 0 ? doc.sliceString(from - 1, from) : "";
  const after = doc.sliceString(to, to + 1);
  const pre = before && /[\w)\]]/.test(before) ? " + " : "";
  const post = after && /[\w(]/.test(after) ? " " : "";
  view.dispatch({ changes: { from, to, insert: pre + text + post }, selection: { anchor: from + pre.length + text.length } });
  view.focus();
}
