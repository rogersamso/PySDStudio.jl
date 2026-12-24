// Shared test setup (vite.config.ts `test.setupFiles`): unmount rendered trees after every
// test and give jsdom the few browser APIs the app uses that it lacks.
import { afterEach, vi } from "vitest";
import { cleanup } from "@testing-library/react";

afterEach(() => cleanup());

class FakeResizeObserver {
  cb: ResizeObserverCallback;
  constructor(cb: ResizeObserverCallback) { this.cb = cb; }
  observe() {}
  unobserve() {}
  disconnect() {}
}
if (!("ResizeObserver" in globalThis)) vi.stubGlobal("ResizeObserver", FakeResizeObserver);

if (!window.matchMedia) {
  window.matchMedia = ((q: string) => ({
    matches: false, media: q, onchange: null,
    addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
}

// React Flow reads the transform of its viewport with DOMMatrixReadOnly
if (!("DOMMatrixReadOnly" in globalThis)) {
  class DOMMatrixReadOnly {
    m22: number;
    constructor(t?: string) {
      const scale = t?.match(/scale\(([\d.]+)\)/)?.[1];
      this.m22 = scale !== undefined ? +scale : 1;
    }
  }
  vi.stubGlobal("DOMMatrixReadOnly", DOMMatrixReadOnly);
}

if (!Element.prototype.scrollIntoView) Element.prototype.scrollIntoView = function () {};
