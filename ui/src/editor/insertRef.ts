// Link drawing on the canvas → reference inserted in the equation.
// The canvas dispatches window CustomEvent "pysdstudio:insert-ref" with detail {target, ref}
// (variable ids: the user drew a link ref → target). We select the target (the inspector opens it)
// and the target's main equation editor inserts the reference at its cursor (see EquationEditor `acceptRefs`).
import { create } from "zustand";
import { useProject } from "../store/project";

export interface PendingRef { target: string; ref: string; seq: number }

export const usePendingRef = create<{ pending: PendingRef | null; clear: () => void }>((set) => ({
  pending: null,
  clear: () => set({ pending: null }),
}));

let seq = 0;

export function installInsertRefListener(): () => void {
  const on = (e: Event) => {
    const d = (e as CustomEvent<{ target: string; ref: string }>).detail;
    if (!d?.target || !d?.ref) return;
    useProject.getState().select([d.target]);
    usePendingRef.setState({ pending: { target: d.target, ref: d.ref, seq: ++seq } });
    window.dispatchEvent(new CustomEvent("pysdstudio:show-panel", { detail: { tab: "inspector" } }));
  };
  window.addEventListener("pysdstudio:insert-ref", on);
  return () => window.removeEventListener("pysdstudio:insert-ref", on);
}
