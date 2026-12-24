// The engine client: headers, JSON and text answers, errors (with details), refused tokens,
// an engine that can't be reached, connections resolved on every request.
import { afterEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Engine, EngineError, resolveConnection } from "../src/engine.js";

afterEach(() => vi.unstubAllGlobals());

function answer(status: number, body: string, statusText = "") {
  const fetch = vi.fn(async () => new Response(body || null, { status, statusText }));
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

describe("Engine", () => {
  it("sends the token and the client id; parses JSON; empty is null", async () => {
    const f = answer(200, JSON.stringify({ ok: true }));
    const e = new Engine({ url: "http://h:1", token: "t" });
    expect(await e.get("/api/health")).toEqual({ ok: true });
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("http://h:1/api/health");
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer t");
    expect((init.headers as Record<string, string>)["X-Client"]).toBe("mcp");
    answer(200, "");
    expect(await e.post("/api/undo")).toBeNull();
    answer(200, "plain text");
    expect(await e.del("/api/runs/1")).toBe("plain text");
  });

  it("errors carry the engine's message and details; text and empty bodies too", async () => {
    const e = new Engine({ url: "http://h:1", token: "t" });
    answer(400, JSON.stringify({ error: "bad op", details: { op: 1 } }));
    const err = await e.post("/api/ops", {}).catch((x) => x);
    expect(err).toBeInstanceOf(EngineError);
    expect([err.message, err.status, err.details]).toEqual(["bad op", 400, { op: 1 }]);
    answer(500, "it broke");
    expect((await e.get("/x").catch((x) => x)).message).toBe("it broke");
    answer(404, "", "Not Found");
    expect((await e.get("/x").catch((x) => x)).message).toBe("Not Found");
  });

  it("a refused token says how to fix it", async () => {
    answer(401, JSON.stringify({ error: "unauthorized" }));
    const err = await new Engine({ url: "http://h:1", token: "old" }).get("/api/project").catch((x) => x);
    expect(err.status).toBe(401);
    expect(err.message).toMatch(/refused the token \(401\).*PYSDSTUDIO_TOKEN/);
  });

  it("an engine that can't be reached gets the start hint", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw Object.assign(new Error("fetch failed"), { cause: "ECONNREFUSED" }); }));
    const err = await new Engine({ url: "http://h:1", token: "" }).get("/api/project").catch((x) => x);
    expect(err.status).toBe(0);
    expect(err.message).toMatch(/Cannot reach PySDStudio at http:\/\/h:1 \(ECONNREFUSED\)/);
  });

  it("resolves the connection on every request (a restarted engine is found)", async () => {
    const f = answer(200, "{}");
    let port = 1;
    const e = new Engine(() => ({ url: `http://h:${port}`, token: "" }));
    await e.get("/a");
    port = 2;
    await e.get("/a");
    expect(f.mock.calls.map((c) => (c as unknown as [string])[0])).toEqual(["http://h:1/a", "http://h:2/a"]);
  });

  it("without a connection, reads the environment", async () => {
    const f = answer(200, "{}");
    vi.stubEnv("PYSDSTUDIO_URL", "http://env:9/");
    try {
      await new Engine().get("/a");
      expect((f.mock.calls[0] as unknown as [string])[0]).toBe("http://env:9/a");
    } finally { vi.unstubAllEnvs(); }
  });
});

describe("resolveConnection", () => {
  it("a server.json without url, without pid (tried anyway), or with a pid we may not signal", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pss-"));
    const f = path.join(dir, "server.json");
    fs.writeFileSync(f, JSON.stringify({ token: "abc" }));
    expect(() => resolveConnection({ PYSDSTUDIO_SERVER_FILE: f })).toThrow(/has no url/);
    fs.writeFileSync(f, JSON.stringify({ url: "http://a:1//" }));
    expect(resolveConnection({ PYSDSTUDIO_SERVER_FILE: f })).toEqual({ url: "http://a:1", token: "" });
    fs.writeFileSync(f, JSON.stringify({ url: "http://a:1", pid: 1 }));      // init: EPERM, alive
    expect(resolveConnection({ PYSDSTUDIO_SERVER_FILE: f }).url).toBe("http://a:1");
    expect(resolveConnection({ PYSDSTUDIO_URL: "http://x" }).token).toBe("");
    fs.rmSync(dir, { recursive: true });
  });

  it("defaults to ~/.pysdstudio/server.json", () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), "home-"));
    const spy = vi.spyOn(os, "homedir").mockReturnValue(home);
    try {
      expect(() => resolveConnection({})).toThrow(new RegExp(`no ${home.replace(/[/\\]/g, ".")}.\\.pysdstudio.server\\.json`));
    } finally { spy.mockRestore(); fs.rmSync(home, { recursive: true }); }
  });
});
