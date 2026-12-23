import { describe, expect, it } from "vitest";
import { parseLookup, printLookup, splitArgs, parseCall, fmtNum, snap, niceStep } from "./lookup";

describe("lookup expressions", () => {
  it("parses piecewise_linear points", () => {
    expect(parseLookup("piecewise_linear(0 => 1.0, 50 => 0.8, 100 => 0.5)")).toEqual([[0, 1], [50, 0.8], [100, 0.5]]);
    expect(parseLookup("piecewise_linear(-1.5e-3 => -2, .5 => +3)")).toEqual([[-0.0015, -2], [0.5, 3]]);
    expect(parseLookup("piecewise_linear((0 => 1), (1 => 2))")).toEqual([[0, 1], [1, 2]]);
    expect(parseLookup("piecewise_linear(0 => Inf, 1 => -Inf)")).toEqual([[0, Infinity], [1, -Infinity]]);
  });
  it("rejects what isn't a number lookup", () => {
    expect(parseLookup('lookup(sheet, "A1:A5", "B1:B5")')).toBeNull();
    expect(parseLookup("piecewise_linear(a => 1)")).toBeNull();
    expect(parseLookup("piecewise_linear(0 => 1) + 2")).toBeNull();
    expect(parseLookup("")).toBeNull();
  });
  it("prints sorted, short numbers, and round-trips", () => {
    expect(printLookup([[1, 0.5], [0, 1]])).toBe("piecewise_linear(0 => 1, 1 => 0.5)");
    const src = "piecewise_linear(0 => 40, 0.5 => 60, 1 => 72.25, 2 => 1e-7, 4 => Inf)";
    expect(printLookup(parseLookup(src)!)).toBe(src);
    expect(fmtNum(0.1 + 0.2)).toBe("0.3");
  });
  it("splits arguments at top level only", () => {
    expect(splitArgs('a, f(b, c), "x, y", [1, 2]')).toEqual(["a", "f(b, c)", '"x, y"', "[1, 2]"]);
    expect(splitArgs("x, y; init = 0")).toEqual(["x", "y", ";", "init = 0"]);
    expect(parseCall("f(a)(b)")).toBeNull();
    expect(parseCall("f(a, (b))")).toEqual({ fn: "f", args: "a, (b)" });
  });
  it("snaps to nice steps", () => {
    expect(niceStep(100)).toBe(1);
    expect(niceStep(3)).toBe(0.05);
    expect(snap(0.5349, 0.01)).toBe(0.53);
  });
});
