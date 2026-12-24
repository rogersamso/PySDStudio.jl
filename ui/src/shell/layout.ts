// The app's layout: map focus mode, the side panel (collapsed, width) and full screen.
//
// Focus mode hides the side panel and the results panel so the map fills the window; it
// doesn't touch their own state, so leaving it gives back the panels as they were. With full
// screen (the browser's own bars gone, mainly for tablets) only the toolbar and the map stay.
// Selecting a variable while the panel is hidden (focus or collapsed) never opens it: the
// user opens it (Inspector button on the map edge, Ctrl+Shift+F, or the toolbar).
import { create } from "zustand";

export const FOCUS_KEY = "pysdstudio-focus";
export const SIDE_COLLAPSED_KEY = "pysdstudio-side-collapsed";
export const SIDE_W_KEY = "pysdstudio-side-w";          // written by panels/SidePanel.tsx (its resize handle)
export const SIDE_MIN = 280;
/** On a touch screen narrower than this, the side panel starts collapsed. */
export const NARROW_TOUCH = 1300;

function stored(key: string): string | null {
  try { return localStorage.getItem(key); } catch { return null; }
}
function store(key: string, v: string) {
  try { localStorage.setItem(key, v); } catch { /* private mode */ }
}

/** Collapsed at start: the remembered choice, else on a narrow touch screen. */
export function initialSideCollapsed(saved: string | null, coarse: boolean, width: number): boolean {
  if (saved === "1" || saved === "0") return saved === "1";
  return coarse && width < NARROW_TOUCH;
}

/** A side panel width that fits the window: at least SIDE_MIN, at most 70 % (and leaves a map). */
export function clampSideWidth(w: number, viewport: number): number {
  const max = Math.max(SIDE_MIN, Math.min(viewport * 0.7, viewport - 320));
  return Math.round(Math.max(SIDE_MIN, Math.min(max, w)));
}

function coarse(): boolean {
  return typeof window !== "undefined" && !!window.matchMedia?.("(pointer: coarse)").matches;
}

interface LayoutState {
  focus: boolean;
  sideCollapsed: boolean;
  fullscreen: boolean;
  toggleFocus: () => void;
  setSideCollapsed: (c: boolean) => void;
}

export const useLayout = create<LayoutState>((set, get) => ({
  focus: stored(FOCUS_KEY) === "1",
  sideCollapsed: initialSideCollapsed(stored(SIDE_COLLAPSED_KEY), coarse(), typeof window !== "undefined" ? window.innerWidth : 1600),
  fullscreen: false,
  toggleFocus: () => {
    const focus = !get().focus;
    store(FOCUS_KEY, focus ? "1" : "0");
    set({ focus });
  },
  setSideCollapsed: (sideCollapsed) => {
    store(SIDE_COLLAPSED_KEY, sideCollapsed ? "1" : "0");
    // opening the panel from focus mode leaves focus mode (the user wants the panel back)
    set(sideCollapsed ? { sideCollapsed } : { sideCollapsed, focus: false });
    if (!sideCollapsed) store(FOCUS_KEY, "0");
  },
}));

// ---------------------------------------------------------------------------
// full screen (the Fullscreen API; Safari on iPad has the webkit-prefixed one)

type FsDoc = Document & { webkitFullscreenEnabled?: boolean; webkitFullscreenElement?: Element | null; webkitExitFullscreen?: () => Promise<void> };
type FsEl = HTMLElement & { webkitRequestFullscreen?: () => Promise<void> };

export function fullscreenSupported(): boolean {
  const d = document as FsDoc;
  return !!(d.fullscreenEnabled || d.webkitFullscreenEnabled);
}
function fullscreenElement(): Element | null {
  const d = document as FsDoc;
  return d.fullscreenElement ?? d.webkitFullscreenElement ?? null;
}
export async function toggleFullscreen(): Promise<void> {
  const d = document as FsDoc;
  const el = document.documentElement as FsEl;
  try {
    if (fullscreenElement()) await (d.exitFullscreen?.() ?? d.webkitExitFullscreen?.());
    else await (el.requestFullscreen?.() ?? el.webkitRequestFullscreen?.());
  } catch { /* refused (no user gesture): nothing to do */ }
}

/** Follow full screen (also left with Esc) and keep the side panel width inside the window. */
export function installLayout(): () => void {
  const onFs = () => useLayout.setState({ fullscreen: !!fullscreenElement() });
  const fit = () => {
    const root = document.documentElement;
    const cur = parseFloat(root.style.getPropertyValue("--side-w") || stored(SIDE_W_KEY) || "");
    if (!Number.isFinite(cur)) return;
    const w = clampSideWidth(cur, window.innerWidth);
    if (w !== cur) root.style.setProperty("--side-w", `${w}px`);
  };
  document.addEventListener("fullscreenchange", onFs);
  document.addEventListener("webkitfullscreenchange", onFs);
  window.addEventListener("resize", fit);
  fit();
  return () => {
    document.removeEventListener("fullscreenchange", onFs);
    document.removeEventListener("webkitfullscreenchange", onFs);
    window.removeEventListener("resize", fit);
  };
}
