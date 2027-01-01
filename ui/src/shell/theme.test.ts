// The theme: choices, the attribute on <html>, following the computer while on auto.
import { afterEach, describe, expect, it, vi } from "vitest";
import { customCss, followSystemTheme, loadCustomTheme, nextChoice, PALETTE_KEY, PALETTES, parseChoice, parsePalette, resolveDark, THEME_KEY, useTheme } from "./theme";
import { readFileSync } from "node:fs";
vi.mock("../api/client", () => import("../test/api"));
import { api } from "../api/client";
import { join } from "node:path";

// (from the ui folder, where vitest runs: Vite turns `new URL(…, import.meta.url)` into an asset URL)
const css = (name: string) => readFileSync(join(process.cwd(), "src", name), "utf8");
const palettesCss = css("palettes.css"), indexCss = css("index.css");

const realMatchMedia = window.matchMedia;
afterEach(() => { window.matchMedia = realMatchMedia; useTheme.getState().setChoice("auto"); useTheme.getState().setPalette("plum"); localStorage.removeItem(THEME_KEY); localStorage.removeItem(PALETTE_KEY); });

/** A computer whose setting can change: `set(true)` turns it dark. */
function fakeOs(dark: boolean) {
  const listeners: (() => void)[] = [];
  const q = { matches: dark, addEventListener: (_: string, f: () => void) => listeners.push(f), removeEventListener: vi.fn() };
  window.matchMedia = (() => q) as unknown as typeof window.matchMedia;
  return { q, set: (d: boolean) => { q.matches = d; listeners.forEach((f) => f()); } };
}

describe("theme", () => {
  it("choices: remembered values, resolution, the switch's order", () => {
    expect(parseChoice(null)).toBe("auto");
    expect(parseChoice("dark")).toBe("dark");
    expect(parseChoice("blue")).toBe("auto");
    expect(resolveDark("auto", true)).toBe(true);
    expect(resolveDark("light", true)).toBe(false);
    expect(resolveDark("dark", false)).toBe(true);
    expect(["auto", "light", "dark"].map((c) => nextChoice(c as never))).toEqual(["light", "dark", "auto"]);
  });

  it("a choice sets the attribute and is remembered; auto follows the computer", () => {
    const os = fakeOs(false);
    useTheme.getState().setChoice("dark");
    expect(document.documentElement.dataset.theme).toBe("dark");
    expect(localStorage.getItem(THEME_KEY)).toBe("dark");
    expect(useTheme.getState().dark).toBe(true);
    const stop = followSystemTheme();
    os.set(false);                                            // a chosen theme ignores the computer
    expect(useTheme.getState().dark).toBe(true);
    useTheme.getState().setChoice("auto");
    expect(document.documentElement.dataset.theme).toBe("light");
    os.set(true);
    expect(document.documentElement.dataset.theme).toBe("dark");
    expect(useTheme.getState().dark).toBe(true);
    stop();
    expect(os.q.removeEventListener).toHaveBeenCalled();
  });

  it("without matchMedia: light, and nothing to follow", () => {
    window.matchMedia = undefined as unknown as typeof window.matchMedia;
    useTheme.getState().setChoice("auto");
    expect(useTheme.getState().dark).toBe(false);
    followSystemTheme()();
  });

  it("palettes: remembered, plum by default, set as data-palette", () => {
    expect(parsePalette(null)).toBe("plum");
    expect(parsePalette("ocean")).toBe("ocean");
    expect(parsePalette("neon")).toBe("plum");
    useTheme.getState().setPalette("forest");
    expect(document.documentElement.dataset.palette).toBe("forest");
    expect(localStorage.getItem(PALETTE_KEY)).toBe("forest");
    expect(useTheme.getState().palette).toBe("forest");
  });

  it("every palette, light and dark, sets the same colours, all of them ones the default has", () => {
    const vars = (block: string) => [...block.matchAll(/--([a-z0-9-]+):/g)].map((m) => m[1]);
    const blocks = new Map([...palettesCss.matchAll(/(:root\[data-palette="(\w+)"\](\[data-theme="dark"\])?) \{([^}]*)\}/g)]
      .map((m) => [`${m[2]}${m[3] ? " dark" : ""}`, vars(m[4])]));
    const others = PALETTES.filter((p) => p.key !== "plum").map((p) => p.key);
    expect([...blocks.keys()].sort()).toEqual(others.flatMap((k) => [k, `${k} dark`]).sort());
    const defaults = new Set(vars(indexCss.match(/:root \{([^}]*)\}/)![1]));
    const darkDefaults = new Set(vars(indexCss.match(/:root\[data-theme="dark"\] \{([^}]*)\}/)![1]));
    const light = blocks.get(others[0])!.sort(), dark = blocks.get(`${others[0]} dark`)!.sort();
    for (const k of others) {
      expect(blocks.get(k)!.sort()).toEqual(light);
      expect(blocks.get(`${k} dark`)!.sort()).toEqual(dark);
    }
    for (const v of light) expect(defaults.has(v), v).toBe(true);
    for (const v of dark) expect(darkDefaults.has(v), v).toBe(true);
    // the dark ones also set what the light ones leave to the dark default (fields, tanks, valves);
    // the light ones tint their panels off-white
    expect(dark.filter((v) => !light.includes(v)).sort()).toEqual(["input-bg", "tank-bg", "valve-bg"]);
    expect(light).toContain("panel");
  });

  it("a theme of one's own: its CSS, offered as a palette, remembered, gone when the file is", async () => {
    const t = { name: "Mine", light: { accent: "#123456", "canvas-bg": "rgb(1, 2, 3)" }, dark: { accent: "hsl(200, 50%, 60%)" }, problems: [] };
    const out = customCss(t);
    expect(out).toContain(':root[data-palette="custom"]:not([data-theme="dark"]) {\n  --accent: #123456;\n  --canvas-bg: rgb(1, 2, 3);\n}');
    expect(out).toContain(':root[data-palette="custom"][data-theme="dark"] {\n  --accent: hsl(200, 50%, 60%);\n}');
    // nothing but colours reaches the page
    expect(customCss({ ...t, light: { accent: "red; } body { display: none", "x;y": "#fff" } })).not.toMatch(/display|x;y/);
    expect(parsePalette("custom")).toBe("plum");
    expect(parsePalette("custom", true)).toBe("custom");
    // the engine's theme loads; a remembered choice of it comes back once it has
    localStorage.setItem(PALETTE_KEY, "custom");
    (api.theme as ReturnType<typeof vi.fn>).mockResolvedValueOnce({ theme: t });
    await loadCustomTheme();
    expect(useTheme.getState().custom?.name).toBe("Mine");
    expect(useTheme.getState().palette).toBe("custom");
    expect(document.documentElement.dataset.palette).toBe("custom");
    expect(document.getElementById("pysdstudio-custom-theme")?.textContent).toContain("--accent: #123456;");
    // without it (the file removed), back to plum, and its CSS gone
    (api.theme as ReturnType<typeof vi.fn>).mockResolvedValueOnce({ theme: null, error: "no theme file x" });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await loadCustomTheme();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("no theme file"));
    expect(useTheme.getState().palette).toBe("plum");
    expect(document.getElementById("pysdstudio-custom-theme")).toBeNull();
    warn.mockRestore();
  });
});
