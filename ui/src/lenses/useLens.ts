// The lens panel's state: which query is shown, whether it is open.
import { create } from "zustand";
import type { LensQuery } from "../doc/types";

export interface LensState {
  open: boolean;
  /** the query shown (saved or not) */
  query: LensQuery | null;
  /** id of the saved lens being shown, if any */
  savedId: string | null;
  setOpen: (b: boolean) => void;
  show: (q: LensQuery, savedId?: string | null) => void;
}

export const useLens = create<LensState>((set) => ({
  open: false,
  query: null,
  savedId: null,
  setOpen: (open) => set({ open }),
  show: (query, savedId = null) => set({ query, savedId, open: true }),
}));

/** Open a lens from anywhere (other panels can call this). */
export function showLens(q: LensQuery) {
  useLens.getState().show(q);
}

export function describeQuery(q: LensQuery): string {
  switch (q.kind) {
    case "neighbourhood":
      if (q.up && !q.down) return `What drives ${q.of}`;
      if (q.down && !q.up) return `What ${q.of} affects`;
      return `Around ${q.of}`;
    case "loop": return `Loop: ${q.ids.join(" → ")} → ${q.ids[0]}${q.others ? " (and other loops through it)" : ""}`;
    case "path": return `Paths ${q.from} → ${q.to}`;
    case "filter": {
      const parts = [q.kinds?.join("/"), q.components?.join("/"), q.unit && `unit ${q.unit}`, q.text && `"${q.text}"`, q.dims?.length && `dims ${q.dims.join("×")}`].filter(Boolean);
      return parts.length ? `Filter: ${parts.join(", ")}` : "Filter";
    }
  }
}
