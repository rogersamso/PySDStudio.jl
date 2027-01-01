// The results components with the store seeded from a fixture and the engine mocked:
// run button, runs list, variable picker, sliders, table, plot (uPlot mocked) and the panel.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, within } from "@testing-library/react";

const uplot = vi.hoisted(() => ({ instances: [] as { opts: Record<string, unknown>; data: unknown[]; destroyed: boolean; size?: unknown }[] }));
vi.mock("uplot", () => ({
  default: class {
    root: HTMLElement;
    opts: Record<string, unknown>;
    data: unknown[];
    destroyed = false;
    size?: unknown;
    constructor(opts: Record<string, unknown>, data: unknown[], el: HTMLElement) {
      this.opts = opts;
      this.data = data;
      this.root = document.createElement("div");
      el.appendChild(this.root);
      uplot.instances.push(this);
    }
    setSize(s: unknown) { this.size = s; }
    destroy() { this.destroyed = true; }
  },
}));
vi.mock("uplot/dist/uPlot.min.css", () => ({}));
vi.mock("../../api/client", () => import("../../test/api"));

import { api } from "../../api/client";
import type { RunRecord, Series } from "../../doc/types";
import { useProject } from "../../store/project";
import { seed } from "../../test/fixtures";
import { RunButton } from "../RunButton";
import { RunsList } from "../RunsList";
import { Sliders } from "../Sliders";
import { VariablePicker } from "../VariablePicker";
import { TableView } from "../TableView";
import { Plot } from "../Plot";
import { emptyMessage, ResultsPanel } from "../ResultsPanel";
import { clearSeriesCache } from "../series";
import { initialResults, useResults } from "../state";
import type { PlotData } from "../plotData";

const run = (id: string, status: RunRecord["status"] = "done", extra: Partial<RunRecord> = {}): RunRecord =>
  ({ id, name: `Run ${id}`, status, createdAt: `2026-12-24T10:00:0${id}`, params: {}, ...extra });

/** Made-up results: every asked id gets a line, arrays two elements. */
function fakeSeries(_run: string, ids: string[]): Promise<Series> {
  const vars = useProject.getState().vars;
  const series: Series["series"] = {};
  for (const id of ids) {
    const v = vars.get(id);
    if (!v) continue;
    series[id] = v.dims.length ? { north: [1, 2, 3], south: [3, 2, 1] } : { "": [id.length, id.length + 1, id.length + 2] };
  }
  return Promise.resolve({ time: [0, 1, 2], series });
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(api.series).mockImplementation(fakeSeries);
  clearSeriesCache();
  uplot.instances.length = 0;
  useResults.setState({ ...initialResults });
});

describe("RunButton", () => {
  it("starts a run on click and on Ctrl+Enter (one owner for several buttons)", async () => {
    seed("teacup");
    render(<><RunButton /><RunButton compact /></>);
    fireEvent.click(screen.getAllByTestId("run-button")[0]);
    await vi.waitFor(() => expect(api.run).toHaveBeenCalledTimes(1));
    fireEvent.keyDown(window, { key: "Enter", ctrlKey: true });
    await vi.waitFor(() => expect(api.run).toHaveBeenCalledTimes(2));
    // not from a modal dialog (a file dialog's Ctrl+Enter is its own)
    const modal = document.createElement("div");
    modal.setAttribute("aria-modal", "true");
    modal.innerHTML = "<input>";
    document.body.appendChild(modal);
    fireEvent.keyDown(modal.querySelector("input")!, { key: "Enter", ctrlKey: true });
    await new Promise((r) => setTimeout(r, 20));
    expect(api.run).toHaveBeenCalledTimes(2);
    modal.remove();
  });

  it("is disabled without a project, busy while a run is going, shows a failed run", () => {
    useProject.setState({ project: null, runs: [run("1", "running")] });
    const { rerender } = render(<RunButton />);
    const b = screen.getByTestId("run-button");
    expect(b).toHaveProperty("disabled", true);
    expect(b.textContent).toContain("Running…");
    act(() => useProject.setState({ runs: [run("1", "error", { error: "x undefined" })] }));
    rerender(<RunButton />);
    expect(screen.getByTestId("run-error").textContent).toContain("Run 1 failed");
    expect(screen.getByTestId("run-error").textContent).toContain("x undefined");
    rerender(<RunButton showError={false} />);                 // the toolbar's, while the results panel shows it
    expect(screen.queryByTestId("run-error")).toBeNull();
    rerender(<RunButton />);
    fireEvent.click(screen.getByLabelText("close"));
    expect(screen.queryByTestId("run-error")).toBeNull();
  });
});

describe("RunsList", () => {
  it("says when there are no runs", () => {
    useProject.setState({ runs: [] });
    render(<RunsList active={null} />);
    expect(screen.getByText(/No runs yet/)).toBeTruthy();
  });

  it("lists runs newest first: activate, compare, rename, keep, export, delete", async () => {
    seed("teacup");
    useProject.setState({ runs: [run("1"), run("2", "done", { seconds: 1.234, params: { a: 2 } }), run("3", "error", { error: "bad" })] });
    useResults.setState({ sliderRun: "2" });
    render(<RunsList active="1" />);
    const items = screen.getAllByRole("listitem");
    expect(items.map((li) => (within(li).getByLabelText("run name") as HTMLInputElement).value)).toEqual(["Run 3", "Run 2", "Run 1"]);
    expect(items[1].title).toBe("a = 2");
    expect(items[0].title).toBe("bad");
    expect(within(items[1]).getByText("1.2s")).toBeTruthy();
    expect(within(items[0]).getByText("error")).toBeTruthy();
    fireEvent.click(items[1]);
    expect(useProject.getState().activeRun).toBe("2");
    fireEvent.click(items[0]);                                   // a failed run can't be shown
    expect(useProject.getState().activeRun).toBe("2");
    fireEvent.click(within(items[1]).getByLabelText("compare"));
    expect(useResults.getState().compare).toEqual(["2"]);
    expect(within(items[2]).getByLabelText("compare")).toHaveProperty("disabled", true);
    fireEvent.change(within(items[1]).getByLabelText("run name"), { target: { value: "high a" } });
    expect(useResults.getState().localNames["2"]).toBe("high a");
    expect(useResults.getState().kept).toContain("2");          // renaming keeps a slider run
    // export: CSV long by default; the menu has the wide CSV and Excel
    expect(within(items[1]).getByText("CSV").getAttribute("href")).toBe("/api/runs/2/export?format=csv&layout=long&token=t");
    // clicks on the controls of a row don't activate it
    useProject.setState({ activeRun: null });
    fireEvent.click(within(items[1]).getByLabelText("run name"));
    fireEvent.click(within(items[2]).getByText("CSV"));
    fireEvent.click(within(items[2]).getByLabelText("more export formats"));
    const menu = within(items[2]).getByRole("menu", { name: "Export" });
    expect(within(menu).getAllByRole("menuitem").map((a) => a.textContent)).toEqual(["CSV", "CSV, wide", "Excel"]);
    expect(within(menu).getByText("Excel").getAttribute("href")).toContain("format=xlsx");
    fireEvent.click(within(menu).getByText("Excel"));
    expect(within(items[2]).queryByRole("menu")).toBeNull();
    expect(useProject.getState().activeRun).toBeNull();
    fireEvent.click(within(items[0]).getByLabelText("delete run"));
    await vi.waitFor(() => expect(api.deleteRun).toHaveBeenCalledWith("3"));
  });

  it("the keep chip keeps the slider run", () => {
    seed("teacup");
    useProject.setState({ runs: [run("1")] });
    useResults.setState({ sliderRun: "1" });
    render(<RunsList active={null} />);
    fireEvent.click(screen.getByText("keep"));
    expect(useResults.getState().kept).toEqual(["1"]);
    expect(useResults.getState().sliderRun).toBeNull();
  });
});

describe("VariablePicker", () => {
  it("searches, toggles picks, follows the canvas, picks array elements", () => {
    seed("teacup");
    const labelsOf = (id: string) => (id === "cup_volume" ? ["small", "large"] : []);
    const { rerender } = render(<VariablePicker shown={["teacup_temperature", "cup_volume"]} labelsOf={labelsOf} />);
    expect(screen.getByTestId("var-picker").textContent).toContain("heat_loss_to_room");
    fireEvent.change(screen.getByLabelText("search variables"), { target: { value: "room" } });
    const rows = within(screen.getByTestId("var-picker")).getAllByRole("listitem").map((li) => li.textContent);
    expect(rows.every((r) => /room/.test(r!) || /teacup_temperature|cup_volume/.test(r!))).toBe(true);
    fireEvent.change(screen.getByLabelText("search variables"), { target: { value: "" } });
    const box = within(screen.getByText("room_temperature").closest("li")!).getByRole("checkbox");
    fireEvent.click(box);
    expect(useResults.getState().picked).toEqual(["teacup_temperature", "cup_volume", "room_temperature"]);
    expect(useResults.getState().followSelection).toBe(false);
    fireEvent.click(screen.getByLabelText(/follow canvas/));
    expect(useResults.getState().followSelection).toBe(true);
    // element chips of the shown array: turning one off keeps the other; all on again = no filter
    fireEvent.click(screen.getByText("small"));
    expect(useResults.getState().elements["cup_volume|0"]).toEqual(["large"]);
    rerender(<VariablePicker shown={["teacup_temperature", "cup_volume"]} labelsOf={labelsOf} />);
    fireEvent.click(screen.getByText("small"));
    expect(useResults.getState().elements["cup_volume|0"]).toBeUndefined();
    // every element of a dimension at once: none, then one chip back, then all
    const dim = screen.getByText("small").closest(".res-dim") as HTMLElement;
    expect((within(dim).getByLabelText(/^all of /) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(within(dim).getByLabelText(/^none of /));
    expect(useResults.getState().elements["cup_volume|0"]).toEqual([]);
    rerender(<VariablePicker shown={["teacup_temperature", "cup_volume"]} labelsOf={labelsOf} />);
    expect((within(dim).getByLabelText(/^none of /) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByText("large"));
    expect(useResults.getState().elements["cup_volume|0"]).toEqual(["large"]);
    rerender(<VariablePicker shown={["teacup_temperature", "cup_volume"]} labelsOf={labelsOf} />);
    fireEvent.click(within(dim).getByLabelText(/^all of /));
    expect(useResults.getState().elements["cup_volume|0"]).toBeUndefined();
  });

  it("caps a long list and says how many more there are", () => {
    seed("modules-2000");
    render(<VariablePicker shown={[]} labelsOf={() => []} />);
    expect(screen.getByText(/more: type to search/)).toBeTruthy();
  });
});

describe("Sliders", () => {
  it("explains how to get sliders when there are none", () => {
    seed("arrays");
    render(<Sliders />);
    expect(screen.getByText(/No sliders/)).toBeTruthy();
  });

  it("one per parameter with limits; moving one starts a live run (debounced); reset", async () => {
    vi.useFakeTimers();
    try {
      seed("features");
      render(<Sliders />);
      const s = screen.getByLabelText("birth_rate") as HTMLInputElement;
      expect(s.min).toBe("0");
      expect(s.max).toBe("0.1");
      fireEvent.change(s, { target: { value: "0.0503" } });
      expect(useResults.getState().sliderValues.birth_rate).toBe(0.05);
      expect(api.run).not.toHaveBeenCalled();
      await act(async () => { vi.advanceTimersByTime(400); });
      expect(api.run).toHaveBeenCalledWith({ name: "Sliders", params: { birth_rate: 0.05 } });
      fireEvent.click(screen.getByText("Reset"));
      expect(useResults.getState().sliderValues).toEqual({});
      await act(async () => { vi.advanceTimersByTime(400); });
      expect(api.run).toHaveBeenLastCalledWith({ name: "Model values", params: {} });
    } finally { vi.useRealTimers(); }
  });

  it("not live: a button runs with the values", async () => {
    seed("features");
    useResults.setState({ live: true });
    render(<Sliders />);
    fireEvent.click(screen.getByLabelText("live"));
    expect(useResults.getState().live).toBe(false);
    fireEvent.click(screen.getByText("Run with these values"));
    await vi.waitFor(() => expect(api.run).toHaveBeenCalled());
  });

  it("a parameter whose value isn't a number takes it from the base run", async () => {
    seed("teacup");
    useProject.setState((s) => {
      const variables = s.project!.doc.variables.map((v) => v.id === "characteristic_time" ? { ...v, value: "2 * 5", limits: [0, 20] as [number, number] } : v);
      return { project: { ...s.project!, doc: { ...s.project!.doc, variables } }, vars: new Map(variables.map((v) => [v.id, v])), runs: [run("1")] };
    });
    vi.mocked(api.series).mockResolvedValue({ time: [0], series: { characteristic_time: { "": [10] } } });
    render(<Sliders />);
    const s = await screen.findByLabelText("characteristic_time") as HTMLInputElement;
    expect(s.value).toBe("10");
  });
});

describe("TableView", () => {
  const data: PlotData = {
    time: Array.from({ length: 600 }, (_, i) => i), timeUnit: "minute",
    series: [{ key: "k", label: "x", varId: "x", element: "", runId: "r", unit: "°F", color: 0, dash: 0, values: Array.from({ length: 600 }, (_, i) => i * 2) }],
  };
  it("shows rows (strided for long runs) with units", () => {
    render(<TableView data={data} />);
    expect(screen.getByText("time (minute)")).toBeTruthy();
    expect(screen.getByText(/Showing \d+ of 600 rows/)).toBeTruthy();
  });
  it("says when there is nothing", () => {
    render(<TableView data={{ time: [], series: [], timeUnit: "" }} />);
    expect(screen.getByText("Nothing to show yet.")).toBeTruthy();
  });
});

describe("Plot", () => {
  const series = (unit: string, label = "x") =>
    ({ key: label, label, varId: label, element: "", runId: "r", unit, color: 0, dash: 1, values: [1, 2] });
  it("draws one uPlot chart; mixed units go into the labels; destroyed on unmount", () => {
    const { unmount } = render(<Plot data={{ time: [0, 1], timeUnit: "yr", series: [series("m", "a"), series("s", "b")] }} />);
    const u = uplot.instances[0];
    const opts = u.opts as { series: { label: string; value: (u: unknown, v: number) => string }[]; axes: { label: string; values: (u: unknown, v: number[]) => string[] }[] };
    expect(opts.series.map((s) => s.label)).toEqual(["time", "a (m)", "b (s)"]);
    expect(opts.axes[0].label).toBe("time (yr)");
    expect(opts.axes[1].label).toBe("mixed units");
    expect(opts.axes[0].values(null, [1, 2.5])).toEqual(["1", "2.5"]);
    expect(opts.series[1].value(null, 3)).toBe("3");
    expect(opts.series[0].value(null, 0)).toBe("0");
    expect(u.data).toEqual([[0, 1], [1, 2], [1, 2]]);
    expect(u.size).toBeTruthy();
    unmount();
    expect(u.destroyed).toBe(true);
  });
  it("one unit, no time unit", () => {
    render(<Plot data={{ time: [0, 1], timeUnit: "", series: [series("")] }} />);
    const opts = uplot.instances[0].opts as { axes: { label: string }[] };
    expect(opts.axes[0].label).toBe("time");
    expect(opts.axes[1].label).toBe("dimensionless");
  });
  it("says when there is nothing to plot", () => {
    render(<Plot data={{ time: [], series: [], timeUnit: "" }} />);
    expect(screen.getByText("Nothing to plot yet.")).toBeTruthy();
    expect(uplot.instances).toEqual([]);
  });
});

describe("ResultsPanel", () => {
  it("says why the plot is empty: no run yet, nothing chosen, results on their way", async () => {
    expect(emptyMessage(false, true, false)).toMatch(/^No results yet: click Run/);
    expect(emptyMessage(true, false, false)).toMatch(/^Nothing chosen/);
    expect(emptyMessage(true, true, true)).toBe("Reading the results…");
    expect(emptyMessage(true, true, false)).toBe("Nothing to plot for this run.");
    seed("teacup");
    useProject.setState({ runs: [] });
    render(<ResultsPanel />);
    expect(screen.getByText(/No results yet: click Run/)).toBeTruthy();
  });

  it("follows the newest finished run and plots the stocks by default", async () => {
    seed("teacup");
    useProject.setState({ runs: [run("1")] });
    render(<ResultsPanel />);
    await vi.waitFor(() => expect(useProject.getState().activeRun).toBe("1"));
    await screen.findByTestId("results-plot");
    await vi.waitFor(() => {                          // the plot is made once the series have arrived
      const opts = uplot.instances.at(-1)!.opts as { series: { label: string }[] };
      expect(opts.series.map((s) => s.label)).toEqual(["time", "teacup_temperature"]);
    });
    expect(api.series).toHaveBeenCalledWith("1", ["teacup_temperature"]);
  });

  it("plots the canvas selection, compares runs, switches to the table and the sliders", async () => {
    seed("teacup", ["room_temperature", "cooling_effect"]);
    useProject.setState({ runs: [run("1"), run("2")] });
    render(<ResultsPanel />);
    await screen.findByTestId("results-plot");
    await vi.waitFor(() => {
      const opts = uplot.instances.at(-1)!.opts as { series: { label: string }[] };
      expect(opts.series.map((s) => s.label)).toEqual(["time", "room_temperature"]);   // lookups aren't plotted
    });
    fireEvent.click(within(screen.getByTestId("runs-list")).getAllByLabelText("compare")[1]);
    await vi.waitFor(() => {
      const opts = uplot.instances.at(-1)!.opts as { series: { label: string }[] };
      expect(opts.series.map((s) => s.label)).toEqual(["time", "room_temperature · Run 2", "room_temperature · Run 1"]);
    });
    expect(screen.getByText(/\+ 1 compared/)).toBeTruthy();
    fireEvent.click(screen.getByRole("tab", { name: "Table" }));
    expect(await screen.findByTestId("results-table")).toBeTruthy();
    fireEvent.click(screen.getByRole("tab", { name: "Plot" }));
    fireEvent.click(screen.getByRole("tab", { name: "Sliders" }));
    expect(screen.getByTestId("sliders")).toBeTruthy();
    fireEvent.click(screen.getByRole("tab", { name: "Variables" }));
    expect(screen.getByTestId("var-picker")).toBeTruthy();
  });

  it("a click on a stock or flow switches the plot to it, even after ticking variables by hand", async () => {
    seed("teacup", ["teacup_temperature"]);
    useProject.setState({ runs: [run("1")] });
    render(<ResultsPanel />);
    const labels = () => (uplot.instances.at(-1)!.opts as { series: { label: string }[] }).series.map((x) => x.label);
    await screen.findByTestId("results-plot");
    await vi.waitFor(() => expect(labels()).toEqual(["time", "teacup_temperature"]));
    // tick another variable in the list: hand picks, no longer following the map
    fireEvent.change(screen.getByLabelText("search variables"), { target: { value: "room" } });
    fireEvent.click(within(screen.getByText("room_temperature").closest("li")!).getByRole("checkbox"));
    expect(useResults.getState().followSelection).toBe(false);
    await vi.waitFor(() => expect(labels()).toEqual(["time", "teacup_temperature", "room_temperature"]));
    // a click on the flow: the plot shows the flow, the search is cleared
    act(() => useProject.getState().select(["heat_loss_to_room"]));
    await vi.waitFor(() => expect(labels()).toEqual(["time", "heat_loss_to_room"]));
    expect(useResults.getState().followSelection).toBe(true);
    expect((screen.getByLabelText("search variables") as HTMLInputElement).value).toBe("");
    // "follow canvas" unticked on purpose: a click on the map leaves the plot alone
    fireEvent.click(screen.getByLabelText(/follow canvas/));
    act(() => useProject.getState().select(["teacup_temperature"]));
    expect(useResults.getState().followSelection).toBe(false);
  });

  it("collapses, resizes from its top edge, notes variables left out", async () => {
    const p = seed("modules-2000");
    useProject.setState({ selection: p.doc.variables.slice(0, 40).filter((x) => x.kind !== "lookup").map((x) => x.id), runs: [run("1")] });
    const { container } = render(<ResultsPanel />);
    await screen.findByText(/more variables? not plotted/);
    const edge = container.querySelector(".res-resize") as HTMLElement;
    edge.setPointerCapture = () => {};
    fireEvent.pointerDown(edge, { clientY: 500, pointerId: 1 });
    fireEvent.pointerMove(edge, { clientY: 400, pointerId: 1 });
    fireEvent.pointerUp(edge, { pointerId: 1 });
    expect(useResults.getState().height).toBe(400);
    fireEvent.click(screen.getByTitle("Collapse results"));
    expect(screen.getByTestId("results-panel").className).toContain("closed");
  });

  it("widens and narrows its side columns by dragging their edges", () => {
    seed("teacup");
    useProject.setState({ runs: [run("1")] });
    render(<ResultsPanel />);
    const body = screen.getByTestId("results-panel").querySelector(".res-body") as HTMLElement;
    Object.defineProperty(body, "clientWidth", { value: 1000 });
    const right = screen.getByTestId("res-resize-right");
    const left = screen.getByTestId("res-resize-left");
    right.setPointerCapture = left.setPointerCapture = () => {};
    fireEvent.pointerDown(right, { clientX: 700, pointerId: 1 });
    fireEvent.pointerMove(right, { clientX: 550, pointerId: 1 });      // to the left: wider
    fireEvent.pointerUp(right, { pointerId: 1 });
    expect(useResults.getState().rightWidth).toBe(420);
    expect(body.style.gridTemplateColumns).toBe("250px minmax(0px, 1fr) 420px");
    // the plot keeps 240 px: 1000 - 250 - 240 at most
    fireEvent.pointerDown(right, { clientX: 550, pointerId: 1 });
    fireEvent.pointerMove(right, { clientX: 0, pointerId: 1 });
    fireEvent.pointerUp(right, { pointerId: 1 });
    expect(useResults.getState().rightWidth).toBe(510);
    fireEvent.pointerDown(left, { clientX: 250, pointerId: 2 });
    fireEvent.pointerMove(left, { clientX: 200, pointerId: 2 });       // to the left: narrower
    fireEvent.pointerUp(left, { pointerId: 2 });
    expect(useResults.getState().leftWidth).toBe(200);
    fireEvent.doubleClick(right);
    expect(useResults.getState().rightWidth).toBe(270);
  });

  it("a deleted active run falls back to the newest; a failed read is shown", async () => {
    seed("teacup");
    useProject.setState({ runs: [run("1"), run("2")], activeRun: "1" });
    render(<ResultsPanel />);
    await vi.waitFor(() => expect(useProject.getState().activeRun).toBe("2"));
    act(() => useProject.setState({ activeRun: "9" }));
    await vi.waitFor(() => expect(useProject.getState().activeRun).toBe("2"));
    vi.mocked(api.series).mockRejectedValue(new Error("gone"));
    clearSeriesCache();
    act(() => useProject.setState({ runs: [run("1"), run("2"), run("3")] }));
    await vi.waitFor(() => expect(useProject.getState().error).toBe("Could not read results: gone"));
  });
});
