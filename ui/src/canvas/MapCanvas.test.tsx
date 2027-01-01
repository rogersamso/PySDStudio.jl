// The map in jsdom (React Flow with measured nodes, see test/flow.ts): tools add variables,
// draw flows, links and regions; rename, menus, search, keys, the time bar, the navigator,
// dragging and auto-placement send the right operations.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.hoisted(() => { history.replaceState(null, "", "/?allvisible"); });
import { act, fireEvent, render, screen, within } from "@testing-library/react";
vi.mock("../api/client", () => import("../test/api"));
import { installFlowDom } from "../test/flow";
installFlowDom();
// React Flow and ELK layouts in jsdom are slow on a loaded machine
vi.setConfig({ testTimeout: 30_000 });
import { api } from "../api/client";
import type { Op, Project, RunRecord } from "../doc/types";
import { useProject } from "../store/project";
import { seed, spySend } from "../test/fixtures";
import { MapCanvas } from "./MapCanvas";
import { useTool } from "./tools";
import { useCanvas } from "./state";
import { clearSeriesCache } from "../results/series";

let calls: Op[][];
let hit: (x: number, y: number) => Element | null = () => null;

beforeEach(() => {
  vi.resetAllMocks();
  useTool.setState({ tool: "select" });
  useCanvas.setState({ editing: null, placed: {}, searchOpen: false, timeIndex: null, flyTo: null, camera: null, tidyAfterImport: false, params: "shown" });
  document.elementFromPoint = (x: number, y: number) => hit(x, y);
  hit = () => null;
  clearSeriesCache();
});
afterEach(() => { useProject.setState({ project: null }); });

/** Render the map and wait until it is drawn (`ready`: a node id; default: any edge). */
async function renderMap(name: string, selection: string[] = [], ready?: string) {
  const p = seed(name, selection);
  calls = spySend();
  const r = render(<MapCanvas />);
  await vi.waitFor(() => expect(ready ? r.container.querySelector(`.react-flow__node[data-id="${ready}"]`)
    : r.container.querySelector(".react-flow__edge")).toBeTruthy(), { timeout: 20_000 });
  return { ...r, p, node: (id: string) => r.container.querySelector(`.react-flow__node[data-id="${CSS.escape(id)}"]`) as HTMLElement };
}

function pointer(target: EventTarget, type: string, init: PointerEventInit = {}) {
  const e = new PointerEvent(type, { bubbles: true, cancelable: true, button: 0, isPrimary: true, pointerId: 1, pointerType: "mouse", ...init });
  act(() => { target.dispatchEvent(e); });
  return e;
}

describe("MapCanvas drawing", () => {
  it("draws the notation: tank, valve, pills with kind icons, cloud, region, pipe and links", async () => {
    const { container, node } = await renderMap("teacup");
    expect(node("teacup_temperature").querySelector(".sf-tank")).toBeTruthy();
    expect(node("heat_loss_to_room").querySelector(".sf-valve-pill")).toBeTruthy();
    expect(node("room_temperature").querySelector(".sf-parameter")).toBeTruthy();
    expect(node("cooling_effect").querySelector(".sf-lookup")).toBeTruthy();
    expect(node("smoothed_loss").textContent).toContain("smooth");
    expect(node("cup_volume").querySelector(".sf-dims")!.textContent).toBe("cup");
    expect(node("cloud:heat_loss_to_room:sink").querySelector(".sf-cloud")).toBeTruthy();
    expect(container.querySelector(".sf-island-title")!.textContent).toBe("Teacup");
    expect(container.querySelector('[data-id="pipe:heat_loss_to_room"]')).toBeTruthy();
    expect(container.querySelector('[data-id="link:teacup_temperature->heat_loss_to_room"]')).toBeTruthy();
  });

  it("marks errors and shows the data and initial kinds", async () => {
    const { node, container } = await renderMap("features", [], "region:main");     // laid out first: slow
    // the two regions fit the small test window only zoomed out to cards: zoom in to the variables
    await vi.waitFor(() => expect(container.querySelector(".react-flow__viewport")?.getAttribute("style")).toMatch(/scale/), { timeout: 20_000 });
    fireEvent.click(container.querySelector(".react-flow__controls-zoomin")!);
    await vi.waitFor(() => expect(node("broken")).toBeTruthy(), { timeout: 20_000 });
    expect(node("broken").querySelector(".has-error")).toBeTruthy();
    expect(node("broken").querySelector(".sf-err-badge")).toBeTruthy();
    expect(node("demand_history").querySelector(".sf-data")).toBeTruthy();
    expect(node("reference_income").querySelector(".sf-t0")).toBeTruthy();
  });

  it("a real component's region has ports for its inputs and outputs; a click selects the variable", async () => {
    const { container } = await renderMap("components");
    const port = container.querySelector(".sf-port-in") as HTMLElement;
    expect(port.title).toMatch(/^input: \w+\.(orders_in|shipments_in)$/);
    const select = vi.spyOn(useProject.getState(), "select");
    fireEvent.click(port);
    expect(select.mock.calls[0][0][0]).toMatch(/\.(orders_in|shipments_in)$/);
  });
});

describe("MapCanvas tools", () => {
  it("a click with the stock tool adds a stock there (and goes back to select)", async () => {
    const { container } = await renderMap("teacup");
    act(() => useTool.getState().setTool("stock"));
    fireEvent.click(container.querySelector(".react-flow__pane")!, { clientX: 300, clientY: 200 });
    await vi.waitFor(() => expect(calls.length).toBe(1));
    const op = calls[0][0] as Extract<Op, { op: "addVariable" }>;
    expect(op.op).toBe("addVariable");
    expect(op.variable.kind).toBe("stock");
    expect(op.variable.component).toBe("teacup_view");
    expect(useTool.getState().tool).toBe("select");
    expect(useCanvas.getState().editing).toBe(`map:${op.variable.id}`);
  });

  it("the initial and data tools add variables of their kind", async () => {
    const { container } = await renderMap("teacup");
    act(() => useTool.getState().setTool("initial"));
    fireEvent.click(container.querySelector(".react-flow__pane")!, { clientX: 300, clientY: 200 });
    await vi.waitFor(() => expect(calls.length).toBe(1));
    expect((calls[0][0] as Extract<Op, { op: "addVariable" }>).variable).toMatchObject({ kind: "initial", name: "initial_1", equation: "0" });
    act(() => useTool.getState().setTool("data"));
    fireEvent.click(container.querySelector(".react-flow__pane")!, { clientX: 340, clientY: 220 });
    await vi.waitFor(() => expect(calls.length).toBe(2));
    const op = calls[1][0] as Extract<Op, { op: "addVariable" }>;
    expect(op.variable).toMatchObject({ kind: "data", name: "data_1", value: "piecewise_linear(0 => 0, 10 => 1)" });
    expect(op.variable.component).toBe("teacup_view");
    expect(useTool.getState().tool).toBe("select");
  });

  it("Shift keeps the tool; the select tool adds nothing", async () => {
    const { container } = await renderMap("teacup");
    act(() => useTool.getState().setTool("parameter"));
    fireEvent.click(container.querySelector(".react-flow__pane")!, { clientX: 300, clientY: 200, shiftKey: true });
    await vi.waitFor(() => expect(calls.length).toBe(1));
    expect(useTool.getState().tool).toBe("parameter");
    act(() => useTool.getState().setTool("select"));
    fireEvent.click(container.querySelector(".react-flow__pane")!, { clientX: 300, clientY: 200 });
    expect(calls.length).toBe(1);
  });

  it("the flow tool draws a flow out of a stock into a cloud", async () => {
    const { container, node } = await renderMap("teacup");
    act(() => useTool.getState().setTool("flow"));
    const map = container.querySelector(".sf-map")!;
    hit = () => node("teacup_temperature");
    pointer(map, "pointerdown", { clientX: 100, clientY: 100 });
    expect(container.querySelector(".sf-drag-preview line.flow")).toBeTruthy();
    hit = () => null;
    pointer(window, "pointermove", { clientX: 300, clientY: 300 });
    pointer(window, "pointerup", { clientX: 400, clientY: 100 });
    await vi.waitFor(() => expect(calls.length).toBe(1));
    const ops = calls[0];
    expect(ops[0]).toMatchObject({ op: "addVariable", variable: { kind: "flow" } });
    expect(ops[1]).toMatchObject({ op: "connectFlow", stock: "teacup_temperature", direction: "out" });
    expect(ops[2]).toMatchObject({ op: "layout", set: { clouds: {} } });
    expect(Object.keys((ops[2] as Extract<Op, { op: "layout" }>).set.clouds!)[0]).toMatch(/:sink$/);
    expect(container.querySelector(".sf-drag-preview")).toBeNull();
  });

  it("a flow between two stocks connects both; a tiny drag or a stock to itself adds nothing", async () => {
    const p = await renderMap("teacup");
    useProject.setState((s) => {
      const v2 = { ...s.vars.get("teacup_temperature")!, id: "saucer", name: "saucer", inflows: [], outflows: [] };
      const variables = [...s.project!.doc.variables, v2];
      const layout = { ...s.project!.layout, nodes: { ...s.project!.layout.nodes, saucer: { x: 360, y: 600 } } };
      return { project: { ...s.project!, doc: { ...s.project!.doc, variables }, layout }, vars: new Map(variables.map((v) => [v.id, v])) };
    });
    await vi.waitFor(() => expect(p.node("saucer")).toBeTruthy());
    const map = p.container.querySelector(".sf-map")!;
    act(() => useTool.getState().setTool("flow"));
    hit = () => p.node("teacup_temperature");
    pointer(map, "pointerdown", { clientX: 10, clientY: 10 });
    pointer(window, "pointerup", { clientX: 12, clientY: 12 });       // onto itself
    act(() => useTool.getState().setTool("flow"));
    hit = () => null;
    pointer(map, "pointerdown", { clientX: 10, clientY: 10 });
    pointer(window, "pointerup", { clientX: 12, clientY: 12 });       // too short
    expect(calls.length).toBe(0);
    act(() => useTool.getState().setTool("flow"));
    hit = () => p.node("teacup_temperature");
    pointer(map, "pointerdown", { clientX: 10, clientY: 10 });
    hit = () => p.node("saucer");
    pointer(window, "pointerup", { clientX: 10, clientY: 300 });
    await vi.waitFor(() => expect(calls.length).toBe(1));
    expect(calls[0].filter((o) => o.op === "connectFlow")).toHaveLength(2);
    expect(calls[0].some((o) => o.op === "layout")).toBe(false);
  });

  it("the link tool asks the target's equation to use the source", async () => {
    const { container, node } = await renderMap("teacup");
    const got = vi.fn();
    window.addEventListener("pysdstudio:insert-ref", got);
    act(() => useTool.getState().setTool("link"));
    const map = container.querySelector(".sf-map")!;
    hit = () => null;
    pointer(map, "pointerdown", { clientX: 1, clientY: 1 });           // not on a node: nothing
    hit = () => node("room_temperature");
    pointer(map, "pointerdown", { clientX: 10, clientY: 10 });
    hit = () => node("smoothed_loss");
    pointer(window, "pointerup", { clientX: 200, clientY: 10 });
    expect(got).toHaveBeenCalled();
    expect((got.mock.calls[0][0] as CustomEvent).detail).toEqual({ target: "smoothed_loss", ref: "room_temperature" });
    expect(useProject.getState().selection).toEqual(["smoothed_loss"]);
    window.removeEventListener("pysdstudio:insert-ref", got);
  });

  it("the region tool draws a new component's region (big enough)", async () => {
    const { container } = await renderMap("teacup");
    const map = container.querySelector(".sf-map")!;
    act(() => useTool.getState().setTool("region"));
    pointer(map, "pointerdown", { clientX: 0, clientY: 0 });
    pointer(window, "pointerup", { clientX: 10, clientY: 10 });
    expect(calls.length).toBe(0);
    act(() => useTool.getState().setTool("region"));
    pointer(map, "pointerdown", { clientX: 0, clientY: 0 });
    expect(container.querySelector(".sf-drag-preview rect.region")).toBeTruthy();
    pointer(window, "pointerup", { clientX: 600, clientY: 500 });
    await vi.waitFor(() => expect(calls.length).toBe(1));
    expect(calls[0][0]).toMatchObject({ op: "addComponent", component: { id: "component_1", title: "Region 1" } });
  });

  it("a pointer cancel drops the half-drawn shape", async () => {
    const { container } = await renderMap("teacup");
    act(() => useTool.getState().setTool("region"));
    pointer(container.querySelector(".sf-map")!, "pointerdown", { clientX: 0, clientY: 0 });
    pointer(window, "pointercancel");
    expect(container.querySelector(".sf-drag-preview")).toBeNull();
    pointer(window, "pointerup", { clientX: 600, clientY: 500 });
    expect(calls.length).toBe(0);
  });
});

describe("MapCanvas rename, menus, keys, search", () => {
  it("double-click renames inline: Enter sends, Esc cancels, a bad name is refused", async () => {
    const { node } = await renderMap("teacup");
    fireEvent.doubleClick(node("room_temperature"));
    let input = node("room_temperature").querySelector("input.sf-rename") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "ambient" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(calls.at(-1)).toEqual([{ op: "renameVariable", id: "room_temperature", newName: "ambient" }]);
    fireEvent.doubleClick(node("room_temperature"));
    input = node("room_temperature").querySelector("input.sf-rename") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "x y" } });
    fireEvent.blur(input);
    expect(useProject.getState().error).toMatch(/not a valid Julia name/);
    fireEvent.doubleClick(node("room_temperature"));
    input = node("room_temperature").querySelector("input.sf-rename") as HTMLInputElement;
    fireEvent.keyDown(input, { key: "Escape" });
    expect(calls.length).toBe(1);
    fireEvent.doubleClick(node("cloud:heat_loss_to_room:sink"));
    expect(useCanvas.getState().editing).toBeNull();
  });

  it("F2 renames the selected variable; Esc stops", async () => {
    await renderMap("teacup");
    act(() => useProject.getState().select(["characteristic_time"]));
    fireEvent.keyDown(window, { key: "F2" });
    expect(useCanvas.getState().editing).toBe("map:characteristic_time");
    fireEvent.keyDown(window, { key: "Escape" });
    expect(useCanvas.getState().editing).toBeNull();
  });

  it("a right-click opens a variable's menu: rename, select, delete", async () => {
    const { node } = await renderMap("teacup");
    fireEvent.contextMenu(node("room_temperature"), { clientX: 50, clientY: 50 });
    const menu = screen.getByRole("menu", { name: "room temperature" });
    fireEvent.click(within(menu).getByText("Select"));
    expect(useProject.getState().selection).toEqual(["room_temperature"]);
    fireEvent.contextMenu(node("characteristic_time"), { clientX: 50, clientY: 50 });
    fireEvent.click(within(screen.getByRole("menu")).getByText("Add to selection"));
    expect(useProject.getState().selection).toEqual(["room_temperature", "characteristic_time"]);
    fireEvent.contextMenu(node("characteristic_time"), { clientX: 50, clientY: 50 });
    fireEvent.click(within(screen.getByRole("menu")).getByText("Delete 2 selected"));
    expect(calls.at(-1)!.filter((o) => o.op === "deleteVariable")).toHaveLength(2);
    fireEvent.contextMenu(node("characteristic_time"), { clientX: 50, clientY: 50 });
    fireEvent.click(within(screen.getByRole("menu")).getByText("Remove from selection"));
    expect(useProject.getState().selection).toEqual(["room_temperature"]);
    fireEvent.contextMenu(node("cooling_effect"), { clientX: 50, clientY: 50 });
    fireEvent.click(within(screen.getByRole("menu")).getByText("Rename"));
    expect(useCanvas.getState().editing).toBe("map:cooling_effect");
  });

  it("a valve's menu arms sliding along its pipe; Esc closes a menu", async () => {
    const { node } = await renderMap("teacup");
    fireEvent.contextMenu(node("heat_loss_to_room"), { clientX: 50, clientY: 50 });
    fireEvent.click(within(screen.getByRole("menu")).getByText("Slide along its pipe"));
    expect(screen.getByRole("status").textContent).toMatch(/slides along its pipe/);
    fireEvent.contextMenu(node("heat_loss_to_room"), { clientX: 50, clientY: 50 });
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("a region's menu: select it, zoom to it, lay it out again", async () => {
    const { node } = await renderMap("teacup");
    fireEvent.contextMenu(node("region:teacup_view"), { clientX: 50, clientY: 50 });
    const menu = screen.getByRole("menu", { name: "Teacup" });
    fireEvent.click(within(menu).getByText("Select region"));
    expect(useProject.getState().selection).toEqual(["region:teacup_view"]);
    fireEvent.contextMenu(node("region:teacup_view"), { clientX: 50, clientY: 50 });
    fireEvent.click(within(screen.getByRole("menu")).getByText("Zoom to it"));
    fireEvent.contextMenu(node("region:teacup_view"), { clientX: 50, clientY: 50 });
    fireEvent.click(within(screen.getByRole("menu")).getByText("Auto layout"));
    await vi.waitFor(() => expect(calls.length).toBe(1), { timeout: 10_000 });
    const op = calls[0][0] as Extract<Op, { op: "layout" }>;
    expect(op.auto).toBeUndefined();            // asked for: undoable
    expect(Object.keys(op.set.nodes!)).toContain("teacup_temperature");
    expect(op.set.regions!.teacup_view).toBeTruthy();
    await screen.findByText(/Laid out 7 variables/);
  });

  it("Auto layout offers the whole map, the selected region or the selection", async () => {
    const { getByText } = await renderMap("teacup");
    const choices = () => within(screen.getByRole("menu", { name: "Auto layout" })).getAllByRole("menuitem").map((b) => b.textContent);
    fireEvent.click(getByText("Auto layout"));
    expect(choices()).toEqual(["Whole map"]);
    fireEvent.keyDown(window, { key: "Escape" });
    act(() => useProject.getState().select(["region:teacup_view"]));
    fireEvent.click(getByText("Auto layout"));
    expect(choices()).toEqual(["Whole map", "Region: Teacup"]);
    fireEvent.keyDown(window, { key: "Escape" });
    // two variables: only they move
    act(() => useProject.getState().select(["room_temperature", "characteristic_time"]));
    // the model sticks out of the view: after the layout, the view fits it
    act(() => useCanvas.getState().requestCamera({ x: -3000, y: -3000, zoom: 3 }));
    const zoom = () => Number(/scale\(([\d.]+)\)/.exec((document.querySelector(".react-flow__viewport") as HTMLElement).style.transform)?.[1]);
    await vi.waitFor(() => expect(zoom()).toBe(3));
    fireEvent.click(getByText("Auto layout"));
    fireEvent.click(screen.getByText("Selection (2 variables)"));
    await vi.waitFor(() => expect(calls.length).toBe(1), { timeout: 10_000 });
    expect(Object.keys((calls[0][0] as Extract<Op, { op: "layout" }>).set.nodes!).sort()).toEqual(["characteristic_time", "room_temperature"]);
    await vi.waitFor(() => expect(zoom()).toBeLessThanOrEqual(1.1));
    // the whole map: every variable, the region resized around them
    fireEvent.click(getByText("Auto layout"));
    fireEvent.click(screen.getByText("Whole map"));
    await vi.waitFor(() => expect(calls.length).toBe(2), { timeout: 10_000 });
    const all = (calls[1][0] as Extract<Op, { op: "layout" }>).set;
    expect(Object.keys(all.nodes!)).toHaveLength(7);
    expect(all.regions!.teacup_view!.title).toBe("Teacup");
  });

  it("Auto layout → Module overview arranges the regions by their links, in one undoable step", async () => {
    const { getByText } = await renderMap("components");
    // opened without positions: placed once (an automatic step)
    await vi.waitFor(() => expect(calls.some((c) => c[0].op === "layout" && (c[0] as Extract<Op, { op: "layout" }>).auto)).toBe(true), { timeout: 20_000 });
    const placed = (calls.find((c) => c[0].op === "layout")![0] as Extract<Op, { op: "layout" }>).set as unknown as Pick<Project["layout"], "nodes" | "clouds" | "regions">;
    const p = useProject.getState().project!;
    act(() => useProject.getState().load({ ...p, layout: { ...p.layout, nodes: { ...p.layout.nodes, ...placed.nodes }, clouds: { ...p.layout.clouds, ...placed.clouds }, regions: { ...p.layout.regions, ...placed.regions } } }));
    await vi.waitFor(() => expect(document.querySelector('.react-flow__node[data-id="region:factory"]')).toBeTruthy());
    const n = calls.length;
    fireEvent.click(getByText("Auto layout"));
    expect(within(screen.getByRole("menu", { name: "Auto layout" })).getAllByRole("menuitem").map((b) => b.textContent)).toContain("Module overview");
    fireEvent.click(screen.getByText("Module overview"));
    // the user's step, not an automatic one (placing may still send its own, auto, layouts meanwhile)
    type L = Extract<Op, { op: "layout" }>;
    const mine = () => calls.slice(n).map((c) => c[0]).find((o): o is L => o.op === "layout" && !(o as L).auto && !!(o as L).set.regions);
    await vi.waitFor(() => expect(mine()).toBeTruthy(), { timeout: 10_000 });
    const op = mine()!;
    expect(calls.slice(n).filter((c) => c[0].op === "layout" && !(c[0] as L).auto)).toHaveLength(1);
    expect(Object.keys(op.set.regions!).sort()).toEqual(["factory", "group:Supply chain", "retailer", "wholesaler"]);
    await screen.findByText(/Arranged 3 regions by their links/);
  });

  it("Tidy overlaps needs a selection; with a region it moves the overlapping variables apart", async () => {
    const { getByText } = await renderMap("teacup");
    fireEvent.click(getByText("Tidy overlaps"));
    expect(useProject.getState().error).toMatch(/Tidy overlaps: select a region/);
    // a hand-made layout without overlaps: nothing moves, the map says so
    act(() => useProject.getState().select(["region:teacup_view"]));
    fireEvent.click(getByText("Tidy overlaps"));
    await screen.findByText("No overlaps here");
    expect(calls).toEqual([]);
    // cup volume dropped on cooling effect: they move apart, in one step
    const p = useProject.getState().project!;
    act(() => useProject.getState().load({ ...p, layout: { ...p.layout, nodes: { ...p.layout.nodes, cup_volume: { x: 180, y: 384 } } } }));
    expect(screen.queryByText("No overlaps here")).toBeNull();          // a model loaded: the old message goes
    act(() => useProject.getState().select(["cup_volume"]));
    fireEvent.click(getByText("Tidy overlaps"));
    await vi.waitFor(() => expect(calls.length).toBe(1));
    expect(Object.keys((calls[0][0] as Extract<Op, { op: "layout" }>).set.nodes!)).toEqual(["cup_volume"]);
    await screen.findByText("Moved 1 symbol apart");
    fireEvent.click(getByText("Auto layout"));                         // laying out again: the message no longer applies
    fireEvent.click(screen.getByText("Whole map"));
    expect(screen.queryByText("Moved 1 symbol apart")).toBeNull();
    await vi.waitFor(() => expect(calls.length).toBe(2), { timeout: 10_000 });   // (done before the next test)
  });

  it("a region's menu: Tidy overlaps", async () => {
    const { node } = await renderMap("teacup");
    const p = useProject.getState().project!;
    act(() => useProject.getState().load({ ...p, layout: { ...p.layout, nodes: { ...p.layout.nodes, room_temperature: { x: 410, y: 384 } } } }));
    fireEvent.contextMenu(node("region:teacup_view"), { clientX: 50, clientY: 50 });
    fireEvent.click(within(screen.getByRole("menu", { name: "Teacup" })).getByText("Tidy overlaps"));
    await vi.waitFor(() => expect(calls.length).toBe(1));
    expect(useProject.getState().selection).toEqual(["region:teacup_view"]);
    expect(Object.keys((calls[0][0] as Extract<Op, { op: "layout" }>).set.nodes!).sort()).toEqual(["characteristic_time", "room_temperature"]);
  });

  it("after an import (not an open), the diagram's overlaps are removed once", async () => {
    const p = seed("teacup");
    calls = spySend();
    const crowded = { ...p, layout: { ...p.layout, nodes: { ...p.layout.nodes, cup_volume: { x: 180, y: 384 } } } };
    // an open: a hand-made layout is never moved by itself
    act(() => useProject.getState().load(crowded));
    const r = render(<MapCanvas />);
    await vi.waitFor(() => expect(r.container.querySelector(".react-flow__edge")).toBeTruthy(), { timeout: 20_000 });
    await new Promise((res) => setTimeout(res, 50));
    expect(calls).toEqual([]);
    // an import asks for it: one operation, a message, and only once; the view fits the result again
    const zoom = () => Number(/scale\(([\d.]+)\)/.exec((r.container.querySelector(".react-flow__viewport") as HTMLElement).style.transform)?.[1]);
    // (asked again if a fit undid it: on a slow machine the first fit may still come after it;
    // not while it moves there, which would start the move again)
    act(() => useCanvas.getState().requestCamera({ x: -3000, y: -3000, zoom: 3 }));
    await vi.waitFor(() => {
      if (zoom() <= 1.1) act(() => useCanvas.getState().requestCamera({ x: -3000, y: -3000, zoom: 3 }));
      expect(zoom()).toBe(3);
    }, { timeout: 10_000, interval: 200 });
    act(() => useCanvas.getState().setTidyAfterImport(true));
    await vi.waitFor(() => expect(calls.length).toBe(1));
    expect(useCanvas.getState().tidyAfterImport).toBe(false);
    await screen.findByText(/The imported diagram had overlaps: moved 2 symbols apart/);
    await vi.waitFor(() => expect(zoom()).toBeLessThanOrEqual(1.1));
    act(() => useProject.getState().load({ ...crowded, version: crowded.version + 1 }));
    await new Promise((res) => setTimeout(res, 50));
    expect(calls.length).toBe(1);
    // an import without overlaps says nothing
    act(() => useProject.getState().load(p));
    act(() => useCanvas.getState().setTidyAfterImport(true));
    await vi.waitFor(() => expect(useCanvas.getState().tidyAfterImport).toBe(false));
    expect(calls.length).toBe(1);
  });

  it("/ search finds a variable, selects it and flies there", async () => {
    await renderMap("teacup");
    act(() => { window.dispatchEvent(new CustomEvent("pysdstudio:search")); });
    const box = screen.getByPlaceholderText("Find a variable…");
    fireEvent.change(box, { target: { value: "temp" } });
    const items = screen.getAllByRole("listitem");
    expect(items.length).toBeGreaterThan(1);
    fireEvent.keyDown(box, { key: "ArrowDown" });
    fireEvent.keyDown(box, { key: "ArrowUp" });
    fireEvent.keyDown(box, { key: "Enter" });
    expect(useProject.getState().selection).toEqual(["room_temperature"]);     // shorter names first
    expect(useCanvas.getState().flyTo?.id).toBe("room_temperature");
    expect(useCanvas.getState().searchOpen).toBe(false);
    act(() => useCanvas.getState().setSearchOpen(true));
    fireEvent.change(screen.getByPlaceholderText("Find a variable…"), { target: { value: "teacup" } });
    fireEvent.mouseDown(screen.getAllByRole("listitem")[0]);
    expect(useProject.getState().selection).toEqual(["teacup_temperature"]);
    act(() => useCanvas.getState().setSearchOpen(true));
    fireEvent.keyDown(screen.getByPlaceholderText("Find a variable…"), { key: "Escape" });
    expect(useCanvas.getState().searchOpen).toBe(false);
  });

  it("the motion button switches the flow animation", async () => {
    const { getByTitle, container } = await renderMap("teacup");
    useCanvas.setState({ motion: true });
    fireEvent.click(getByTitle(/Flows are animated/));
    expect(useCanvas.getState().motion).toBe(false);
    expect(container.querySelector(".sf-map")!.className).toContain("no-motion");
  });

  it("the overview map hides while the whole model is in view, and has a switch", async () => {
    useCanvas.setState({ minimap: true });
    const { container, getByTitle } = await renderMap("teacup");
    const mini = () => container.querySelector(".react-flow__minimap");
    // fitted at load: everything is on screen, so no overview
    await vi.waitFor(() => expect(getByTitle(/it shows when the model is larger than the view/)).toBeTruthy());
    expect(mini()).toBeNull();
    // zoomed in: part of the model is off screen, so the overview shows
    act(() => useCanvas.getState().requestCamera({ x: -2000, y: -1000, zoom: 3 }));
    await vi.waitFor(() => expect(mini()).toBeTruthy());
    const toggle = getByTitle("Hide the overview map");
    expect(toggle.getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(toggle);
    expect(useCanvas.getState().minimap).toBe(false);
    expect(localStorage.getItem("pysdstudio-minimap")).toBe("off");
    expect(mini()).toBeNull();
    fireEvent.click(getByTitle("Show the overview map"));
    expect(localStorage.getItem("pysdstudio-minimap")).toBe("on");
    await vi.waitFor(() => expect(mini()).toBeTruthy());
  });

  it("a selection survives panning it out of view (not drawn) and a click on empty space clears it", async () => {
    const { container, node } = await renderMap("teacup");
    fireEvent.click(node("room_temperature"));
    await vi.waitFor(() => expect(useProject.getState().selection).toEqual(["room_temperature"]));
    act(() => useCanvas.getState().requestCamera({ x: -30000, y: -30000, zoom: 1 }));
    await vi.waitFor(() => expect(node("room_temperature")).toBeNull());          // far away: not drawn
    expect(useProject.getState().selection).toEqual(["room_temperature"]);
    fireEvent.click(container.querySelector(".react-flow__pane")!);
    expect(useProject.getState().selection).toEqual([]);
  });

  it("a click on a node selects it and asks for the inspector; camera requests move the map", async () => {
    const { node } = await renderMap("teacup");
    const shown: string[] = [];
    const on = (e: Event) => shown.push((e as CustomEvent).detail.tab);
    window.addEventListener("pysdstudio:show-panel", on);
    fireEvent.click(node("characteristic_time"));
    await vi.waitFor(() => expect(useProject.getState().selection).toEqual(["characteristic_time"]));
    fireEvent.click(node("characteristic_time"));                     // again: still asks for the inspector
    expect(shown).toEqual(["inspector", "inspector"]);
    fireEvent.click(node("cloud:heat_loss_to_room:sink"));              // not a variable
    expect(shown).toHaveLength(2);
    window.removeEventListener("pysdstudio:show-panel", on);
    act(() => useCanvas.getState().requestCamera({ x: 10, y: 20, zoom: 0.2 }));
    act(() => useCanvas.getState().requestFly("room_temperature"));
  });
});

describe("MapCanvas links and menus", () => {
  it("a selected link has a handle that changes its bend", async () => {
    const { container } = await renderMap("teacup");
    const edge = container.querySelector('.react-flow__edge[data-id="link:room_temperature->heat_loss_to_room"]')!;
    fireEvent.click(edge);
    const handle = await vi.waitFor(() => { const h = container.querySelector(".sf-bend-handle"); expect(h).toBeTruthy(); return h!; });
    (handle as Element & { setPointerCapture: () => void }).setPointerCapture = () => {};
    pointer(handle, "pointerdown", { clientX: 10, clientY: 10 });
    pointer(window, "pointermove", { clientX: 200, clientY: 300 });
    pointer(window, "pointerup", { clientX: 200, clientY: 300 });
    await vi.waitFor(() => expect(calls.length).toBe(1));
    expect(calls[0][0]).toMatchObject({ op: "layout", set: { links: { "room_temperature->heat_loss_to_room": {} } } });
  });

  it("a selected link: double-click adds a point it passes through; double-click a point removes it", async () => {
    const { container } = await renderMap("teacup");
    const key = "room_temperature->heat_loss_to_room";
    const sel = () => container.querySelector(`.react-flow__edge[data-id="link:${key}"]`)!;
    fireEvent.click(sel());
    await vi.waitFor(() => expect(container.querySelector(".sf-bend-handle")).toBeTruthy());
    fireEvent.doubleClick(sel().querySelector(".react-flow__edge-interaction")!, { clientX: 300, clientY: 200 });
    await vi.waitFor(() => expect(calls.length).toBe(1));
    const set = (calls[0][0] as Extract<Op, { op: "layout" }>).set.links![key]!;
    expect(set.via).toHaveLength(1);
    expect(typeof set.via![0].t).toBe("number");
    // the layout saved: the bend handle gives way to the point's handle
    const p = useProject.getState().project!;
    act(() => useProject.getState().load({ ...p, layout: { ...p.layout, links: { ...p.layout.links, [key]: { bend: 0.18, via: [{ t: 0.5, n: 0.2 }, { t: 0.8, n: 0.1 }] } } } }));
    await vi.waitFor(() => expect(container.querySelector(".sf-bend-handle")).toBeNull());
    fireEvent.click(sel());
    const handles = await vi.waitFor(() => { const h = screen.getAllByTestId("link-via-handle"); expect(h).toHaveLength(2); return h; });
    expect(container.querySelector(".sf-bend-handle")).toBeNull();
    // drag the first point
    (handles[0] as unknown as { setPointerCapture: () => void }).setPointerCapture = () => {};
    pointer(handles[0], "pointerdown", { clientX: 10, clientY: 10 });
    pointer(window, "pointermove", { clientX: 120, clientY: 90 });
    pointer(window, "pointerup", { clientX: 120, clientY: 90 });
    await vi.waitFor(() => expect(calls.length).toBe(2));
    const moved = (calls[1][0] as Extract<Op, { op: "layout" }>).set.links![key]!.via!;
    expect(moved).toHaveLength(2);
    expect(moved[1]).toEqual({ t: 0.8, n: 0.1 });
    expect(moved[0]).not.toEqual({ t: 0.5, n: 0.2 });
    await act(async () => {});                 // the send settled (the store still has the two points)
    fireEvent.doubleClick(screen.getAllByTestId("link-via-handle")[1]);
    await vi.waitFor(() => expect(calls.length).toBe(3));
    expect((calls[2][0] as Extract<Op, { op: "layout" }>).set.links![key]).toEqual({ bend: 0.18, via: [{ t: 0.5, n: 0.2 }] });
  });

  it("a selected pipe: drag one of its segments across", async () => {
    const { container } = await renderMap("teacup");
    const p = useProject.getState().project!;
    const route = [{ x: 420, y: 250 }, { x: 500, y: 250 }, { x: 500, y: 230 }, { x: 830, y: 230 }];   // (tanks measure 120×60 here)
    act(() => {
      useProject.getState().load({ ...p, layout: { ...p.layout, flows: { heat_loss_to_room: { points: route } } } });
      useProject.getState().select(["heat_loss_to_room"]);
    });
    const hs = await vi.waitFor(() => { const h = screen.getAllByTestId("pipe-segment-handle"); expect(h).toHaveLength(2); return h; });
    expect(hs[0].getAttribute("class")).toContain("move-y");
    expect(hs[1].getAttribute("class")).toContain("move-x");
    (hs[0] as unknown as { setPointerCapture: () => void }).setPointerCapture = () => {};
    pointer(hs[0], "pointerdown", { clientX: 10, clientY: 10 });
    pointer(window, "pointermove", { clientX: 10, clientY: 2000 });
    pointer(window, "pointerup", { clientX: 10, clientY: 2000 });
    await vi.waitFor(() => expect(calls.length).toBe(1));
    const pts = (calls[0][0] as Extract<Op, { op: "layout" }>).set.flows!.heat_loss_to_room!.points;
    // the first stretch moved down to the tank's bottom corner (less 4), the rest kept
    expect(pts[0]).toEqual({ x: 420, y: 256 });
    expect(pts[1]).toEqual({ x: 500, y: 256 });
    expect(pts.slice(2)).toEqual(route.slice(2));
    void container;
  });

  it("Parameters: show, fade or hide them; tuck them beside their users", async () => {
    const { getByText, node } = await renderMap("teacup");
    const open = () => { fireEvent.click(getByText(/^Parameters/)); return within(screen.getByRole("menu", { name: "Parameters" })); };
    const m = open();
    expect(m.getAllByRole("menuitemradio").map((b) => [b.textContent, b.getAttribute("aria-checked")]))
      .toEqual([["● Show", "true"], ["○ Fade", "false"], ["○ Hide", "false"]]);
    fireEvent.click(m.getByText("○ Fade"));
    await vi.waitFor(() => expect(node("room_temperature").querySelector(".ghost")).toBeTruthy());
    expect(getByText("Parameters (faded)")).toBeTruthy();
    fireEvent.click(open().getByText("○ Hide"));
    await vi.waitFor(() => expect(node("room_temperature")).toBeNull());
    expect(node("cooling_effect")).toBeTruthy();
    expect(localStorage.getItem("pysdstudio-params")).toBe("hidden");
    // a selected parameter is drawn
    act(() => useProject.getState().select(["room_temperature"]));
    await vi.waitFor(() => expect(node("room_temperature")).toBeTruthy());
    act(() => useProject.getState().select([]));
    fireEvent.click(open().getByText("Tuck all beside their users"));
    await vi.waitFor(() => expect(calls.length).toBe(1));
    const op = calls[0][0] as Extract<Op, { op: "layout" }>;
    expect(op.auto).toBeUndefined();
    expect(Object.keys(op.set.nodes!).sort()).toEqual(["characteristic_time", "room_temperature"]);
    await screen.findByText(/Tucked 2 parameters/);
    // for a selected variable: the parameters it uses
    act(() => useProject.getState().select(["heat_loss_to_room"]));
    expect(open().getByText("Tuck 2 beside their users")).toBeTruthy();
    localStorage.removeItem("pysdstudio-params");
  });

  it("a press elsewhere closes a node's menu", async () => {
    const { node } = await renderMap("teacup");
    fireEvent.contextMenu(node("room_temperature"), { clientX: 50, clientY: 50 });
    const menu = screen.getByRole("menu");
    fireEvent.contextMenu(menu);
    pointer(menu, "pointerdown");                       // inside: stays
    await new Promise((r) => setTimeout(r, 60));
    pointer(document.body, "pointerdown");
    expect(screen.queryByRole("menu")).toBeNull();
  });
});

describe("MapCanvas run view", () => {
  it("tanks and ribbons show the active run; the time bar moves the cursor", async () => {
    vi.mocked(api.series).mockImplementation(async (_r: string, ids: string[]) => ({
      time: [0, 1, 2, 3],
      series: Object.fromEntries(ids.map((id) => [id, { "": id === "heat_loss_to_room" ? [-4, -3, -2, -1] : [180, 150, 120, 100] }])),
    }));
    const run: RunRecord = { id: "r1", name: "Run 1", status: "done", createdAt: "2026", params: {} };
    const { node } = await renderMap("teacup");
    act(() => useProject.setState({ runs: [run], activeRun: "r1" }));
    const slider = await screen.findByLabelText("time");
    await vi.waitFor(() => expect(node("teacup_temperature").querySelector(".sf-tank-value")!.textContent).toContain("100"));
    expect(node("heat_loss_to_room").querySelector(".sf-flow-value")!.textContent).toBe("1");
    fireEvent.change(slider, { target: { value: "0" } });
    expect(useCanvas.getState().timeIndex).toBe(0);
    await vi.waitFor(() => expect(node("teacup_temperature").querySelector(".sf-tank-value")!.textContent).toContain("180"));
    fireEvent.change(slider, { target: { value: "3" } });
    expect(useCanvas.getState().timeIndex).toBeNull();
  });
});

describe("MapCanvas modules and navigator", () => {
  it("the navigator lists regions: filter, fold, fly, zoom to fit", async () => {
    const { container } = await renderMap("arrays");
    fireEvent.click(screen.getByText("☰ Modules"));
    const nav = screen.getByRole("complementary", { name: "Modules and components" });
    const rows = () => [...nav.querySelectorAll(".sf-nav-title")].map((x) => x.textContent);
    expect(rows().length).toBeGreaterThan(2);
    fireEvent.change(within(nav).getByPlaceholderText("Filter…"), { target: { value: "energy" } });
    expect(rows()).toEqual(["Energy"]);
    fireEvent.click(nav.querySelector(".sf-nav-row")!);
    expect(useProject.getState().selection[0]).toMatch(/^region:/);
    fireEvent.doubleClick(nav.querySelector(".sf-nav-row")!);
    fireEvent.click(within(nav).getByTitle("Close"));
    expect(container.querySelector(".sf-nav")).toBeNull();
  });

  it("zoomed far out, regions become cards with counts", async () => {
    const { container } = await renderMap("arrays");
    act(() => useCanvas.getState().requestCamera({ x: 0, y: 0, zoom: 0.05 }));
    await vi.waitFor(() => expect(container.querySelector(".sf-island-card")).toBeTruthy(), { timeout: 10_000 });
    expect(container.querySelector(".sf-card-counts")!.textContent).toMatch(/stocks/);
  });

  it("a card counts one of a kind in the singular", async () => {
    const { container } = await renderMap("teacup");
    // asked again until it holds: the opening fit (a frame and a timer later) may still move the camera
    await vi.waitFor(() => {
      if (!container.querySelector(".sf-island-card")) act(() => useCanvas.getState().requestCamera({ x: 0, y: 0, zoom: 0.05 }));
      expect(container.querySelector(".sf-island-card")).toBeTruthy();
    }, { timeout: 10_000, interval: 200 });
    const counts = [...container.querySelector(".sf-card-counts")!.querySelectorAll("span")].map((e) => e.textContent);
    expect(counts).toEqual(["1 stock", "1 flow", "5 variables"]);
  });

  it("modules: nested groups get module regions created once", async () => {
    const p = seed("components");
    calls = spySend();
    render(<MapCanvas />);
    await vi.waitFor(() => expect(calls.length).toBeGreaterThan(0), { timeout: 10_000 });
    const all = calls.flat().filter((o) => o.op === "layout") as Extract<Op, { op: "layout" }>[];
    const regions = Object.assign({}, ...all.map((o) => o.set.regions ?? {}));
    expect(Object.keys(regions)).toContain("group:Supply chain");
    expect(p.name).toBe("supply_chain");
  });
});

describe("MapCanvas auto-placement", () => {
  it("variables without a position are laid out and saved once", async () => {
    const p = seed("teacup");
    const extra = { id: "new_aux", name: "new_aux", component: "teacup_view", kind: "auxiliary" as const, dims: [], unit: "", equation: "room_temperature" };
    const variables = [...p.doc.variables, extra];
    useProject.setState({ project: { ...p, doc: { ...p.doc, variables } } as Project, vars: new Map(variables.map((x) => [x.id, x])) });
    calls = spySend();
    render(<MapCanvas />);
    await vi.waitFor(() => expect(calls.length).toBeGreaterThan(0), { timeout: 10_000 });
    const op = calls[0][0] as Extract<Op, { op: "layout" }>;
    expect(op.auto).toBe(true);                       // computed positions: not an edit
    expect(Object.keys(op.set.nodes!)).toEqual(["new_aux"]);
  });

  it("a new, empty model is not fitted onto the first symbol drawn in it", async () => {
    const p = seed("teacup");
    const empty = { ...p, doc: { ...p.doc, variables: [] }, layout: { ...p.layout, nodes: {}, flows: {}, clouds: {}, links: {}, regions: {} } } as Project;
    act(() => useProject.getState().load(empty));
    calls = spySend();
    const { container } = render(<MapCanvas />);
    const transform = () => (container.querySelector(".react-flow__viewport") as HTMLElement).style.transform;
    await vi.waitFor(() => expect(transform()).toMatch(/translate/));
    const before = transform();
    const stock = { id: "s", name: "s", component: "teacup_view", kind: "stock" as const, dims: [], unit: "", initialValue: "1", inflows: [], outflows: [] };
    act(() => useProject.getState().load({ ...empty, version: empty.version + 1,
      doc: { ...empty.doc, variables: [stock] }, layout: { ...empty.layout, nodes: { s: { x: 3000, y: 2000 } } } } as unknown as Project));
    await new Promise((r) => setTimeout(r, 600));          // longer than the fit's frame + retries
    expect(transform()).toBe(before);
  });

  it("a model opened without positions is fitted once it is laid out", async () => {
    const p = seed("components");
    const bare = { ...p, layout: { ...p.layout, nodes: {}, flows: {}, clouds: {}, links: {}, regions: {} } } as Project;
    act(() => useProject.getState().load(bare));
    // an engine that keeps the positions (the plain spy would leave them unplaced, and placing would start again)
    calls = [];
    useProject.setState({ send: async (ops: Op[]) => {
      calls.push(ops);
      for (const op of ops) if (op.op === "layout") {
        const q = useProject.getState().project!;
        useProject.getState().load({ ...q, version: q.version + 1, layout: { ...q.layout,
          nodes: { ...q.layout.nodes, ...op.set.nodes }, clouds: { ...q.layout.clouds, ...op.set.clouds }, regions: { ...q.layout.regions, ...op.set.regions } } } as Project);
      }
      return null;
    } });
    const { container } = render(<MapCanvas />);
    await vi.waitFor(() => expect(calls.length).toBeGreaterThan(0), { timeout: 10_000 });
    const placed = (calls[0][0] as Extract<Op, { op: "layout" }>).set.nodes!;
    const onScreen = () => {
      const m = /translate\(([-\d.]+)px, ?([-\d.]+)px\) scale\(([\d.]+)\)/.exec((container.querySelector(".react-flow__viewport") as HTMLElement).style.transform);
      const [tx, ty, z] = [Number(m![1]), Number(m![2]), Number(m![3])];
      return Object.values(placed).every((q) => !!q && q.x * z + tx >= 0 && q.x * z + tx <= 800 && q.y * z + ty >= 0 && q.y * z + ty <= 600);
    };
    await vi.waitFor(() => expect(onScreen()).toBe(true), { timeout: 15_000 });
  });
});
