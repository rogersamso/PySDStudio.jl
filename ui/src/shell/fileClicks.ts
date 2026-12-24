// File dialog clicks: what a click or tap on an entry does (pure, tested).

/** A touch screen (no precise pointer, no hover): one tap opens a file. */
export function coarsePointer(): boolean {
  return typeof window !== "undefined" && !!window.matchMedia?.("(pointer: coarse)").matches;
}

/**
 * What a click on an entry does: a folder opens on one click (any pointer); a file is
 * selected, or opened at once on a touch screen. The second click of a double-click
 * (`detail > 1`) is ignored, so it can't land on the entry that replaced the folder.
 */
export function clickAction(entry: { dir: boolean }, detail: number, coarse: boolean): "open" | "select" | null {
  if (detail > 1) return null;
  if (entry.dir) return "open";
  return coarse ? "open" : "select";
}
