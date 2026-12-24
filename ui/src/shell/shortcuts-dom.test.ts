// The global key handler: actions run, extra shortcuts first, prevented keys are left alone.
import { afterEach, describe, expect, it, vi } from "vitest";
vi.mock("./actions", () => ({ save: vi.fn(), undo: vi.fn(), redo: vi.fn(), deleteSelection: vi.fn() }));
import { addShortcut, installShortcuts, run } from "./shortcuts";
import { deleteSelection, redo, save, undo } from "./actions";
import { useLayout } from "./layout";
import { useTool } from "../canvas/tools";

afterEach(() => vi.resetAllMocks());

const key = (init: KeyboardEventInit) => {
  const e = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });
  document.body.dispatchEvent(e);
  return e;
};

describe("installShortcuts", () => {
  it("runs the action of a key and prevents the browser's default", () => {
    const off = installShortcuts();
    expect(key({ key: "s", ctrlKey: true }).defaultPrevented).toBe(true);
    expect(save).toHaveBeenCalled();
    key({ key: "z", ctrlKey: true });
    key({ key: "y", ctrlKey: true });
    key({ key: "Delete" });
    expect(undo).toHaveBeenCalled();
    expect(redo).toHaveBeenCalled();
    expect(deleteSelection).toHaveBeenCalled();
    const search = vi.fn();
    window.addEventListener("pysdstudio:search", search);
    key({ key: "/" });
    expect(search).toHaveBeenCalled();
    useLayout.setState({ focus: false });
    key({ key: "F", ctrlKey: true, shiftKey: true });
    expect(useLayout.getState().focus).toBe(true);
    key({ key: "l" });
    expect(useTool.getState().tool).toBe("link");
    expect(key({ key: "q" }).defaultPrevented).toBe(false);
    off();
    key({ key: "s", ctrlKey: true });
    expect(save).toHaveBeenCalledTimes(1);
  });

  it("an extra shortcut wins; a key already handled is ignored", () => {
    const off = installShortcuts();
    const ran = vi.fn();
    const remove = addShortcut({ match: (e) => e.key === "s" && !e.ctrlKey, run: ran });
    key({ key: "s" });
    expect(ran).toHaveBeenCalled();
    remove();
    const e = new KeyboardEvent("keydown", { key: "z", ctrlKey: true, cancelable: true });
    e.preventDefault();
    window.dispatchEvent(e);
    expect(undo).not.toHaveBeenCalled();
    off();
  });

  it("run() maps every action", () => {
    run("redo");
    run({ tool: "region" });
    expect(redo).toHaveBeenCalled();
    expect(useTool.getState().tool).toBe("region");
  });
});
