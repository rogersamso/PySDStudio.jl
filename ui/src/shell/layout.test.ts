import { beforeEach, describe, expect, it } from "vitest";
import { FOCUS_KEY, SIDE_COLLAPSED_KEY, SIDE_MIN, clampSideWidth, initialSideCollapsed, useLayout } from "./layout";
import { actionFor, run } from "./shortcuts";

beforeEach(() => { localStorage.clear(); useLayout.setState({ focus: false, sideCollapsed: false }); });

describe("layout", () => {
  it("starts collapsed on a narrow touch screen, unless the user chose", () => {
    expect(initialSideCollapsed(null, true, 1180)).toBe(true);
    expect(initialSideCollapsed(null, true, 1400)).toBe(false);
    expect(initialSideCollapsed(null, false, 1000)).toBe(false);
    expect(initialSideCollapsed("0", true, 1180)).toBe(false);
    expect(initialSideCollapsed("1", false, 1600)).toBe(true);
  });
  it("keeps the side panel width inside the window", () => {
    expect(clampSideWidth(100, 1600)).toBe(SIDE_MIN);
    expect(clampSideWidth(500, 1600)).toBe(500);
    expect(clampSideWidth(1500, 1600)).toBe(1120);          // 70 %
    expect(clampSideWidth(700, 800)).toBe(480);             // leaves 320 px of map
    expect(clampSideWidth(700, 500)).toBe(SIDE_MIN);
  });
  it("focus mode toggles and is remembered; the panels' own state is untouched", () => {
    useLayout.setState({ sideCollapsed: false });
    useLayout.getState().toggleFocus();
    expect(useLayout.getState().focus).toBe(true);
    expect(localStorage.getItem(FOCUS_KEY)).toBe("1");
    expect(useLayout.getState().sideCollapsed).toBe(false);  // back as it was when focus ends
    useLayout.getState().toggleFocus();
    expect(useLayout.getState().focus).toBe(false);
    expect(localStorage.getItem(FOCUS_KEY)).toBe("0");
  });
  it("opening the side panel leaves focus mode; collapsing is remembered", () => {
    useLayout.getState().toggleFocus();
    useLayout.getState().setSideCollapsed(false);
    expect(useLayout.getState().focus).toBe(false);
    useLayout.getState().setSideCollapsed(true);
    expect(localStorage.getItem(SIDE_COLLAPSED_KEY)).toBe("1");
    expect(useLayout.getState().focus).toBe(false);
  });
  it("Ctrl+Shift+F toggles focus; F alone is still the flow tool", () => {
    const body = document.body;
    expect(actionFor({ key: "F", ctrlKey: true, shiftKey: true, target: body })).toBe("focus");
    expect(actionFor({ key: "f", target: body })).toEqual({ tool: "flow" });
    expect(actionFor({ key: "F", ctrlKey: true, shiftKey: true, target: document.createElement("input") })).toBeNull();
    run("focus");
    expect(useLayout.getState().focus).toBe(true);
  });
});
