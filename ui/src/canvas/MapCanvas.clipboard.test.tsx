// The map's copy and paste: menu entries (right-click or long-press), the empty map's "Paste here",
// where a paste goes (the pointer or the centre of the view, the component there) and its message.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.hoisted(() => { history.replaceState(null, "", "/?allvisible"); });
import { act, fireEvent, render, screen, within } from "@testing-library/react";
vi.mock("../api/client", () => import("../test/api"));
import { installFlowDom } from "../test/flow";
installFlowDom();
vi.setConfig({ testTimeout: 30_000 });
import type { Op, OpsAnswer, PasteResult } from "../doc/types";
import { useProject } from "../store/project";
import { seed } from "../test/fixtures";
import { MapCanvas } from "./MapCanvas";
import { useTool } from "./tools";
import { useCanvas } from "./state";
import { parseFragment, recalled, remember, resetSpots } from "./clipboard";
import { deleteOps } from "./keys";
import { pasteFragment, selectionFragment } from "./copyPaste";

let calls: Op[][];
const answer: PasteResult = { ids: ["room_temperature_2"], components: [], renamed: { room_temperature: "room_temperature_2" }, notes: [] };

beforeEach(() => {
  vi.resetAllMocks();
  useTool.setState({ tool: "select" });
  useCanvas.setState({ editing: null, placed: {}, searchOpen: false, timeIndex: null, flyTo: null, camera: null, tidyAfterImport: false, notice: null });
  document.elementFromPoint = () => null;
  resetSpots();
  localStorage.clear();
  Object.defineProperty(navigator, "clipboard", { value: undefined, configurable: true });
});
afterEach(() => { useProject.setState({ project: null }); });

async function renderMap(selection: string[] = []) {
  seed("teacup", selection);
  calls = [];
  useProject.setState({
    send: vi.fn(async (ops: Op[]): Promise<OpsAnswer> => {
      calls.push(ops);
      return { version: 1, applied: ops, patch: {}, results: ops.map((o) => (o.op === "paste" ? answer : null)) };
    }),
  });
  const r = render(<MapCanvas />);
  await vi.waitFor(() => expect(r.container.querySelector(".react-flow__edge")).toBeTruthy(), { timeout: 20_000 });
  return { ...r, node: (id: string) => r.container.querySelector(`.react-flow__node[data-id="${CSS.escape(id)}"]`) as HTMLElement };
}

const menu = () => within(screen.getByRole("menu"));

describe("map copy and paste", () => {
  it("a variable's menu copies, cuts and duplicates it, or the selection it is in", async () => {
    const { node } = await renderMap();
    fireEvent.contextMenu(node("room_temperature"), { clientX: 50, clientY: 50 });
    fireEvent.click(menu().getByText("Copy"));
    await vi.waitFor(() => expect(parseFragment(recalled())!.variables.map((v) => v.id)).toEqual(["room_temperature"]));
    expect(useProject.getState().selection).toEqual(["room_temperature"]);
    act(() => useProject.getState().select(["room_temperature", "characteristic_time"]));
    fireEvent.contextMenu(node("characteristic_time"), { clientX: 50, clientY: 50 });
    fireEvent.click(menu().getByText("Duplicate 2 selected"));
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    const op = calls[0][0] as Extract<Op, { op: "paste" }>;
    expect(op.fragment.variables).toHaveLength(2);
    expect(op.at).toEqual({ x: 580, y: 410 });
    expect(op.component).toBe("teacup_view");          // the region under the copy
    await vi.waitFor(() => expect(screen.getByRole("status").textContent).toMatch(/Pasted 1 variable; renamed room_temperature → room_temperature_2/));
    expect(useProject.getState().selection).toEqual(["room_temperature_2"]);
    fireEvent.contextMenu(node("cooling_effect"), { clientX: 50, clientY: 50 });
    fireEvent.click(menu().getByText("Cut"));
    await vi.waitFor(() => expect(calls).toHaveLength(2));
    expect(calls[1]).toEqual(deleteOps(["cooling_effect"]));
    expect(parseFragment(recalled())!.variables[0].id).toBe("cooling_effect");
  });

  it("a region's menu copies or duplicates it whole, and pastes into it", async () => {
    const { node } = await renderMap();
    fireEvent.contextMenu(node("region:teacup_view"), { clientX: 50, clientY: 50 });
    fireEvent.click(menu().getByText("Copy region"));
    await vi.waitFor(() => expect(parseFragment(recalled())!.components.map((c) => c.id)).toEqual(["teacup_view"]));
    fireEvent.contextMenu(node("region:teacup_view"), { clientX: 50, clientY: 50 });
    fireEvent.click(menu().getByText("Paste here"));
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    expect((calls[0][0] as Extract<Op, { op: "paste" }>).fragment.components).toHaveLength(1);
    fireEvent.contextMenu(node("region:teacup_view"), { clientX: 50, clientY: 50 });
    fireEvent.click(menu().getByText("Duplicate region"));
    await vi.waitFor(() => expect(calls).toHaveLength(2));
  });

  it("a right-click on the empty map pastes there, or duplicates the selection", async () => {
    const { container } = await renderMap(["room_temperature"]);
    remember(JSON.stringify(selectionFragment(["room_temperature"])));
    fireEvent.contextMenu(container.querySelector(".react-flow__pane")!, { clientX: 300, clientY: 200 });
    expect(screen.getByRole("menu", { name: "Map" })).toBeTruthy();
    fireEvent.click(menu().getByText("Paste here"));
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    expect((calls[0][0] as Extract<Op, { op: "paste" }>).at).toBeTruthy();
    act(() => useProject.getState().select(["room_temperature"]));
    fireEvent.contextMenu(container.querySelector(".react-flow__pane")!, { clientX: 300, clientY: 200 });
    fireEvent.click(menu().getByText("Duplicate selection"));
    await vi.waitFor(() => expect(calls).toHaveLength(2));
    // nothing selected: no Duplicate
    act(() => useProject.getState().select([]));
    fireEvent.contextMenu(container.querySelector(".react-flow__pane")!, { clientX: 300, clientY: 200 });
    expect(menu().queryByText("Duplicate selection")).toBeNull();
  });

  it("a keyboard paste goes to the pointer over the map, else the centre of the view", async () => {
    const { container } = await renderMap(["room_temperature"]);
    // let the view settle first: the map fits the model, then fits it again 250 ms later, and a fit
    // between two pastes moves the centre (on a slow machine)
    await act(() => new Promise((r) => setTimeout(r, 500)));
    const f = selectionFragment(["room_temperature"])!;
    const map = container.querySelector(".sf-map")!;
    fireEvent.pointerMove(map, { clientX: 100, clientY: 100 });
    await act(() => pasteFragment(f, "pointer"));
    const a = (calls[0][0] as Extract<Op, { op: "paste" }>).at!;
    fireEvent.pointerLeave(map);
    await act(() => pasteFragment(f, "pointer"));
    const b = (calls[1][0] as Extract<Op, { op: "paste" }>).at!;
    expect(a).not.toEqual(b);
    await act(() => pasteFragment(f, "centre"));
    const c = (calls[2][0] as Extract<Op, { op: "paste" }>).at!;
    expect(c).toEqual({ x: b.x + 30, y: b.y + 30 });        // the same spot again: aside
  });
});
