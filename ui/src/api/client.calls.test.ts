// The HTTP calls: method, path, body, token and client id headers, errors with details.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError, api, clientId } from "./client";

let calls: { url: string; init: RequestInit }[] = [];
let answer: { status: number; body: string } = { status: 200, body: "{}" };

beforeEach(() => {
  calls = [];
  answer = { status: 200, body: "{}" };
  sessionStorage.clear();
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return new Response(answer.body || null, { status: answer.status, statusText: answer.status === 200 ? "OK" : "Bad Request" });
  }));
});
afterEach(() => { vi.unstubAllGlobals(); location.hash = ""; });

describe("api", () => {
  it("sends the token from the address (kept for reloads) and the client id", async () => {
    location.hash = "#token=abc123";
    await api.health();
    const h = calls[0].init.headers as Record<string, string>;
    expect(h.Authorization).toBe("Bearer abc123");
    expect(h["X-Client"]).toBe(clientId);
    location.hash = "";
    await api.project();
    expect((calls[1].init.headers as Record<string, string>).Authorization).toBe("Bearer abc123");
    expect(api.exportUrl("r1", "csv")).toBe("/api/runs/r1/export?format=csv&token=abc123");
    expect(api.exportUrl("r1", "csv", "long")).toBe("/api/runs/r1/export?format=csv&layout=long&token=abc123");
  });

  it("maps every call to its route", async () => {
    await api.newProject("m");
    await api.open("/p");
    await api.import("/p/x.mdl", "/p/x");
    await api.save("/p", "n");
    await api.code();
    await api.ops([], 3);
    await api.undo();
    await api.redo();
    await api.check();
    await api.exprDeps("a + b", "c");
    await api.functions();
    await api.run({ name: "r" });
    await api.runs();
    await api.runInfo("r1");
    await api.series("r1", ["x"]);
    await api.deleteRun("r1");
    await api.listDir();
    await api.listDir("/home/u x");
    expect(calls.map((c) => `${c.init.method} ${c.url}`)).toEqual([
      "POST /api/project/new", "POST /api/project/open", "POST /api/project/import", "POST /api/project/save",
      "GET /api/project/code", "POST /api/ops", "POST /api/undo", "POST /api/redo", "POST /api/check",
      "POST /api/expr/deps", "GET /api/functions", "POST /api/runs", "GET /api/runs", "GET /api/runs/r1",
      "POST /api/runs/r1/series", "DELETE /api/runs/r1", "GET /api/fs/list?path=", "GET /api/fs/list?path=%2Fhome%2Fu%20x",
    ]);
    expect(JSON.parse(calls[2].init.body as string)).toEqual({ path: "/p/x.mdl", into: "/p/x" });
    expect(JSON.parse(calls[5].init.body as string)).toEqual({ ops: [], baseVersion: 3 });
    expect(JSON.parse(calls[8].init.body as string)).toEqual({ units: true });
    expect(calls[4].init.body).toBeUndefined();
  });

  it("an empty answer is null; an error carries the engine's message and details", async () => {
    answer = { status: 200, body: "" };
    expect(await api.undo()).toBeNull();
    answer = { status: 400, body: JSON.stringify({ error: "unknown variable x", details: { id: "x" } }) };
    const e = await api.ops([]).catch((x) => x);
    expect(e).toBeInstanceOf(ApiError);
    expect(e.message).toBe("unknown variable x");
    expect(e.status).toBe(400);
    expect(e.details).toEqual({ id: "x" });
    answer = { status: 400, body: "" };
    const e2 = await api.undo().catch((x) => x);
    expect(e2.message).toBe("Bad Request");
  });
});
