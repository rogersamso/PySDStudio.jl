// Full screen and the side panel width kept inside the window (installLayout).
import { afterEach, describe, expect, it, vi } from "vitest";
import { fullscreenSupported, installLayout, toggleFullscreen, useLayout, SIDE_W_KEY } from "./layout";

afterEach(() => {
  localStorage.clear();
  document.documentElement.style.removeProperty("--side-w");
});

describe("full screen", () => {
  it("is supported when the document says so (also webkit)", () => {
    Object.defineProperty(document, "fullscreenEnabled", { value: false, configurable: true });
    expect(fullscreenSupported()).toBe(false);
    Object.defineProperty(document, "webkitFullscreenEnabled", { value: true, configurable: true });
    expect(fullscreenSupported()).toBe(true);
    Object.defineProperty(document, "webkitFullscreenEnabled", { value: false, configurable: true });
  });

  it("enters, leaves, and follows the browser's fullscreenchange", async () => {
    const off = installLayout();
    const req = vi.fn(async () => {});
    const exit = vi.fn(async () => {});
    document.documentElement.requestFullscreen = req;
    document.exitFullscreen = exit;
    await toggleFullscreen();
    expect(req).toHaveBeenCalled();
    Object.defineProperty(document, "fullscreenElement", { value: document.documentElement, configurable: true });
    document.dispatchEvent(new Event("fullscreenchange"));
    expect(useLayout.getState().fullscreen).toBe(true);
    await toggleFullscreen();
    expect(exit).toHaveBeenCalled();
    Object.defineProperty(document, "fullscreenElement", { value: null, configurable: true });
    document.dispatchEvent(new Event("webkitfullscreenchange"));
    expect(useLayout.getState().fullscreen).toBe(false);
    off();
  });

  it("a refused request is ignored", async () => {
    document.documentElement.requestFullscreen = vi.fn(async () => { throw new Error("no gesture"); });
    await expect(toggleFullscreen()).resolves.toBeUndefined();
  });
});

describe("side panel width", () => {
  it("is clamped to the window at start and on resize", () => {
    localStorage.setItem(SIDE_W_KEY, "5000");
    Object.defineProperty(window, "innerWidth", { value: 1000, configurable: true });
    const off = installLayout();
    expect(document.documentElement.style.getPropertyValue("--side-w")).toBe("680px");
    Object.defineProperty(window, "innerWidth", { value: 600, configurable: true });
    window.dispatchEvent(new Event("resize"));
    expect(document.documentElement.style.getPropertyValue("--side-w")).toBe("280px");
    off();
  });
  it("does nothing without a stored width", () => {
    const off = installLayout();
    expect(document.documentElement.style.getPropertyValue("--side-w")).toBe("");
    off();
  });
});
