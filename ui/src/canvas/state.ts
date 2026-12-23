// Canvas-local UI state (not part of the document).
import { create } from "zustand";
import type { Point } from "../doc/types";

export interface CanvasState {
  /** variable being renamed inline */
  editing: string | null;
  setEditing: (id: string | null) => void;
  /** positions placed locally (auto-layout) and not yet confirmed by the engine */
  placed: Record<string, Point>;
  setPlaced: (p: Record<string, Point>) => void;
  /** a request to fly the camera somewhere (search, lens "show on map") */
  flyTo: { id: string; seq: number } | null;
  requestFly: (id: string) => void;
  searchOpen: boolean;
  setSearchOpen: (b: boolean) => void;
}

let seq = 0;
export const useCanvas = create<CanvasState>((set) => ({
  editing: null,
  setEditing: (editing) => set({ editing }),
  placed: {},
  setPlaced: (placed) => set({ placed }),
  flyTo: null,
  requestFly: (id) => set({ flyTo: { id, seq: ++seq } }),
  searchOpen: false,
  setSearchOpen: (searchOpen) => set({ searchOpen }),
}));
