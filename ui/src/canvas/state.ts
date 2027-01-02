// Canvas-local UI state (not part of the document).
import { create } from "zustand";
import type { Point } from "../doc/types";
import { initialMinimap, MINIMAP_KEY } from "./minimapView";
import { PARAM_VIEW_KEY, parseParamView, type ParamView } from "./params";

export interface CanvasState {
  /** variable being renamed inline, as editKey(id, scope) */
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
  /** the time cursor: index into the active run's time axis; null = the final time */
  timeIndex: number | null;
  setTimeIndex: (i: number | null) => void;
  /** animate the flows' dashes (off also with prefers-reduced-motion) */
  motion: boolean;
  setMotion: (b: boolean) => void;
  /** show the minimap (the map hides it anyway while the whole model is in view) */
  minimap: boolean;
  setMinimap: (b: boolean) => void;
  /** parameters on the map: shown, faded or hidden (the selected ones are always drawn) */
  params: ParamView;
  setParams: (v: ParamView) => void;
  /** the map's camera after the last move (stories record it) */
  viewport: { x: number; y: number; zoom: number };
  /** a request to move the map's camera (stories) */
  camera: { x: number; y: number; zoom: number; seq: number } | null;
  requestCamera: (c: { x: number; y: number; zoom: number }) => void;
  /** set by an import: once the map is placed, remove its diagram's overlaps (one undoable step) */
  tidyAfterImport: boolean;
  setTidyAfterImport: (b: boolean) => void;
  /** a short message shown over the map for a few seconds (what a paste did) */
  notice: { text: string; seq: number } | null;
  say: (text: string) => void;
}

let seq = 0;

/** Key of an inline rename: the same variable may be drawn on the map and in a lens. */
export const editKey = (id: string, scope?: string) => `${scope ?? "map"}:${id}`;

export const useCanvas = create<CanvasState>((set) => ({
  editing: null,
  setEditing: (editing) => set({ editing }),
  placed: {},
  setPlaced: (placed) => set({ placed }),
  flyTo: null,
  requestFly: (id) => set({ flyTo: { id, seq: ++seq } }),
  viewport: { x: 0, y: 0, zoom: 1 },
  camera: null,
  requestCamera: (c) => set({ camera: { ...c, seq: ++seq } }),
  timeIndex: null,
  setTimeIndex: (timeIndex) => set({ timeIndex }),
  motion: typeof localStorage === "undefined" || localStorage.getItem("pysdstudio-motion") !== "off",
  setMotion: (motion) => { try { localStorage.setItem("pysdstudio-motion", motion ? "on" : "off"); } catch { /* private mode */ } set({ motion }); },
  minimap: initialMinimap((() => { try { return localStorage.getItem(MINIMAP_KEY); } catch { return null; } })()),
  setMinimap: (minimap) => { try { localStorage.setItem(MINIMAP_KEY, minimap ? "on" : "off"); } catch { /* private mode */ } set({ minimap }); },
  params: parseParamView((() => { try { return localStorage.getItem(PARAM_VIEW_KEY); } catch { return null; } })()),
  setParams: (params) => { try { localStorage.setItem(PARAM_VIEW_KEY, params); } catch { /* private mode */ } set({ params }); },
  searchOpen: false,
  setSearchOpen: (searchOpen) => set({ searchOpen }),
  tidyAfterImport: false,
  setTidyAfterImport: (tidyAfterImport) => set({ tidyAfterImport }),
  notice: null,
  say: (text) => set({ notice: { text, seq: ++seq } }),
}));
