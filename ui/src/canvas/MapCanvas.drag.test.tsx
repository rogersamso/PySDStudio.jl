// Dragging on the map (React Flow's own drag, with mouse events): positions, pipe routes,
// region membership and region boxes are saved in one layout operation.
import { beforeEach, describe, expect, it, vi } from "vitest";
vi.hoisted(() => { history.replaceState(null, "", "/?allvisible"); });
import { act, render } from "@testing-library/react";
vi.mock("../api/client", () => import("../test/api"));
import { installFlowDom } from "../test/flow";
installFlowDom();
import type { Op } from "../doc/types";
import { useProject } from "../store/project";
import { seed, spySend } from "../test/fixtures";
import { MapCanvas } from "./MapCanvas";
import { useTool } from "./tools";
import { useCanvas } from "./state";

let calls: Op[][];
beforeEach(() => {
  vi.resetAllMocks();
  useTool.setState({ tool: "select" });
  useCanvas.setState({ editing: null, placed: {}, searchOpen: false, timeIndex: null });
});

async function renderMap(name: string) {
  seed(name);
  calls = spySend();
  const r = render(<MapCanvas />);
  await vi.waitFor(() => expect(r.container.querySelectorAll(".react-flow__edge").length).toBeGreaterThan(0), { timeout: 3000 });
  return { ...r, node: (id: string) => r.container.querySelector(`.react-flow__node[data-id="${CSS.escape(id)}"]`) as HTMLElement };
}

function drag(el: Element, dx: number, dy: number, init: MouseEventInit = {}) {
  // d3-drag reads event.view (jsdom refuses it in the constructor here): set it afterwards
  const fire = (t: EventTarget, type: string, x: number, y: number) => act(() => {
    const e = new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX: x, clientY: y, ...init });
    Object.defineProperty(e, "view", { value: window });
    t.dispatchEvent(e);
  });
  fire(el, "mousedown", 100, 100);
  fire(window, "mousemove", 100 + dx / 2, 100 + dy / 2);
  fire(window, "mousemove", 100 + dx, 100 + dy);
  fire(window, "mouseup", 100 + dx, 100 + dy);
}
const layoutSet = () => (calls.at(-1)![0] as Extract<Op, { op: "layout" }>).set;

describe("MapCanvas drag", () => {
  it("moving a parameter saves its position", async () => {
    const { node } = await renderMap("teacup");
    drag(node("characteristic_time"), 40, 30);
    await vi.waitFor(() => expect(calls.length).toBeGreaterThan(0));
    const set = layoutSet();
    expect(Object.keys(set.nodes!)).toEqual(["characteristic_time"]);
    expect(set.nodes!.characteristic_time.x).not.toBe(400);
  });

  it("moving a stock re-routes the pipes of its flows", async () => {
    const { node } = await renderMap("teacup");
    drag(node("teacup_temperature"), 0, 80);
    await vi.waitFor(() => expect(calls.length).toBeGreaterThan(0));
    const set = layoutSet();
    expect(set.nodes!.teacup_temperature).toBeTruthy();
    expect(set.flows!.heat_loss_to_room!.points.length).toBeGreaterThanOrEqual(2);
  });

  it("moving a valve (or sliding it with Alt) keeps it on a pipe", async () => {
    const { node } = await renderMap("teacup");
    drag(node("heat_loss_to_room"), 30, 60);
    await vi.waitFor(() => expect(calls.length).toBe(1));
    expect(layoutSet().flows!.heat_loss_to_room).toBeTruthy();
    drag(node("heat_loss_to_room"), 40, 0, { altKey: true });
    await vi.waitFor(() => expect(calls.length).toBe(2));
    expect(layoutSet().flows!.heat_loss_to_room).toBeTruthy();
  });

  it("moving a cloud saves it", async () => {
    const { node } = await renderMap("teacup");
    drag(node("cloud:heat_loss_to_room:sink"), 50, 50);
    await vi.waitFor(() => expect(calls.length).toBe(1));
    expect(layoutSet().clouds!["heat_loss_to_room:sink"]).toBeTruthy();
  });

  it("moving a region moves everything inside it", async () => {
    const { node } = await renderMap("teacup");
    drag(node("region:teacup_view").querySelector(".sf-region-handle")!, 100, 50);
    await vi.waitFor(() => expect(calls.length).toBe(1));
    const set = layoutSet();
    expect(set.regions!.teacup_view).toBeTruthy();
    expect(Object.keys(set.nodes!).length).toBe(7);
    expect(set.clouds!["heat_loss_to_room:sink"]).toBeTruthy();
    expect(set.flows!.heat_loss_to_room).toBeTruthy();
  });

  it("dropping a variable into another region puts it there", async () => {
    const { node, container } = await renderMap("arrays");
    await new Promise((r) => setTimeout(r, 300));                // after the first fit
    act(() => useCanvas.getState().requestCamera({ x: 0, y: 0, zoom: 0.5 }));
    await vi.waitFor(() => expect(container.querySelector(".react-flow__viewport")!.getAttribute("style")).toContain("scale(0.5)"), { timeout: 3000 });
    await vi.waitFor(() => expect(node("population_rate_2")).toBeTruthy());
    // (in jsdom the drag sees the pointer delta 1:1: the animated camera move leaves the drag's zoom at 1)
    drag(node("population_rate_2"), 1700 - 360, 0);
    await vi.waitFor(() => expect(calls.length).toBeGreaterThan(0));
    const set = layoutSet();
    expect(set.nodes!.population_rate_2.region).toBe("view:Economy");
  }, 20_000);
});
