// The toolbar: project buttons open the dialogs, tools switch, focus mode, code view, title.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
vi.mock("../api/client", () => import("../test/api"));
import { api } from "../api/client";
import { useProject } from "../store/project";
import { useTool } from "../canvas/tools";
import { seed } from "../test/fixtures";
import { Toolbar } from "./Toolbar";
import { useUi } from "./ui";
import { useLayout } from "./layout";
import { useCanvas } from "../canvas/state";
import { parseFragment, recalled, remember } from "../canvas/clipboard";
import type { Op } from "../doc/types";

beforeEach(() => {
  vi.resetAllMocks();
  useUi.setState({ dialog: null, codeOpen: false });
  useTool.setState({ tool: "select" });
  useLayout.setState({ focus: false, fullscreen: false });
});

describe("Toolbar", () => {
  it("without a project: save/undo are disabled and the title is plain", () => {
    useProject.setState({ project: null });
    render(<Toolbar />);
    expect(screen.getByTitle(/^Save \(/)).toHaveProperty("disabled", true);
    expect(screen.getByTitle(/^Undo/)).toHaveProperty("disabled", true);
    expect(document.title).toBe("PySDStudio");
  });

  it("shows the model name, unsaved dot and the page title", () => {
    seed("teacup");
    useProject.setState((s) => ({ project: { ...s.project!, dirty: true } }));
    render(<Toolbar />);
    expect(screen.getByTitle("Not saved yet").textContent).toContain("teacup");
    expect(screen.getByTitle("Unsaved changes")).toBeTruthy();
    expect(document.title).toBe("● teacup — PySDStudio");
  });

  it("New / Open / Import open their dialog after the unsaved-changes question", () => {
    seed("teacup");
    useProject.setState((s) => ({ project: { ...s.project!, dirty: true } }));
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    render(<Toolbar />);
    fireEvent.click(screen.getByTitle("New model"));
    expect(useUi.getState().dialog).toBe(null);
    confirm.mockReturnValue(true);
    fireEvent.click(screen.getByTitle("New model"));
    expect(screen.getByRole("dialog", { name: "New model" })).toBeTruthy();
    act(() => useUi.setState({ dialog: null }));
    fireEvent.click(screen.getByTitle(/^Open…/));
    expect(useUi.getState().dialog).toBe("open");
    fireEvent.click(screen.getByTitle(/^Import/));
    expect(useUi.getState().dialog).toBe("import");
    fireEvent.click(screen.getByTitle("Save as…"));
    expect(useUi.getState().dialog).toBe("saveAs");
    confirm.mockRestore();
  });

  it("Save, Undo and Redo call the engine", async () => {
    seed("teacup");
    useProject.setState((s) => ({ project: { ...s.project!, path: "/home/u/teacup", dirty: true } }));
    render(<Toolbar />);
    fireEvent.click(screen.getByTitle(/^Undo/));
    fireEvent.click(screen.getByTitle(/^Redo/));
    fireEvent.click(screen.getByTitle(/^Save \(/));
    await vi.waitFor(() => expect(api.save).toHaveBeenCalled());
    expect(api.undo).toHaveBeenCalled();
    expect(api.redo).toHaveBeenCalled();
  });

  it("tool buttons pick the canvas tool (and show which is active)", () => {
    seed("teacup");
    render(<Toolbar />);
    fireEvent.click(screen.getByTitle("Stock (S)"));
    expect(useTool.getState().tool).toBe("stock");
    expect(screen.getByTitle("Stock (S)").getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(screen.getByTitle("Region (component) (R)"));
    expect(useTool.getState().tool).toBe("region");
    fireEvent.click(screen.getByTitle("Initial (computed once, at the start) (I)"));
    expect(useTool.getState().tool).toBe("initial");
    fireEvent.click(screen.getByTitle("Data (a series in time) (D)"));
    expect(useTool.getState().tool).toBe("data");
    expect(screen.getByTitle("Data (a series in time) (D)").getAttribute("aria-pressed")).toBe("true");
  });

  it("shows a failed run's message only in focus mode (the results panel shows it otherwise)", () => {
    seed("teacup");
    useProject.setState({ runs: [{ id: "r1", name: "Run 1", status: "error", error: "boom", params: {}, started: "" } as never] });
    render(<Toolbar />);
    expect(screen.queryByTestId("run-error")).toBeNull();
    act(() => useLayout.setState({ focus: true }));
    expect(screen.getByTestId("run-error").textContent).toContain("boom");
  });

  it("toggles focus mode and the code view", async () => {
    seed("teacup");
    render(<Toolbar />);
    fireEvent.click(screen.getByTitle(/^Focus map/));
    expect(useLayout.getState().focus).toBe(true);
    fireEvent.click(screen.getByTitle("Show the generated DSL code"));
    expect(screen.getByRole("region", { name: "Generated code" })).toBeTruthy();
    fireEvent.click(screen.getByTitle("Close"));
    expect(useUi.getState().codeOpen).toBe(false);
  });

  it("offers full screen when the browser supports it", async () => {
    seed("teacup");
    Object.defineProperty(document, "fullscreenEnabled", { value: true, configurable: true });
    const req = vi.fn(async () => {});
    document.documentElement.requestFullscreen = req;
    render(<Toolbar />);
    fireEvent.click(screen.getByTitle("Full screen"));
    await vi.waitFor(() => expect(req).toHaveBeenCalled());
    act(() => useLayout.setState({ fullscreen: true }));
    expect(screen.getByTitle("Leave full screen (Esc)")).toBeTruthy();
    Object.defineProperty(document, "fullscreenEnabled", { value: false, configurable: true });
  });

  it("installs the keyboard shortcuts (S picks the stock tool)", () => {
    seed("teacup");
    render(<Toolbar />);
    fireEvent.keyDown(window, { key: "s" });
    expect(useTool.getState().tool).toBe("stock");
    fireEvent.keyDown(window, { key: "Escape" });
    expect(useTool.getState().tool).toBe("select");
  });

  it("Cut, Copy, Paste and Duplicate: on the selection, disabled without one (Paste needs a project)", async () => {
    seed("teacup");
    Object.defineProperty(navigator, "clipboard", { value: undefined, configurable: true });
    const calls: Op[][] = [];
    useProject.setState({ send: vi.fn(async (ops: Op[]) => { calls.push(ops); return { version: 1, applied: ops, patch: {},
      results: ops.map((o) => (o.op === "paste" ? { ids: ["x"], components: [], renamed: {}, notes: [] } : null)) }; }) });
    render(<Toolbar />);
    for (const t of [/^Cut/, /^Copy/, /^Duplicate/]) expect(screen.getByTitle(t)).toHaveProperty("disabled", true);
    expect(screen.getByTitle(/^Paste/)).toHaveProperty("disabled", false);
    act(() => useProject.getState().select(["room_temperature"]));
    fireEvent.click(screen.getByTitle(/^Copy/));
    await vi.waitFor(() => expect(parseFragment(recalled())!.variables[0].id).toBe("room_temperature"));
    fireEvent.click(screen.getByTitle(/^Duplicate/));
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    act(() => useProject.getState().select(["characteristic_time"]));
    fireEvent.click(screen.getByTitle(/^Cut/));
    await vi.waitFor(() => expect(calls).toHaveLength(2));
    expect(calls[1][0]).toEqual({ op: "deleteVariable", id: "characteristic_time" });
    remember(JSON.stringify(parseFragment(recalled())));
    fireEvent.click(screen.getByTitle(/^Paste/));
    await vi.waitFor(() => expect(calls).toHaveLength(3));
    expect(calls[2][0].op).toBe("paste");
    expect(useCanvas.getState().notice?.text).toMatch(/Pasted 1 variable/);
  });
});
