// Global keyboard shortcuts: ONE handler for the whole app (installed by the Toolbar).
//
//   Ctrl/Cmd+S            save (also while typing: commits the field first)
//   Ctrl/Cmd+Z            undo           Ctrl/Cmd+Shift+Z, Ctrl/Cmd+Y   redo
//   Delete / Backspace    delete the selected variables (deleteVariable)
//   Ctrl/Cmd+C, X, V      copy, cut, paste on the map: the browser's clipboard events (canvas/copyPaste.ts)
//   Ctrl/Cmd+D            duplicate the selection
//   V or Esc select · S stock · F flow · A auxiliary · P parameter · K lookup · L link · R region
//   /                     window event "pysdstudio:search" (for whoever offers search)
//   Ctrl/Cmd+Shift+F      focus mode: the map fills the window (shell/layout.ts)
//
// Delete/Backspace act only on the map and in the lens's diagram: not in the side panel,
// toolbar, results, nor on the lens window's own buttons and lists (a focused button there
// would delete the selection by surprise). Ctrl+D likewise, except from the toolbar.
// Shortcuts other than Ctrl+S are ignored while typing (inputs, textareas, selects,
// contenteditable, an editable CodeMirror), so text editing keeps its own undo and Backspace.
// Dialogs: a MODAL one (aria-modal="true": the file dialogs) blocks everything but Ctrl+S;
// a non-modal window (role=dialog without aria-modal: the lens window, search) gets the
// full set, like the map: the lens shows the same variables, so its keys mean the same.
// The canvas should NOT bind these keys itself: it relies on this handler (tool changes go
// through useTool, deletion through the store selection). Extra global shortcuts can be added
// with addShortcut().
import { useTool, type Tool } from "../canvas/tools";
import { save, undo, redo, deleteSelection } from "./actions";
import { useLayout } from "./layout";
import { duplicateSelection, installClipboard } from "../canvas/copyPaste";

export interface KeyLike {
  key: string; ctrlKey?: boolean; metaKey?: boolean; shiftKey?: boolean; altKey?: boolean;
  target?: EventTarget | null;
}

/** True when the event comes from somewhere the user types text. */
export function isTypingTarget(t: EventTarget | null | undefined): boolean {
  const el = t as (HTMLElement & { isContentEditable?: boolean }) | null;
  if (!el || typeof el !== "object" || !("tagName" in el)) return false;
  const tag = el.tagName;
  if (tag === "TEXTAREA" || tag === "SELECT") return true;
  if (tag === "INPUT") {
    const type = ((el as HTMLInputElement).type || "text").toLowerCase();
    return !["checkbox", "radio", "button", "submit", "reset", "range", "color", "file"].includes(type);
  }
  if (el.isContentEditable || el.getAttribute?.("contenteditable") === "true") return true;
  // CodeMirror: only an editable one (a read-only code view keeps the shortcuts)
  const cm = el.closest?.(".cm-editor");
  return !!cm && cm.querySelector(".cm-content")?.getAttribute("contenteditable") === "true";
}

/** True inside a modal dialog (aria-modal="true"): only Ctrl+S passes. */
export function inModal(t: EventTarget | null | undefined): boolean {
  const el = t as HTMLElement | null;
  return !!el?.closest?.('[aria-modal="true"]');
}

export const TOOL_KEYS: Record<string, Tool> = {
  v: "select", s: "stock", f: "flow", a: "auxiliary", p: "parameter", k: "lookup", i: "initial", d: "data",
  l: "link", r: "region",
};

export type Action = "save" | "undo" | "redo" | "delete" | "duplicate" | "search" | "focus" | { tool: Tool };

/** What a key press means, or null. Pure: tested without a DOM. */
export function actionFor(e: KeyLike): Action | null {
  const mod = !!(e.ctrlKey || e.metaKey);
  const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
  if (mod && !e.altKey && key === "s") return "save";
  if (inModal(e.target) || isTypingTarget(e.target)) return null;
  if (mod && !e.altKey) {
    if (key === "z") return e.shiftKey ? "redo" : "undo";
    if (key === "y") return "redo";
    if (key === "f" && e.shiftKey) return "focus";
    if (key === "d" && !e.shiftKey) return (e.target as HTMLElement | null)?.closest?.(`.app-side, .app-results, ${LENS_CONTROLS}`) ? null : "duplicate";
    return null;
  }
  if (e.altKey) return null;
  if (key === "Delete" || key === "Backspace") return mapKey(e) ? "delete" : null;
  if (key === "Escape") return { tool: "select" };
  if (key === "/") return "search";
  if (!e.shiftKey && TOOL_KEYS[key]) return { tool: TOOL_KEYS[key] };
  return null;
}

/** The lens window's header, sidebar and footer: buttons and lists, not its diagram. */
const LENS_CONTROLS = ".sf-lens-head, .sf-lens-side, .sf-lens-foot";

/** In the panels, the toolbar and the lens's controls, Delete means nothing (it'd surprise on a focused button). */
function mapKey(e: KeyLike): boolean {
  const el = e.target as HTMLElement | null;
  return !el?.closest?.(`.app-side, .app-toolbar, .app-results, ${LENS_CONTROLS}`);
}

type Extra = { match: (e: KeyboardEvent) => boolean; run: (e: KeyboardEvent) => void };
const extras = new Set<Extra>();

/** Add a global shortcut (checked before the built-in ones). Returns a remover. */
export function addShortcut(s: Extra): () => void {
  extras.add(s);
  return () => extras.delete(s);
}

export function run(a: Action) {
  if (a === "save") void save();
  else if (a === "undo") void undo();
  else if (a === "redo") void redo();
  else if (a === "delete") void deleteSelection();
  else if (a === "duplicate") void duplicateSelection();
  else if (a === "search") window.dispatchEvent(new CustomEvent("pysdstudio:search"));
  else if (a === "focus") useLayout.getState().toggleFocus();
  else useTool.getState().setTool(a.tool);
}

export function installShortcuts(): () => void {
  const onKey = (e: KeyboardEvent) => {
    if (e.defaultPrevented) return;
    for (const x of extras) if (x.match(e)) { e.preventDefault(); x.run(e); return; }
    const a = actionFor(e);
    if (!a) return;
    e.preventDefault();
    run(a);
  };
  window.addEventListener("keydown", onKey);
  const clipboard = installClipboard();
  return () => { window.removeEventListener("keydown", onKey); clipboard(); };
}
