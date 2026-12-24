// A DOM React Flow can lay out in jsdom: elements have sizes (the map 800×600, nodes small),
// and ResizeObserver reports them, so nodes get measured and edges are drawn.
// Call at the top of a test file, before the canvas modules are imported:
//   vi.hoisted(() => { history.replaceState(null, "", "/?allvisible"); });
//   import { installFlowDom } from "../test/flow"; installFlowDom();
import { vi } from "vitest";

function size(el: HTMLElement): { w: number; h: number } {
  if (el.classList.contains("react-flow__node")) {
    if (el.classList.contains("react-flow__node-region")) return { w: parseFloat(el.style.width) || 400, h: parseFloat(el.style.height) || 300 };
    if (el.classList.contains("react-flow__node-stock")) return { w: 120, h: 60 };
    return { w: 60, h: 30 };
  }
  if (el.classList.contains("react-flow__handle")) return { w: 1, h: 1 };
  return { w: 800, h: 600 };
}

export function installFlowDom() {
  const proto = HTMLElement.prototype;
  Object.defineProperty(proto, "offsetWidth", { get() { return size(this).w; }, configurable: true });
  Object.defineProperty(proto, "offsetHeight", { get() { return size(this).h; }, configurable: true });
  Object.defineProperty(proto, "clientWidth", { get() { return size(this).w; }, configurable: true });
  Object.defineProperty(proto, "clientHeight", { get() { return size(this).h; }, configurable: true });
  proto.getBoundingClientRect = function () {
    const { w, h } = size(this);
    return { x: 0, y: 0, left: 0, top: 0, width: w, height: h, right: w, bottom: h, toJSON() {} } as DOMRect;
  };
  class RO {
    cb: ResizeObserverCallback;
    constructor(cb: ResizeObserverCallback) { this.cb = cb; }
    observe(target: Element) {
      queueMicrotask(() => this.cb([{ target, contentRect: target.getBoundingClientRect() } as unknown as ResizeObserverEntry], this as unknown as ResizeObserver));
    }
    unobserve() {}
    disconnect() {}
  }
  vi.stubGlobal("ResizeObserver", RO);
  if (!document.elementFromPoint) document.elementFromPoint = () => null;
}
