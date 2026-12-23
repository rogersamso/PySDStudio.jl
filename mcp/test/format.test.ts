import { describe, expect, it } from "vitest";
import os from "node:os";
import path from "node:path";
import fs from "node:fs";
import { checkName, downsampleIndices, nameAdvice, stats } from "../src/format.js";
import { resolveConnection } from "../src/engine.js";

describe("format helpers", () => {
  it("checks names", () => {
    expect(checkName("prey_births")).toBeNull();
    expect(checkName("τ_adj")).toBeNull();
    expect(checkName("2x")).toMatch(/"_2x"/);
    expect(checkName("birth-rate")).toMatch(/"birth_rate"/);
    expect(checkName("for")).toMatch(/keyword/);
    expect(checkName("t")).toMatch(/reserved/);
    expect(nameAdvice("BirthRate")).toMatch(/birth_rate/);
  });
  it("downsamples to at most max points with ends", () => {
    expect(downsampleIndices(5, 200)).toEqual([0, 1, 2, 3, 4]);
    const i = downsampleIndices(5001, 200);
    expect(i.length).toBe(200);
    expect(i[0]).toBe(0);
    expect(i.at(-1)).toBe(5000);
  });
  it("stats skip gaps", () => {
    expect(stats([0, 1, 2, 3], [3, null, 1, 5])).toEqual({ initial: 3, final: 5, min: 1, max: 5, t_min: 2, t_max: 3 });
  });
});

describe("connection", () => {
  it("prefers the environment", () => {
    expect(resolveConnection({ PYSDSTUDIO_URL: "http://x:1/", PYSDSTUDIO_TOKEN: "k" })).toEqual({ url: "http://x:1", token: "k" });
  });
  it("reads server.json and checks the pid", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pss-"));
    const f = path.join(dir, "server.json");
    fs.writeFileSync(f, JSON.stringify({ url: "http://127.0.0.1:8765", token: "abc", pid: process.pid }));
    expect(resolveConnection({ PYSDSTUDIO_SERVER_FILE: f })).toEqual({ url: "http://127.0.0.1:8765", token: "abc" });
    fs.writeFileSync(f, JSON.stringify({ url: "http://127.0.0.1:8765", token: "abc", pid: 2 ** 22 + 12345 }));
    expect(() => resolveConnection({ PYSDSTUDIO_SERVER_FILE: f })).toThrow(/not running.*studio\(\)/);
    expect(() => resolveConnection({ PYSDSTUDIO_SERVER_FILE: path.join(dir, "none.json") })).toThrow(/not running/);
    fs.rmSync(dir, { recursive: true });
  });
});
