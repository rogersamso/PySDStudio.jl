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
});
