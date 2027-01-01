// Light or dark: follow the computer (auto, the default) or choose one, remembered in the browser;
// and the palette (plum & peach, the default, or another), remembered too, as `data-palette`.
// The theme is the `data-theme` attribute of <html> ("light" or "dark"); the CSS variables of
// index.css and results/results.css hang on it. index.html sets it before the app loads, so a dark
// computer doesn't flash a light page.
import { create } from "zustand";
import { api, type CustomTheme } from "../api/client";

export type ThemeChoice = "auto" | "light" | "dark";
export const THEME_KEY = "pysdstudio-theme";
const ORDER: ThemeChoice[] = ["auto", "light", "dark"];

export const PALETTES = [
  { key: "plum", label: "Plum & peach" },
  { key: "ocean", label: "Ocean" },
  { key: "forest", label: "Forest" },
  { key: "slate", label: "Slate" },
] as const;
/** "custom": the theme of one's own, when the engine has one. */
export type Palette = (typeof PALETTES)[number]["key"] | "custom";
export const PALETTE_KEY = "pysdstudio-palette";

/** The remembered palette (anything else: plum; "custom" only while there is a theme of one's own). */
export function parsePalette(saved: string | null, hasCustom = false): Palette {
  if (saved === "custom") return hasCustom ? "custom" : "plum";
  return PALETTES.find((p) => p.key === saved)?.key ?? "plum";
}

/** The CSS of a theme of one's own: its light colours only in the light theme, its dark ones in
 *  the dark (each over the built-in default of that theme). The engine has checked the names and
 *  that the values are colours; they are checked again here, so nothing else reaches the page. */
export function customCss(t: CustomTheme): string {
  const ok = (k: string, v: string) => /^[a-z0-9-]+$/.test(k) && /^[#a-zA-Z0-9(),.%\s/+-]+$/.test(v);
  const block = (cols: Record<string, string>) =>
    Object.entries(cols).filter(([k, v]) => ok(k, v)).map(([k, v]) => `  --${k}: ${v};`).join("\n");
  return `:root[data-palette="custom"]:not([data-theme="dark"]) {\n${block(t.light)}\n}\n` +
    `:root[data-palette="custom"][data-theme="dark"] {\n${block(t.dark)}\n}\n`;
}
const CUSTOM_STYLE = "pysdstudio-custom-theme";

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
  /** the theme of one's own, if the engine has one */
  custom: CustomTheme | null;
  setCustom: (t: CustomTheme | null) => void;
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
    custom: null,
    setCustom: (t) => {
      if (typeof document !== "undefined") {
        document.getElementById(CUSTOM_STYLE)?.remove();
        if (t) {
          const el = document.createElement("style");
          el.id = CUSTOM_STYLE;
          el.textContent = customCss(t);
          document.head.appendChild(el);
        }
      }
      // the remembered palette may be this theme (it wasn't there before it loaded)
      const p = parsePalette(stored(PALETTE_KEY), !!t);
      applyPalette(p);
      set({ custom: t, palette: p });
    },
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

/** Ask the engine for a theme of one's own and offer it (the palette menu's last entry).
 *  A file with problems still loads what it could; they go to the console. */
export async function loadCustomTheme(): Promise<void> {
  try {
    const r = await api.theme();
    if (r.error) console.warn(`PySDStudio theme: ${r.error}`);
    if (r.theme?.problems.length) console.warn(`PySDStudio theme "${r.theme.name}" leaves out:\n  ${r.theme.problems.join("\n  ")}`);
    useTheme.getState().setCustom(r.theme ?? null);
  } catch { /* an older engine: no themes */ }
}
