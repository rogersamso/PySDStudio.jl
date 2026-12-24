// The touch gestures hook: long-press (node or empty space), pinch outside the select tool,
// slop cancels a press, pan blocked while a box is drawn, the browser's menu after a touch,
// and the click swallowed after a long-press lift.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, render } from "@testing-library/react";
import { useEffect, useRef } from "react";
import { swallowClickAfterLift, useTouchGestures, type TouchApi, type TouchOptions } from "./useTouch";
import { LONG_PRESS_MS } from "./touch";

let api: TouchApi;
function Host(props: Partial<TouchOptions>) {
  const root = useRef<HTMLDivElement>(null);
  const touchApi = useTouchGestures({
    root, getViewport: () => ({ x: 0, y: 0, zoom: 1 }), setViewport: () => {}, minZoom: 0.1, maxZoom: 4,
    nativePan: () => false, longPress: () => true, onLongPress: () => {}, ...props,
  });
  useEffect(() => { api = touchApi; });
  return (
    <div ref={root} data-testid="root">
      <div className="react-flow__node" data-id="n1"><span>node</span></div>
      <button>a button</button>
    </div>
  );
}

const touch = (target: EventTarget, type: string, id: number, x: number, y: number, pointerType = "touch") => {
  const e = new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: id, pointerType, clientX: x, clientY: y });
  act(() => { target.dispatchEvent(e); });
  return e;
};

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("useTouchGestures", () => {
  it("a long-press on a node reports it; on empty space reports null", () => {
    const onLongPress = vi.fn();
    const { getByTestId, container } = render(<Host onLongPress={onLongPress} />);
    const node = container.querySelector(".react-flow__node")!;
    document.elementFromPoint = () => node.firstElementChild;
    touch(node, "pointerdown", 1, 10, 10);
    act(() => { vi.advanceTimersByTime(LONG_PRESS_MS + 10); });
    expect(onLongPress).toHaveBeenCalledWith({ nodeId: "n1", client: { x: 10, y: 10 }, pointerId: 1 });
    touch(window, "pointerup", 1, 10, 10);
    document.elementFromPoint = () => getByTestId("root");
    touch(getByTestId("root"), "pointerdown", 2, 50, 50);
    act(() => { vi.advanceTimersByTime(LONG_PRESS_MS + 10); });
    expect(onLongPress).toHaveBeenLastCalledWith({ nodeId: null, client: { x: 50, y: 50 }, pointerId: 2 });
    expect(api.lastTouch()).toBeGreaterThan(0);
  });

  it("moving beyond the slop, lifting early, a mouse, a button or the wrong tool: no long-press", () => {
    const onLongPress = vi.fn();
    let on = true;
    const { getByTestId, getByText } = render(<Host onLongPress={onLongPress} longPress={() => on} />);
    const root = getByTestId("root");
    touch(root, "pointerdown", 1, 10, 10);
    touch(window, "pointermove", 1, 40, 40);
    act(() => { vi.advanceTimersByTime(LONG_PRESS_MS + 10); });
    touch(window, "pointerup", 1, 40, 40);
    touch(root, "pointerdown", 2, 10, 10);
    touch(window, "pointerup", 2, 10, 10);
    act(() => { vi.advanceTimersByTime(LONG_PRESS_MS + 10); });
    touch(root, "pointerdown", 3, 10, 10, "mouse");
    act(() => { vi.advanceTimersByTime(LONG_PRESS_MS + 10); });
    touch(getByText("a button"), "pointerdown", 4, 10, 10);
    act(() => { vi.advanceTimersByTime(LONG_PRESS_MS + 10); });
    touch(window, "pointerup", 4, 10, 10);
    on = false;
    touch(root, "pointerdown", 5, 10, 10);
    act(() => { vi.advanceTimersByTime(LONG_PRESS_MS + 10); });
    expect(onLongPress).not.toHaveBeenCalled();
  });

  it("two fingers pinch the viewport when React Flow doesn't; a second finger cancels a press", () => {
    const setViewport = vi.fn();
    const onPinchStart = vi.fn();
    const onLongPress = vi.fn();
    const { getByTestId } = render(<Host setViewport={setViewport} onPinchStart={onPinchStart} onLongPress={onLongPress} />);
    const root = getByTestId("root");
    touch(root, "pointerdown", 1, 100, 100);
    const second = touch(root, "pointerdown", 2, 120, 100);
    expect(second.defaultPrevented).toBe(true);
    expect(onPinchStart).toHaveBeenCalled();
    touch(window, "pointermove", 2, 160, 100);
    expect(setViewport).toHaveBeenCalled();
    expect(setViewport.mock.calls.at(-1)![0].zoom).toBeGreaterThan(1);
    expect(api.justPinched()).toBe(true);
    act(() => { vi.advanceTimersByTime(LONG_PRESS_MS + 10); });
    expect(onLongPress).not.toHaveBeenCalled();
    touch(window, "pointerup", 2, 160, 100);
    touch(window, "pointerup", 1, 100, 100);
    expect(api.lastMulti()).toBeGreaterThan(0);
    touch(window, "pointermove", 9, 0, 0);             // unknown pointer: ignored
  });

  it("React Flow pans by itself: two fingers are left alone", () => {
    const setViewport = vi.fn();
    const { getByTestId } = render(<Host setViewport={setViewport} nativePan={() => true} />);
    const root = getByTestId("root");
    touch(root, "pointerdown", 1, 100, 100);
    expect(touch(root, "pointerdown", 2, 120, 100).defaultPrevented).toBe(false);
    touch(window, "pointermove", 2, 160, 100);
    expect(setViewport).not.toHaveBeenCalled();
  });

  it("blocks React Flow's touch pan while a box is drawn; the browser's menu after a touch", () => {
    const { getByTestId } = render(<Host />);
    const root = getByTestId("root");
    api.blockPan(true);
    const tm = new Event("touchmove", { bubbles: true, cancelable: true });
    act(() => { root.dispatchEvent(tm); });
    expect(tm.defaultPrevented).toBe(true);
    api.blockPan(false);
    const tm2 = new Event("touchmove", { bubbles: true, cancelable: true });
    act(() => { root.dispatchEvent(tm2); });
    expect(tm2.defaultPrevented).toBe(false);
    touch(root, "pointerdown", 1, 1, 1);
    const cm = new Event("contextmenu", { bubbles: true, cancelable: true });
    act(() => { root.dispatchEvent(cm); });
    expect(cm.defaultPrevented).toBe(true);
  });
});

describe("swallowClickAfterLift", () => {
  it("swallows the click after that pointer's lift, only that one", () => {
    const clicked = vi.fn();
    document.body.addEventListener("click", clicked);
    swallowClickAfterLift(7);
    touch(window, "pointerup", 8, 0, 0);               // another pointer: still waiting
    touch(window, "pointerup", 7, 0, 0);
    act(() => { document.body.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
    expect(clicked).not.toHaveBeenCalled();
    act(() => { document.body.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
    expect(clicked).toHaveBeenCalledTimes(1);
    swallowClickAfterLift(9);
    act(() => { vi.advanceTimersByTime(10_000); });     // never lifted: forgotten
    document.body.removeEventListener("click", clicked);
  });
});
