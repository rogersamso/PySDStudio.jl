// The status bar: engine connection, version, save state, autosave toggle, counts, diagnostics.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
vi.mock("../api/client", () => import("../test/api"));
import { api } from "../api/client";
import { useProject } from "../store/project";
import { useTool } from "../canvas/tools";
import { seed } from "../test/fixtures";
import { StatusBar } from "./StatusBar";
import { useUi } from "./ui";
import { useTheme } from "./theme";

beforeEach(() => {
  vi.resetAllMocks();
  localStorage.clear();
  useUi.setState({ connected: null, autosave: false, check: null, sideTab: "inspector" });
  useTool.setState({ tool: "select" });
});

describe("StatusBar", () => {
  it("shows the connection once the engine answers", async () => {
    seed("teacup");
    render(<StatusBar />);
    expect(screen.getByText("connecting…")).toBeTruthy();
    await screen.findByText("engine");
    expect(api.health).toHaveBeenCalled();
  });

  it("shows an offline engine", async () => {
    vi.mocked(api.health).mockRejectedValueOnce(new Error("down"));
    useProject.setState({ project: null });
    render(<StatusBar />);
    await screen.findByText("engine offline");
    expect(screen.queryByTestId("save-state")).toBeNull();
  });

  it("save state: not saved, unsaved changes, saved (with how long ago)", () => {
    seed("teacup");
    const { rerender } = render(<StatusBar />);
    expect(screen.getByTestId("save-state").textContent).toBe("not saved");
    act(() => useProject.setState((s) => ({ project: { ...s.project!, dirty: true } })));
    rerender(<StatusBar />);
    expect(screen.getByTestId("save-state").textContent).toBe("unsaved changes");
    act(() => useProject.setState((s) => ({ project: { ...s.project!, dirty: false, path: "/home/u/teacup" } })));
    expect(screen.getByTestId("save-state").textContent).toBe("saved");
    expect(screen.getByTitle("/home/u/teacup")).toBeTruthy();
    act(() => useProject.setState({ savedAt: Date.now() }));
    expect(screen.getByTestId("save-state").textContent).toBe("saved just now");
  });

  it("refreshes \"saved … ago\" while it is shown", () => {
    vi.useFakeTimers();
    try {
      seed("teacup");
      useProject.setState((s) => ({ project: { ...s.project!, path: "/p" }, savedAt: Date.now() }));
      render(<StatusBar />);
      act(() => { vi.advanceTimersByTime(20_000); });
      expect(screen.getByTestId("save-state").textContent).toBe("saved 20 s ago");
    } finally { vi.useRealTimers(); }
  });

  it("the autosave button switches autosave and explains a model with no folder", () => {
    seed("teacup");
    render(<StatusBar />);
    const b = screen.getByRole("button", { name: /autosave off/ });
    fireEvent.click(b);
    expect(useUi.getState().autosave).toBe(true);
    expect(localStorage.getItem("pysdstudio-autosave")).toBe("on");
    expect(b.textContent).toBe("autosave on (save once first)");
    expect(b.title).toMatch(/no folder yet/);
    act(() => useProject.setState((s) => ({ project: { ...s.project!, path: "/p" } })));
    expect(b.textContent).toBe("autosave on");
    expect(b.title).toMatch(/Click to turn off/);
    fireEvent.click(b);
    expect(useUi.getState().autosave).toBe(false);
  });

  it("the theme button goes auto → light → dark → auto", () => {
    seed("teacup");
    useTheme.getState().setChoice("auto");
    render(<StatusBar />);
    const b = screen.getByRole("button", { name: "theme: auto" });
    expect(b.title).toMatch(/as the computer/);
    fireEvent.click(b);
    expect(b.textContent).toBe("theme: light");
    expect(document.documentElement.dataset.theme).toBe("light");
    fireEvent.click(b);
    expect(b.textContent).toBe("theme: dark");
    expect(document.documentElement.dataset.theme).toBe("dark");
    expect(b.title).toMatch(/Click for the computer's/);
    fireEvent.click(b);
    expect(useTheme.getState().choice).toBe("auto");
  });

  it("the colours menu switches the palette", () => {
    seed("teacup");
    useTheme.getState().setPalette("plum");
    render(<StatusBar />);
    const m = screen.getByLabelText("colours") as HTMLSelectElement;
    expect(m.value).toBe("plum");
    expect([...m.options].map((o) => o.textContent)).toEqual(["Plum & peach", "Ocean", "Forest", "Slate"]);
    fireEvent.change(m, { target: { value: "slate" } });
    expect(document.documentElement.dataset.palette).toBe("slate");
    expect(m.value).toBe("slate");
    // a theme of one's own comes last, under its name
    act(() => useTheme.getState().setCustom({ name: "Mine", light: {}, dark: {}, problems: [] }));
    expect([...m.options].at(-1)!.textContent).toBe("Mine");
    fireEvent.change(m, { target: { value: "custom" } });
    expect(document.documentElement.dataset.palette).toBe("custom");
    act(() => { useTheme.getState().setCustom(null); useTheme.getState().setPalette("plum"); });
  });

  it("counts variables, the selection, the tool and diagnostics; opens the diagnostics tab", () => {
    seed("features", ["population", "births"]);
    useTool.setState({ tool: "flow" });
    render(<StatusBar />);
    expect(screen.getByText("2 selected")).toBeTruthy();
    expect(screen.getByText("tool: flow (Esc to select)")).toBeTruthy();
    expect(screen.getByText(`${useProject.getState().vars.size} variables`)).toBeTruthy();
    const diag = screen.getByTitle("Show diagnostics");
    expect(diag.className).toMatch(/has-err/);
    fireEvent.click(diag);
    expect(useUi.getState().sideTab).toBe("diagnostics");
  });

  it("marks warnings only", () => {
    seed("teacup");
    useUi.setState({ check: { at: 1, ok: true, global: [{ severity: "warning", message: "w", source: "units" }], byVar: {} } });
    render(<StatusBar />);
    expect(screen.getByTitle("Show diagnostics").className).toMatch(/has-warn/);
  });
});
