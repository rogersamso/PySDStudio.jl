// The theme: choices, the attribute on <html>, following the computer while on auto.
import { afterEach, describe, expect, it, vi } from "vitest";
import { followSystemTheme, nextChoice, parseChoice, resolveDark, THEME_KEY, useTheme } from "./theme";

const realMatchMedia = window.matchMedia;
afterEach(() => { window.matchMedia = realMatchMedia; useTheme.getState().setChoice("auto"); localStorage.removeItem(THEME_KEY); });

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
});
