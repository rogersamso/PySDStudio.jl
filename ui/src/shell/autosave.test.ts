// Autosave: off by default, saves AUTOSAVE_SECONDS after the last change, never a model
// without a folder; the leave-page guard warns only with unsaved changes.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Project } from "../doc/types";

const h = vi.hoisted(() => ({ saves: 0, fail: false }));
vi.mock("../api/client", () => ({
  clientId: "ui-test",
  api: {
    save: vi.fn(async () => {
      h.saves++;
      if (h.fail) throw new Error("disk full");
      return { path: "/home/u/m", name: "m", files: [] };
    }),
  },
  subscribe: () => ({ close: () => {} }),
}));

import { AUTOSAVE_KEY, AUTOSAVE_SECONDS, canAutosave, formatAgo, installAutosave, installUnsavedGuard, setAutosave } from "./autosave";
import { useProject } from "../store/project";
import { useUi } from "./ui";

function proj(over: Partial<Project> = {}): Project {
  return {
    format: "pysdstudio/1", name: "m", path: "/home/u/m", version: 1, dirty: false,
    doc: { time: { start: 0, stop: 1, dt: 1, saveat: 1, unit: "yr" }, numerics: "julia", dimensions: [], units: [], inputs: [], components: [], variables: [], code: [] },
    layout: { format: "pysdstudio-layout/1", nodes: {}, flows: {}, clouds: {}, regions: {}, links: {}, lenses: [], stories: [] },
    ...over,
  };
}
const edit = (v: number, over: Partial<Project> = {}) =>
  useProject.setState({ project: proj({ version: v, dirty: true, ...over }) });

let stop: () => void = () => {};
beforeEach(() => {
  vi.useFakeTimers();
  h.saves = 0; h.fail = false;
  localStorage.clear();
  useUi.setState({ autosave: false });
  useProject.setState({ project: proj(), savedAt: null, error: null });
});
afterEach(() => { stop(); vi.useRealTimers(); });

describe("autosave", () => {
  it("is off by default and remembers the choice", () => {
    expect(useUi.getState().autosave).toBe(false);
    setAutosave(true);
    expect(localStorage.getItem(AUTOSAVE_KEY)).toBe("on");
    setAutosave(false);
    expect(localStorage.getItem(AUTOSAVE_KEY)).toBe("off");
  });

  it("never writes a model without a folder, a clean one, or when off", () => {
    expect(canAutosave(proj({ dirty: true, path: null }), true)).toBe(false);
    expect(canAutosave(proj({ dirty: false }), true)).toBe(false);
    expect(canAutosave(proj({ dirty: true }), false)).toBe(false);
    expect(canAutosave(proj({ dirty: true }), true)).toBe(true);
  });

  it("does nothing while off", async () => {
    stop = installAutosave();
    edit(2);
    await vi.advanceTimersByTimeAsync(AUTOSAVE_SECONDS * 3000);
    expect(h.saves).toBe(0);
  });

  it("saves N seconds after the LAST change", async () => {
    setAutosave(true);
    stop = installAutosave();
    edit(2);
    await vi.advanceTimersByTimeAsync(AUTOSAVE_SECONDS * 1000 - 1000);
    edit(3);                                                  // a new change restarts the wait
    await vi.advanceTimersByTimeAsync(AUTOSAVE_SECONDS * 1000 - 1000);
    expect(h.saves).toBe(0);
    await vi.advanceTimersByTimeAsync(1500);
    expect(h.saves).toBe(1);
    const s = useProject.getState();
    expect(s.project?.dirty).toBe(false);
    expect(s.savedAt).not.toBeNull();
  });

  it("skips a model that has never been saved", async () => {
    setAutosave(true);
    stop = installAutosave();
    edit(2, { path: null });
    await vi.advanceTimersByTimeAsync(AUTOSAVE_SECONDS * 3000);
    expect(h.saves).toBe(0);
  });

  it("reports a failure once and waits for the next change", async () => {
    setAutosave(true);
    h.fail = true;
    stop = installAutosave();
    edit(2);
    await vi.advanceTimersByTimeAsync(AUTOSAVE_SECONDS * 1000 + 100);
    expect(h.saves).toBe(1);
    expect(useProject.getState().error).toMatch(/Autosave failed: disk full/);
    useProject.setState({ error: null });                     // the same version is not retried
    useProject.setState({ project: { ...useProject.getState().project!, dirty: true } });
    await vi.advanceTimersByTimeAsync(AUTOSAVE_SECONDS * 3000);
    expect(h.saves).toBe(1);
    h.fail = false;
    edit(3);
    await vi.advanceTimersByTimeAsync(AUTOSAVE_SECONDS * 1000 + 100);
    expect(h.saves).toBe(2);
  });
});

describe("leave-page guard", () => {
  it("warns only with unsaved changes", () => {
    const off = installUnsavedGuard();
    const ev = () => { const e = new Event("beforeunload", { cancelable: true }) as BeforeUnloadEvent; window.dispatchEvent(e); return e; };
    expect(ev().defaultPrevented).toBe(false);
    edit(2);
    expect(ev().defaultPrevented).toBe(true);
    off();
  });
});

describe("formatAgo", () => {
  it("reads well", () => {
    expect(formatAgo(0, 2000)).toBe("just now");
    expect(formatAgo(0, 10_000)).toBe("10 s ago");
    expect(formatAgo(0, 180_000)).toBe("3 min ago");
  });
});
