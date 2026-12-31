// Copy, cut, paste and duplicate on the map (design §6): the actions the keyboard, the toolbar and
// the menus call. Ctrl/Cmd+C, X and V go through the browser's clipboard events (they work over plain
// http too); buttons and menus use the Clipboard API, with the app's own copy as a fallback.
import { isTranslated, type Fragment, type Point } from "../doc/types";
import { useProject } from "../store/project";
import { isTypingTarget, inModal } from "../shell/shortcuts";
import { deleteOps } from "./keys";
import { useCanvas } from "./state";
import {
  buildFragment, fragmentCentre, nextSpot, parseFragment, pending, readClipboard, recalled, remember, selectionMembers,
  writeClipboard,
} from "./clipboard";

/** What the map tells the actions: where a paste goes and which component is there. */
export interface MapHooks {
  /** the pointer when it is over the map ("pointer"), else the centre of the view; flow coordinates */
  anchor: (where: "pointer" | "centre") => Point | null;
  /** the component (and view region) at a point of the map */
  target: (at: Point) => { component?: string; region?: string };
}

let map: MapHooks | null = null;

/** The map registers itself while it is shown. Returns the remover. */
export function registerMap(h: MapHooks): () => void {
  map = h;
  return () => { if (map === h) map = null; };
}

const say = (text: string) => useCanvas.getState().say(text);
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

/** A read-only (Python PySD) model: nothing is copied out of it (its equations are Python) nor
 *  pasted into it. Says so and returns true. */
function readOnlyBlocked(): boolean {
  if (!isTranslated(useProject.getState().project)) return false;
  say("A Python PySD model can't be copied or changed: convert it to PySD.jl first");
  return true;
}

/** The fragment of the current selection (with positions placed but not yet saved), or null. */
export function selectionFragment(selection = useProject.getState().selection): Fragment | null {
  const p = useProject.getState().project;
  if (!p || !selection.length) return null;
  const placed = useCanvas.getState().placed;
  return buildFragment(p, selection, (id) => placed[id]);
}

/** The text Copy puts on the clipboard, or null when nothing is selected. */
export function copyText(selection?: string[]): string | null {
  const f = selectionFragment(selection);
  return f ? JSON.stringify(f) : null;
}

function copied(f: Fragment, verb: string) {
  say(`${verb} ${plural(f.variables.length, "variable")}`);
}

/** Copy (from a button or a menu). */
export async function copySelection(selection?: string[]): Promise<boolean> {
  if (readOnlyBlocked()) return false;
  const text = copyText(selection);
  if (!text) { say("Select something to copy"); return false; }
  await writeClipboard(text);
  copied(JSON.parse(text) as Fragment, "Copied");
  return true;
}

/** The operations that delete what a selection stands for: a selected region with its variables. */
export function cutOps(selection: string[]) {
  const p = useProject.getState().project;
  if (!p) return [];
  const { ids } = selectionMembers(p, selection);
  const regions = selection.filter((id) => id.startsWith("region:"));
  return deleteOps([...ids, ...regions]);
}

async function removeSelection(selection: string[]) {
  const ops = cutOps(selection);
  if (!ops.length) return;
  const s = useProject.getState();
  if (await s.send(ops)) s.select([]);
}

/** Cut (from a button or a menu): copy, then delete with the usual delete operations. */
export async function cutSelection(selection = useProject.getState().selection): Promise<boolean> {
  if (readOnlyBlocked()) return false;
  const text = copyText(selection);
  if (!text) { say("Select something to cut"); return false; }
  await writeClipboard(text);
  await removeSelection(selection);
  copied(JSON.parse(text) as Fragment, "Cut");
  return true;
}

/** What a paste did, in a few words. A Duplicate (`verb` "Duplicated") always renames: it names
 *  the copies ("Duplicated birth_rate → birth_rate_2") rather than calling them renamed. */
export function pasteSummary(r: { ids: string[]; components: string[]; renamed: Record<string, string>; notes: { message: string }[] },
  verb: "Pasted" | "Duplicated" = "Pasted"): string {
  const ren = Object.entries(r.renamed);
  const list = ren.slice(0, 3).map(([a, b]) => `${a} → ${b}`).join(", ") + (ren.length > 3 ? ` and ${ren.length - 3} more` : "");
  const parts = [verb === "Duplicated" && ren.length && !r.components.length ? `Duplicated ${list}` : `${verb} ${plural(r.ids.length, "variable")}`];
  if (r.components.length) parts[0] += ` in ${plural(r.components.length, "new region")}`;
  if (ren.length && !parts[0].includes(" → ")) parts.push("renamed " + list);
  for (const n of r.notes.slice(0, 2)) parts.push(n.message);
  if (r.notes.length > 2) parts.push(`${r.notes.length - 2} more notes`);
  return parts.join("; ");
}

/**
 * Paste a fragment. `where`: a point of the map, the pointer (keyboard; the centre of the view when
 * the pointer isn't over the map) or the centre of the view (toolbar). Repeated pastes at the same
 * spot step aside; `first` = 1 starts aside (Duplicate). The pasted variables are selected.
 */
export async function pasteFragment(f: Fragment, where: Point | "pointer" | "centre", first = 0,
  verb: "Pasted" | "Duplicated" = "Pasted"): Promise<boolean> {
  const s = useProject.getState();
  if (!s.project || readOnlyBlocked()) return false;
  if (!f.variables.length) { say("Nothing to paste"); return false; }
  const aim = typeof where === "object" ? where : map?.anchor(where) ?? fragmentCentre(f);
  const at = aim ? nextSpot(JSON.stringify(f), aim, first) : undefined;
  const target = at ? map?.target(at) ?? {} : {};
  const r = await s.send([{ op: "paste", fragment: f, ...target, ...(at ? { at } : {}) }]);
  const res = r?.results?.[0];
  if (!res) return false;
  useProject.getState().select([...res.ids, ...res.components.map((c) => `region:${c}`)]);
  say(pasteSummary(res, verb));
  return true;
}

/** Paste clipboard text; says so when it holds no model fragment. */
export async function pasteText(text: string | null, where: Point | "pointer" | "centre"): Promise<boolean> {
  const f = parseFragment(text);
  if (!f) { say("The clipboard holds no model fragment: copy some variables first"); return false; }
  return pasteFragment(f, where);
}

/** Paste (from a button or a menu): the system clipboard, else the app's last copy. */
export async function pasteClipboard(where: Point | "pointer" | "centre" = "centre"): Promise<boolean> {
  return pasteText(await readClipboard(), where);
}

/** Duplicate: paste the selection next to itself, without touching the clipboard. */
export async function duplicateSelection(selection = useProject.getState().selection): Promise<boolean> {
  if (readOnlyBlocked()) return false;
  const f = selectionFragment(selection);
  if (!f) { say("Select something to duplicate"); return false; }
  const c = fragmentCentre(f);
  return pasteFragment(f, c ?? "centre", c ? 1 : 0, "Duplicated");
}

// ---- Ctrl/Cmd+C, X, V: the browser's clipboard events ------------------------------------

/** Whether a clipboard event is the map's: not while typing, in a modal dialog, in the side or
 *  results panel, nor when the page has text selected (then the browser copies that text). */
function forMap(e: Event): boolean {
  const t = e.target as HTMLElement | null;
  if (isTypingTarget(t) || inModal(t) || t?.closest?.(".app-side, .app-results")) return false;
  const sel = typeof document.getSelection === "function" ? document.getSelection() : null;
  return !(sel && !sel.isCollapsed && sel.toString().trim());
}

function onCopy(e: ClipboardEvent, cut: boolean) {
  if (pending.text !== null) {                  // a button's execCommand("copy")
    e.clipboardData?.setData("text/plain", pending.text);
    pending.text = null;
    e.preventDefault();
    return;
  }
  if (e.defaultPrevented || !forMap(e)) return;
  if (useProject.getState().selection.length && readOnlyBlocked()) { e.preventDefault(); return; }
  const selection = useProject.getState().selection;
  const text = copyText(selection);
  if (!text) return;
  e.preventDefault();
  e.clipboardData?.setData("text/plain", text);
  remember(text);
  if (cut) void removeSelection(selection);
  copied(JSON.parse(text) as Fragment, cut ? "Cut" : "Copied");
}

function onPaste(e: ClipboardEvent) {
  if (e.defaultPrevented || !forMap(e) || !useProject.getState().project) return;
  const data = e.clipboardData?.getData("text/plain") ?? "";
  e.preventDefault();
  void pasteText(data.trim() ? data : recalled(), "pointer");
}

/** Listen to copy, cut and paste on the document (installed with the shortcuts). */
export function installClipboard(): () => void {
  const copy = (e: Event) => onCopy(e as ClipboardEvent, false);
  const cut = (e: Event) => onCopy(e as ClipboardEvent, true);
  const paste = (e: Event) => onPaste(e as ClipboardEvent);
  document.addEventListener("copy", copy);
  document.addEventListener("cut", cut);
  document.addEventListener("paste", paste);
  return () => {
    document.removeEventListener("copy", copy);
    document.removeEventListener("cut", cut);
    document.removeEventListener("paste", paste);
  };
}
