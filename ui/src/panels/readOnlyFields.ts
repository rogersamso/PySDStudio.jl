// A read-only model (a Python PySD model, design.md §8): the side panel's fields and buttons are
// disabled, all but those that only look around (links to variables, section toggles, the search
// field). One observer over the panel instead of a flag in every field: whatever a tab renders
// later is disabled too.
import { useEffect, type RefObject } from "react";

/** What stays usable in a read-only model: it changes nothing. */
export const RO_ALLOWED = ".var-link, .chip.var, .chip-main, .section-toggle, [aria-label='find variable'], [data-ro-ok]";

type Control = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement | HTMLButtonElement;

/** Disable the controls under `root` (marking those it disabled). */
export function lockFields(root: HTMLElement): void {
  for (const el of root.querySelectorAll<Control>("input, select, textarea, button")) {
    if (el.matches(RO_ALLOWED) || el.disabled) continue;
    el.disabled = true;
    el.dataset.roLocked = "1";
  }
}

/** Enable again what lockFields disabled. */
export function unlockFields(root: HTMLElement): void {
  for (const el of root.querySelectorAll<Control>("[data-ro-locked]")) {
    el.disabled = false;
    delete el.dataset.roLocked;
  }
}

/** While `on`, keep the controls under `ref` disabled (as they appear or are enabled again). */
export function useReadOnlyFields(ref: RefObject<HTMLElement | null>, on: boolean): void {
  useEffect(() => {
    const root = ref.current;
    if (!on || !root) return;
    lockFields(root);
    const mo = new MutationObserver(() => lockFields(root));
    mo.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ["disabled"] });
    return () => { mo.disconnect(); unlockFields(root); };
  }, [ref, on]);
}
