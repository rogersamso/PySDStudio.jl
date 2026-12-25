// Uploads send the file's bytes with the token header; the project .zip is a link with the token.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError, api } from "./client";

let calls: { url: string; init: RequestInit }[] = [];
let answer: { status: number; body: string } = { status: 200, body: "{}" };

beforeEach(() => {
  calls = [];
  sessionStorage.clear();
  location.hash = "#token=tok";
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return new Response(answer.body || null, { status: answer.status });
  }));
});
afterEach(() => { vi.unstubAllGlobals(); location.hash = ""; });

describe("files api", () => {
  it("upload: the bytes as the body, name/batch/into in the query, the token as a header", async () => {
    answer = { status: 200, body: JSON.stringify({ batch: "b", folder: "/w/b", files: ["a b.jl"], skipped: [] }) };
    const blob = new Blob(["x"]);
    expect((await api.upload(blob, "p/a b.jl")).files).toEqual(["a b.jl"]);
    await api.upload(blob, "c.csv", { batch: "0123456789abcdef" });
    await api.upload(blob, "d.csv", { into: "project" });
    expect(calls.map((c) => c.url)).toEqual([
      "/api/files/upload?name=p%2Fa%20b.jl", "/api/files/upload?name=c.csv&batch=0123456789abcdef",
      "/api/files/upload?name=d.csv&into=project"]);
    expect(calls[0].init.body).toBe(blob);
    expect((calls[0].init.headers as Record<string, string>).Authorization).toBe("Bearer tok");
    await api.openUpload("b", "x.mdl");
    await api.filesInfo();
    expect(calls.slice(3).map((c) => `${c.init.method} ${c.url}`)).toEqual(["POST /api/files/open", "GET /api/files/info"]);
    expect(JSON.parse(calls[3].init.body as string)).toEqual({ batch: "b", file: "x.mdl" });
    expect(api.projectZipUrl()).toBe("/api/project/export?token=tok");
  });
  it("exportXmile: POST /api/project/xmile with the options (none: the text)", async () => {
    answer = { status: 200, body: JSON.stringify({ name: "m.xmile", xmile: "<x/>", notes: [], warnings: 0 }) };
    expect((await api.exportXmile()).xmile).toBe("<x/>");
    await api.exportXmile({ save: true });
    expect(calls.map((c) => `${c.init.method} ${c.url} ${c.init.body}`)).toEqual([
      "POST /api/project/xmile {}", 'POST /api/project/xmile {"save":true}']);
  });
  it("upload errors: the engine's message, or a plain one for a proxy's page", async () => {
    answer = { status: 415, body: JSON.stringify({ error: "run.sh: not a file type", details: null }) };
    const e = await api.upload(new Blob([]), "run.sh").catch((x) => x);
    expect(e).toBeInstanceOf(ApiError);
    expect([e.status, e.message]).toEqual([415, "run.sh: not a file type"]);
    answer = { status: 413, body: "<html>Request Entity Too Large</html>" };
    expect((await api.upload(new Blob([]), "a.csv").catch((x) => x)).message).toBe("the file is too large");
    answer = { status: 200, body: "" };
    expect(await api.upload(new Blob([]), "a.csv")).toBeNull();
  });
});
