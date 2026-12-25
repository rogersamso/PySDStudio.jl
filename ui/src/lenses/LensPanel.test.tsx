// Lenses: the window, saved lenses, quick questions (drives / affects / loops / path), the filter,
// the lens drawing (rename, menu, show on map, link tool) and stories with the presenter.
import { beforeEach, describe, expect, it, vi } from "vitest";
vi.hoisted(() => { history.replaceState(null, "", "/?allvisible"); });
import { act, fireEvent, render, screen, within } from "@testing-library/react";
vi.mock("../api/client", () => import("../test/api"));
import { installFlowDom } from "../test/flow";
installFlowDom();
// React Flow and ELK layouts in jsdom are slow on a loaded machine
vi.setConfig({ testTimeout: 30_000 });
import type { Op, Project, Story } from "../doc/types";
import { useProject } from "../store/project";
import { seed, spySend } from "../test/fixtures";
import { LensPanel } from "./LensPanel";
import { describeQuery, showLens, useLens } from "./useLens";
import { playStep, usePresenter } from "./Stories";
import { useCanvas } from "../canvas/state";
import { useTool } from "../canvas/tools";

let calls: Op[][];
beforeEach(() => {
  useLens.setState({ open: false, query: null, savedId: null });
  usePresenter.setState({ story: null, step: 0 });
  useTool.setState({ tool: "select" });
  useCanvas.setState({ editing: null, flyTo: null, camera: null, viewport: { x: 1, y: 2, zoom: 0.5 } });
});

function setup(name = "teacup", selection: string[] = [], change?: (p: Project) => void) {
  const p = seed(name, selection);
  if (change) { change(p); useProject.getState().load(p); useProject.setState({ selection }); }
  calls = spySend();
  return render(<LensPanel />);
}
const lastOp = () => calls.at(-1)![0];

describe("describeQuery", () => {
  it("names every kind of query", () => {
    expect(describeQuery({ kind: "neighbourhood", of: "x", up: 2, down: 0 })).toBe("What drives x");
    expect(describeQuery({ kind: "neighbourhood", of: "x", up: 0, down: 1 })).toBe("What x affects");
    expect(describeQuery({ kind: "neighbourhood", of: "x", up: 1, down: 1 })).toBe("Around x");
    expect(describeQuery({ kind: "loop", ids: ["a", "b"] })).toBe("Loop: a → b → a");
    expect(describeQuery({ kind: "path", from: "a", to: "b" })).toBe("Paths a → b");
    expect(describeQuery({ kind: "filter" })).toBe("Filter");
    expect(describeQuery({ kind: "filter", kinds: ["stock"], components: ["c"], unit: "m", text: "t", dims: ["d"] }))
      .toBe('Filter: stock, c, unit m, "t", dims d');
  });
});

describe("LensPanel window", () => {
  it("nothing without a project; a toggle with the number of saved lenses; close", () => {
    useProject.setState({ project: null });
    const { container, unmount } = render(<LensPanel />);
    expect(container.textContent).toBe("");
    unmount();
    setup();
    fireEvent.click(screen.getByText("Lenses (1)"));
    expect(screen.getByRole("dialog", { name: "Lens" })).toBeTruthy();
    expect(screen.getByText(/Select a variable and ask/)).toBeTruthy();
    fireEvent.click(within(screen.getByRole("dialog")).getAllByTitle("Close")[0]);
    expect(useLens.getState().open).toBe(false);
  });

  it("what drives the selected variable: drawn with its own layout; hops; save", async () => {
    const { container } = setup("teacup", ["heat_loss_to_room"]);
    act(() => useLens.getState().setOpen(true));
    fireEvent.click(screen.getByText("What drives this?"));
    expect(useLens.getState().query).toEqual({ kind: "neighbourhood", of: "heat_loss_to_room", up: 2, down: 0 });
    await vi.waitFor(() => expect(container.querySelectorAll(".sf-lens-flow .react-flow__node").length).toBeGreaterThan(2), { timeout: 10_000 });
    expect(screen.getByText("What drives heat_loss_to_room", { selector: ".sf-lens-title" })).toBeTruthy();
    const hops = container.querySelector(".sf-hops")!;
    fireEvent.click(within(hops as HTMLElement).getAllByText("+")[1]);
    expect(useLens.getState().query).toMatchObject({ up: 2, down: 1 });
    fireEvent.click(within(hops as HTMLElement).getAllByText("−")[0]);
    expect(useLens.getState().query).toMatchObject({ up: 1, down: 1 });
    fireEvent.click(within(hops as HTMLElement).getAllByText("−")[1]);
    fireEvent.click(within(hops as HTMLElement).getAllByText("+")[0]);
    fireEvent.click(screen.getByText("Save lens"));
    await vi.waitFor(() => expect(useLens.getState().savedId).toBe("lens_2"));
    expect(lastOp()).toMatchObject({ op: "setLenses" });
    expect((lastOp() as Extract<Op, { op: "setLenses" }>).lenses.at(-1)).toMatchObject({ id: "lens_2", name: "What drives heat_loss_to_room" });
    fireEvent.click(screen.getByText("What does this affect?"));
    expect(useLens.getState().query).toMatchObject({ up: 0, down: 2 });
  });

  it("saved lenses: open, update when changed, rename (double-click or right-click), delete", async () => {
    setup("teacup");
    act(() => useLens.getState().setOpen(true));
    const name = screen.getByText("What drives the heat loss?", { selector: ".sf-lens-name" });
    fireEvent.click(name);
    expect(useLens.getState().savedId).toBe("l1");
    fireEvent.click(within(screen.getByRole("dialog")).getAllByText("+")[0]);
    fireEvent.click(screen.getByText(/^Update/));
    expect((lastOp() as Extract<Op, { op: "setLenses" }>).lenses[0].query).toMatchObject({ up: 3 });
    fireEvent.doubleClick(name);
    let input = screen.getByDisplayValue("What drives the heat loss?");
    fireEvent.change(input, { target: { value: "Heat loss" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect((lastOp() as Extract<Op, { op: "setLenses" }>).lenses[0].name).toBe("Heat loss");
    fireEvent.contextMenu(screen.getByText("What drives the heat loss?", { selector: ".sf-lens-name" }));
    input = screen.getByDisplayValue("What drives the heat loss?");
    fireEvent.keyDown(input, { key: "Escape" });
    fireEvent.click(screen.getByTitle("Delete lens"));
    expect((lastOp() as Extract<Op, { op: "setLenses" }>).lenses).toEqual([]);
    expect(useLens.getState().savedId).toBeNull();
  });

  it("loops through a variable, with their polarity; a click shows one", () => {
    setup("teacup", ["teacup_temperature"]);
    act(() => useLens.getState().setOpen(true));
    fireEvent.click(screen.getByText("Loops through this"));
    expect(screen.getByText(/1 loop through teacup_temperature/)).toBeTruthy();
    fireEvent.click(screen.getByText("2 vars"));
    expect(useLens.getState().query).toMatchObject({ kind: "loop" });
  });

  it("a loop lens: drawn round its polarity mark; the other loops through it on request", async () => {
    const { container } = setup("workforce-import", ["hiring"]);
    act(() => useLens.getState().setOpen(true));
    fireEvent.click(screen.getByText("Loops through this"));
    fireEvent.click(container.querySelector(".sf-loops li")!);
    await vi.waitFor(() => expect(container.querySelector(".sf-loop-mark")).toBeTruthy(), { timeout: 15_000 });
    expect(container.querySelector(".sf-loop-mark text")!.textContent).toMatch(/^[RB?]$/);
    const before = container.querySelectorAll(".sf-lens-flow .react-flow__node").length;
    fireEvent.click(screen.getByLabelText(/Other loops through hiring/));
    expect(useLens.getState().query).toMatchObject({ kind: "loop", others: true });
    expect(screen.getByText(/and other loops through it/, { selector: ".sf-lens-title" })).toBeTruthy();
    await vi.waitFor(() => expect(container.querySelectorAll(".sf-lens-flow .react-flow__node").length).toBeGreaterThan(before), { timeout: 15_000 });
    fireEvent.click(screen.getByLabelText(/Other loops through hiring/));
    expect(useLens.getState().query).not.toHaveProperty("others", true);
  });

  it("no loop through a variable says so", () => {
    setup("teacup", ["room_temperature"]);
    act(() => useLens.getState().setOpen(true));
    fireEvent.click(screen.getByText("Loops through this"));
    expect(screen.getByText("No feedback loop through room_temperature")).toBeTruthy();
  });

  it("path from the selection to another variable", () => {
    setup("teacup", ["room_temperature"]);
    act(() => useLens.getState().setOpen(true));
    fireEvent.change(screen.getByPlaceholderText("Path to…"), { target: { value: "smoothed_loss" } });
    fireEvent.click(screen.getByText("Go"));
    expect(useLens.getState().query).toEqual({ kind: "path", from: "room_temperature", to: "smoothed_loss" });
  });

  it("the filter builds a query from kinds, component or module, dimension, unit and text", async () => {
    const { container } = setup("features");
    act(() => useLens.getState().setOpen(true));
    const form = container.querySelector(".sf-filter") as HTMLElement;
    fireEvent.click(within(form).getByLabelText("stock"));
    fireEvent.click(within(form).getByLabelText("flow"));
    fireEvent.click(within(form).getByLabelText("flow"));
    const [comp, dim] = within(form).getAllByRole("combobox");
    fireEvent.change(comp, { target: { value: "main" } });
    fireEvent.change(dim, { target: { value: "region" } });
    fireEvent.change(within(form).getByPlaceholderText("unit (exact)"), { target: { value: " person " } });
    fireEvent.change(within(form).getByPlaceholderText(/text in name/), { target: { value: "pop" } });
    fireEvent.click(within(form).getByText("Show"));
    expect(useLens.getState().query).toEqual({ kind: "filter", kinds: ["stock"], components: ["main"], unit: "person", text: "pop", dims: ["region"] });
    await vi.waitFor(() => expect(container.querySelector('.sf-lens-flow [data-id="population"]')).toBeTruthy(), { timeout: 10_000 });
    act(() => showLens({ kind: "filter", text: "zzzz_nothing" }));
    await screen.findByText("Nothing matches.");
  });

  it("modules are offered in the filter", () => {
    const { container } = setup("components");
    act(() => useLens.getState().setOpen(true));
    expect(within(container.querySelector(".sf-filter") as HTMLElement).getByRole("group", { name: "Modules" })).toBeTruthy();
  });

  it("too many variables for a lens", async () => {
    setup("modules-2000");
    act(() => showLens({ kind: "filter" }));
    await screen.findByText(/too many to draw in a lens/);
  });
});

describe("the lens drawing", () => {
  async function open() {
    const r = setup("teacup");
    act(() => showLens({ kind: "neighbourhood", of: "heat_loss_to_room", up: 2, down: 0 }));
    await vi.waitFor(() => expect(r.container.querySelectorAll(".sf-lens-flow .react-flow__node").length).toBeGreaterThan(2), { timeout: 10_000 });
    return { ...r, node: (id: string) => r.container.querySelector(`.sf-lens-flow .react-flow__node[data-id="${id}"]`) as HTMLElement };
  }

  it("double-click renames in the lens; Show on map flies to the focus", async () => {
    const { node } = await open();
    fireEvent.doubleClick(node("room_temperature"));
    expect(useCanvas.getState().editing).toBe("lens:room_temperature");
    fireEvent.click(screen.getByText("Show on map"));
    expect(useProject.getState().selection).toEqual(["heat_loss_to_room"]);
    expect(useCanvas.getState().flyTo?.id).toBe("heat_loss_to_room");
  });

  it("right-click menu: rename, show on map, (add to / remove from) selection", async () => {
    const { node } = await open();
    fireEvent.contextMenu(node("room_temperature"), { clientX: 20, clientY: 20 });
    fireEvent.click(within(screen.getByRole("menu")).getByText("Select"));
    expect(useProject.getState().selection).toEqual(["room_temperature"]);
    fireEvent.contextMenu(node("characteristic_time"), { clientX: 20, clientY: 20 });
    fireEvent.click(within(screen.getByRole("menu")).getByText("Add to selection"));
    fireEvent.contextMenu(node("characteristic_time"), { clientX: 20, clientY: 20 });
    fireEvent.click(within(screen.getByRole("menu")).getByText("Remove from selection"));
    expect(useProject.getState().selection).toEqual(["room_temperature"]);
    fireEvent.contextMenu(node("characteristic_time"), { clientX: 20, clientY: 20 });
    fireEvent.click(within(screen.getByRole("menu")).getByText("Show on map"));
    expect(useCanvas.getState().flyTo?.id).toBe("characteristic_time");
    fireEvent.contextMenu(node("characteristic_time"), { clientX: 20, clientY: 20 });
    fireEvent.click(within(screen.getByRole("menu")).getByText("Rename"));
    expect(useCanvas.getState().editing).toBe("lens:characteristic_time");
  });

  it("a pane click clears the selection; the link tool links two variables", async () => {
    const { container, node } = await open();
    act(() => useProject.getState().select(["room_temperature"]));
    fireEvent.click(container.querySelector(".sf-lens-flow .react-flow__pane")!);
    expect(useProject.getState().selection).toEqual([]);
    const got = vi.fn();
    window.addEventListener("pysdstudio:insert-ref", got);
    act(() => useTool.getState().setTool("link"));
    let at: Element = node("room_temperature");
    document.elementFromPoint = () => at;
    const pe = (t: EventTarget, type: string) => act(() => { t.dispatchEvent(new PointerEvent(type, { bubbles: true, button: 0, isPrimary: true, pointerId: 1 })); });
    pe(container.querySelector(".sf-lens-flow")!, "pointerdown");
    at = node("characteristic_time");
    pe(window, "pointerup");
    expect((got.mock.calls[0][0] as CustomEvent).detail).toEqual({ target: "characteristic_time", ref: "room_temperature" });
    expect(useTool.getState().tool).toBe("select");
    window.removeEventListener("pysdstudio:insert-ref", got);
  });
});

describe("stories", () => {
  const story: Story = {
    id: "story_1", name: "Tour", steps: [
      { camera: { x: 0, y: 0, zoom: 1 }, note: "Start here" },
      { lens: "l1", note: "Causes" },
      {},
    ],
  };
  const withStory = (p: Project) => { p.layout.stories = [story]; };

  it("new story, open it, add a step (view + saved lens + note), rename, delete a step", async () => {
    setup("teacup", [], withStory);
    act(() => useLens.getState().show({ kind: "neighbourhood", of: "heat_loss_to_room", up: 2, down: 0 }, "l1"));
    fireEvent.click(screen.getByText("New story"));
    await vi.waitFor(() => expect(lastOp()).toMatchObject({ op: "setStories" }));
    expect((lastOp() as Extract<Op, { op: "setStories" }>).stories.at(-1)).toEqual({ id: "story_2", name: "Story 2", steps: [] });
    fireEvent.click(screen.getByText("Tour"));
    fireEvent.change(screen.getByPlaceholderText("Note for the next step"), { target: { value: " Look " } });
    fireEvent.click(screen.getByText("Add step (current view + lens)"));
    expect((lastOp() as Extract<Op, { op: "setStories" }>).stories[0].steps.at(-1)).toEqual({ camera: { x: 1, y: 2, zoom: 0.5 }, lens: "l1", note: "Look" });
    const name = screen.getByDisplayValue("Tour");
    fireEvent.change(name, { target: { value: "Grand tour" } });
    fireEvent.blur(name);
    expect((lastOp() as Extract<Op, { op: "setStories" }>).stories[0].name).toBe("Grand tour");
    const steps = screen.getByText("Start here").closest("ol")!;
    fireEvent.click(within(steps).getAllByRole("button")[0]);
    expect((lastOp() as Extract<Op, { op: "setStories" }>).stories[0].steps).toHaveLength(2);
    fireEvent.click(screen.getByTitle("Delete story"));
    expect((lastOp() as Extract<Op, { op: "setStories" }>).stories).toEqual([]);
    fireEvent.click(within(steps).getByText("camera"));          // a step without a lens closes the lens window
    expect(useLens.getState().open).toBe(false);
  });

  it("present: the camera moves, a step's lens opens, next / previous / stop", () => {
    setup("teacup", [], withStory);
    act(() => useLens.getState().setOpen(true));
    fireEvent.click(screen.getByTitle("Present"));
    expect(useCanvas.getState().camera).toMatchObject({ x: 0, y: 0, zoom: 1 });
    const bar = screen.getByRole("region", { name: "Story" });
    expect(within(bar).getByText("Start here")).toBeTruthy();
    expect(within(bar).getByText(/Tour · 1\/3/)).toBeTruthy();
    fireEvent.click(within(bar).getByText("›"));
    expect(useLens.getState().savedId).toBe("l1");
    fireEvent.click(within(bar).getByText("›"));
    expect(useLens.getState().open).toBe(false);
    fireEvent.click(within(bar).getByText("‹"));
    fireEvent.click(within(bar).getByTitle("Stop"));
    expect(screen.queryByRole("region", { name: "Story" })).toBeNull();
    playStep(useProject.getState().project!, undefined);
  });
});
