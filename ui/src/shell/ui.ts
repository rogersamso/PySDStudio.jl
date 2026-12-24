// UI-only state of the shell and panels (not part of the document).
import { create } from "zustand";
import type { Diagnostic } from "../doc/types";


export type SideTab = "inspector" | "model" | "dimensions" | "inputs" | "units" | "components" | "code" | "diagnostics";
export type DialogMode = "open" | "import" | "saveAs" | "new" | null;

interface UiState {
  sideTab: SideTab;
  codeOpen: boolean;
  dialog: DialogMode;
  connected: boolean | null;          // null = not known yet
  /** autosave on (shell/autosave.ts; remembered in localStorage) */
  autosave: boolean;
  /** Result of the last api.check(): global diagnostics and per-variable ones. */
  check: { at: number; ok: boolean; global: Diagnostic[]; byVar: Record<string, Diagnostic[]> } | null;
  setSideTab: (t: SideTab) => void;
  toggleCode: () => void;
  setDialog: (d: DialogMode) => void;
}

export const useUi = create<UiState>((set) => ({
  sideTab: "inspector",
  codeOpen: false,
  dialog: null,
  connected: null,
  autosave: (() => { try { return localStorage.getItem("pysdstudio-autosave") === "on"; } catch { return false; } })(),
  check: null,
  setSideTab: (sideTab) => set({ sideTab }),
  toggleCode: () => set((s) => ({ codeOpen: !s.codeOpen })),
  setDialog: (dialog) => set({ dialog }),
}));
