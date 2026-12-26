// Light or dark: follow the computer (auto, the default) or choose one, remembered in the browser;
// and the palette (plum & peach, the default, or another), remembered too, as `data-palette`.
// The theme is the `data-theme` attribute of <html> ("light" or "dark"); the CSS variables of
// index.css and results/results.css hang on it. index.html sets it before the app loads, so a dark
// computer doesn't flash a light page.
import { create } from "zustand";

export type ThemeChoice = "auto" | "light" | "dark";
export const THEME_KEY = "pysdstudio-theme";
const ORDER: ThemeChoice[] = ["auto", "light", "dark"];

export const PALETTES = [
  { key: "plum", label: "Plum & peach" },
  { key: "ocean", label: "Ocean" },
  { key: "forest", label: "Forest" },
  { key: "slate", label: "Slate" },
] as const;
export type Palette = (typeof PALETTES)[number]["key"];
export const PALETTE_KEY = "pysdstudio-palette";

/** The remembered palette (anything else: plum). */
export function parsePalette(saved: string | null): Palette {
  return PALETTES.find((p) => p.key === saved)?.key ?? "plum";
}

/** The remembered choice (anything else: auto). */
export function parseChoice(saved: string | null): ThemeChoice {
  return saved === "light" || saved === "dark" ? saved : "auto";
}

/** Dark or not, for a choice and the computer's own setting. */
export function resolveDark(choice: ThemeChoice, osDark: boolean): boolean {
  return choice === "auto" ? osDark : choice === "dark";
}

/** The next choice of the switch: auto → light → dark → auto. */
export function nextChoice(c: ThemeChoice): ThemeChoice {
  return ORDER[(ORDER.indexOf(c) + 1) % ORDER.length];
}

function osQuery(): MediaQueryList | null {
  return typeof window !== "undefined" && typeof window.matchMedia === "function" ? window.matchMedia("(prefers-color-scheme: dark)") : null;
}
function stored(key = THEME_KEY): string | null {
  try { return localStorage.getItem(key); } catch { return null; }
}
function applyPalette(p: Palette) {
  if (typeof document !== "undefined") document.documentElement.dataset.palette = p;
}
function apply(dark: boolean) {
  if (typeof document !== "undefined") document.documentElement.dataset.theme = dark ? "dark" : "light";
}

interface ThemeState {
  choice: ThemeChoice;
  /** what shows now */
  dark: boolean;
  setChoice: (c: ThemeChoice) => void;
  palette: Palette;
  setPalette: (p: Palette) => void;
}

export const useTheme = create<ThemeState>((set) => {
  const choice = parseChoice(stored());
  const dark = resolveDark(choice, !!osQuery()?.matches);
  apply(dark);
  const palette = parsePalette(stored(PALETTE_KEY));
  applyPalette(palette);
  return {
    choice,
    dark,
    palette,
    setPalette: (p) => {
      try { localStorage.setItem(PALETTE_KEY, p); } catch { /* private mode */ }
      applyPalette(p);
      set({ palette: p });
    },
    setChoice: (c) => {
      try { localStorage.setItem(THEME_KEY, c); } catch { /* private mode */ }
      const d = resolveDark(c, !!osQuery()?.matches);
      apply(d);
      set({ choice: c, dark: d });
    },
  };
});

/** Follow the computer's setting while the choice is auto. Returns the clean-up. */
export function followSystemTheme(): () => void {
  const q = osQuery();
  if (!q) return () => {};
  const on = () => {
    const { choice } = useTheme.getState();
    const dark = resolveDark(choice, q.matches);
    apply(dark);
    useTheme.setState({ dark });
  };
  q.addEventListener("change", on);
  return () => q.removeEventListener("change", on);
}
