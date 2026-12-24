// The app shell: connects to the engine (and closes the stream on unmount), the side panel
// edge button, focus and full screen classes, the error banner. The parts have their own tests.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
const h = vi.hoisted(() => ({ close: vi.fn(), connect: vi.fn() }));
vi.mock("./canvas/MapCanvas", () => ({ MapCanvas: () => <div data-testid="map" /> }));
vi.mock("./lenses/LensPanel", () => ({ LensPanel: () => null }));
vi.mock("./panels/SidePanel", () => ({ SidePanel: () => <div data-testid="side" /> }));
vi.mock("./results/ResultsPanel", () => ({ ResultsPanel: () => <div data-testid="results" /> }));
vi.mock("./shell/Toolbar", () => ({ Toolbar: () => <div data-testid="toolbar" /> }));
vi.mock("./shell/StatusBar", () => ({ StatusBar: () => <div data-testid="status" /> }));
vi.mock("./store/project", async (orig) => ({ ...(await orig<typeof import("./store/project")>()), connect: h.connect }));
import App from "./App";
import { useProject } from "./store/project";
import { useLayout } from "./shell/layout";

beforeEach(() => {
  h.close.mockReset();
  h.connect.mockReset().mockResolvedValue(h.close);
  useLayout.setState({ focus: false, sideCollapsed: false, fullscreen: false });
  useProject.setState({ error: null });
});

describe("App", () => {
  it("connects once and closes the event stream when it goes away", async () => {
    const { unmount } = render(<App />);
    await vi.waitFor(() => expect(h.connect).toHaveBeenCalledTimes(1));
    await Promise.resolve();
    unmount();
    expect(h.close).toHaveBeenCalled();
  });

  it("a stream that opens after unmount is closed at once", async () => {
    let resolve!: (f: () => void) => void;
    h.connect.mockReturnValueOnce(new Promise((r) => (resolve = r)));
    const { unmount } = render(<App />);
    unmount();
    resolve(h.close);
    await vi.waitFor(() => expect(h.close).toHaveBeenCalled());
  });

  it("the side edge button hides and shows the panel (and leaves focus mode)", () => {
    const { container } = render(<App />);
    fireEvent.click(screen.getByLabelText("Hide the side panel"));
    expect(useLayout.getState().sideCollapsed).toBe(true);
    expect(container.firstElementChild!.className).toContain("side-hidden");
    act(() => useLayout.setState({ focus: true, sideCollapsed: false }));
    expect(container.firstElementChild!.className).toContain("focus");
    expect(screen.getByTitle(/leaves focus mode/)).toBeTruthy();
    fireEvent.click(screen.getByLabelText("Show the side panel"));
    expect(useLayout.getState().focus).toBe(false);
    act(() => useLayout.setState({ fullscreen: true }));
    expect(container.firstElementChild!.className).toContain("fullscreen");
  });

  it("shows errors in a banner a click dismisses", () => {
    render(<App />);
    act(() => useProject.getState().setError("Something broke"));
    fireEvent.click(screen.getByRole("alert"));
    expect(useProject.getState().error).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
