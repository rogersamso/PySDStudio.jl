// The store follows the engine: light `project` events, version gaps and reconnects re-fetch
// the project (GET /api/project); a project we already hold is not fetched again.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Project, ServerEvent } from "../doc/types";

const h = vi.hoisted(() => ({
  served: null as unknown as Project,
  calls: 0,
  onEvent: null as null | ((e: ServerEvent) => void),
  onOpen: null as null | ((reconnected: boolean) => void),
  runsCalls: 0,
}));

vi.mock("../api/client", () => ({
  clientId: "ui-test",
  api: {
    project: vi.fn(async () => { h.calls++; return structuredClone(h.served); }),
    runs: vi.fn(async () => { h.runsCalls++; return []; }),
  },
  subscribe: (onEvent: (e: ServerEvent) => void, onOpen?: (r: boolean) => void) => {
    h.onEvent = onEvent;
    h.onOpen = onOpen ?? null;
    return { close: () => {} };
  },
}));

import { connect, onEvent, reload, useProject } from "./project";

function project(name: string, version: number, vars: string[] = []): Project {
  return {
    format: "pysdstudio/1", name, path: `/home/u/${name}`, version, dirty: false,
    doc: {
      time: { start: 0, stop: 10, dt: 1, saveat: 1, unit: "yr" }, numerics: "julia",
      dimensions: [], units: [], inputs: [], components: [{ id: "eqs", name: null, metadata: {} }],
      variables: vars.map((id) => ({ id, name: id, component: "eqs", kind: "auxiliary", dims: [], unit: "", equation: "1" })),
      code: [],
    },
    layout: { format: "pysdstudio-layout/1", nodes: {}, flows: {}, clouds: {}, regions: {}, links: {}, lenses: [], stories: [] },
  };
}

const flush = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
  h.calls = 0;
  h.runsCalls = 0;
  useProject.setState({ project: project("old", 5, ["a", "b"]), vars: new Map(), selection: ["a"] });
});

describe("project events", () => {
  it("a project opened by another client is fetched and shown", async () => {
    h.served = project("big", 6, ["x", "y", "z"]);
    onEvent({ type: "project", version: 6, name: "big", path: "/home/u/big", by: "mcp" });
    await flush();
    const s = useProject.getState();
    expect(h.calls).toBe(1);
    expect(s.project?.name).toBe("big");
    expect(s.vars.size).toBe(3);
    expect(s.selection).toEqual([]);                      // another model: selection cleared
  });

  it("a project we already hold (our own open) is not fetched again", async () => {
    onEvent({ type: "project", version: 5, name: "old", path: "/home/u/old", by: "ui-test" });
    await flush();
    expect(h.calls).toBe(0);
  });

  it("reopening the same model (newer version) is fetched", async () => {
    h.served = project("old", 9, ["a"]);
    onEvent({ type: "project", version: 9, name: "old", path: "/home/u/old", by: "mcp" });
    await flush();
    expect(h.calls).toBe(1);
    expect(useProject.getState().project?.version).toBe(9);
    expect(useProject.getState().selection).toEqual(["a"]);   // same model: selection kept
  });

  it("a gap in ops versions reloads, once for a burst", async () => {
    h.served = project("old", 9, ["a", "b", "c"]);
    for (const v of [7, 8, 9]) onEvent({ type: "ops", ops: [], version: v, by: "mcp", patch: {} });
    await flush(); await flush();
    expect(h.calls).toBeLessThanOrEqual(2);
    expect(useProject.getState().project?.version).toBe(9);
    expect(useProject.getState().vars.has("c")).toBe(true);
  });

  it("concurrent reloads coalesce and keep the newest answer", async () => {
    h.served = project("old", 6);
    const a = reload();
    h.served = project("new", 7);
    const b = reload();
    await Promise.all([a, b]);
    expect(h.calls).toBe(2);
    expect(useProject.getState().project?.name).toBe("new");
  });

  it("a save patch carries the new path and name (Save as)", () => {
    onEvent({ type: "ops", ops: [], version: 6, by: "mcp", patch: { dirty: false, path: "/home/u/cup2", name: "cup2" } });
    const p = useProject.getState().project!;
    expect([p.name, p.path, p.dirty, p.version]).toEqual(["cup2", "/home/u/cup2", false, 6]);
  });

  it("an undo back to the saved state is clean again but not a new save", () => {
    useProject.setState({ savedAt: 1000 });
    onEvent({ type: "ops", ops: [], version: 6, by: "ui", patch: { dirty: true } });
    expect(useProject.getState().project!.dirty).toBe(true);
    onEvent({ type: "ops", ops: [], version: 7, by: "ui", patch: { dirty: false } });
    expect(useProject.getState().project!.dirty).toBe(false);
    expect(useProject.getState().savedAt).toBe(1000);        // still "saved … ago" from the real save
    onEvent({ type: "ops", ops: [], version: 8, by: "ui", patch: { dirty: false, path: "/p", name: "old" } });
    expect(useProject.getState().savedAt).not.toBe(1000);
  });
});

describe("pings", () => {
  it("a ping at our version does nothing; one ahead re-fetches after a grace period", async () => {
    vi.useFakeTimers();
    try {
      onEvent({ type: "ping", version: 5 });
      await vi.advanceTimersByTimeAsync(3000);
      expect(h.calls).toBe(0);
      h.served = project("old", 8, ["a", "b"]);
      onEvent({ type: "ping", version: 8 });
      await vi.advanceTimersByTimeAsync(500);
      expect(h.calls).toBe(0);                              // the ops event may still be coming
      await vi.advanceTimersByTimeAsync(2000);
      expect(h.calls).toBe(1);
      expect(useProject.getState().project?.version).toBe(8);
    } finally { vi.useRealTimers(); }
  });
  it("a ping ahead is forgotten when the ops event arrives in time", async () => {
    vi.useFakeTimers();
    try {
      onEvent({ type: "ping", version: 6 });
      onEvent({ type: "ops", ops: [], version: 6, by: "mcp", patch: {} });
      await vi.advanceTimersByTimeAsync(3000);
      expect(h.calls).toBe(0);
    } finally { vi.useRealTimers(); }
  });
});

describe("event stream reconnect", () => {
  it("re-fetches the project and runs after a reconnect, not on the first open", async () => {
    h.served = project("old", 5);
    await connect();
    expect(h.calls).toBe(1);
    h.onOpen?.(false);
    await flush();
    expect(h.calls).toBe(1);
    h.served = project("changed", 12, ["q"]);
    h.onOpen?.(true);
    await flush(); await flush();
    expect(h.calls).toBe(2);
    expect(h.runsCalls).toBe(2);
    expect(useProject.getState().project?.name).toBe("changed");
  });
});
