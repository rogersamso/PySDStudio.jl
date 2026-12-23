import { describe, expect, it } from "vitest";
import { parseExcel, printExcel } from "./excel";

describe("Excel and data forms", () => {
  it("round-trips every form", () => {
    for (const s of [
      'constant(scenario, "B2:B5")', 'constant(scenario, "B2:C5"; transpose = true)', 'lookup(scenario, "A10:A20", "B10:B20")',
      'data(scenario, "year", "demand")', 'data(scenario, "A", "B"; method = :hold_backward)', "data(parents, :price)",
      "data(parents, :price; method = :raw)",
    ]) expect(printExcel(parseExcel(s)!)).toBe(s);
  });
  it("normalises the default method away", () => {
    expect(printExcel(parseExcel('data(s, "A", "B"; method = :interpolate)')!)).toBe('data(s, "A", "B")');
  });
  it("rejects other expressions", () => {
    expect(parseExcel("piecewise_linear(0 => 1)")).toBeNull();
    expect(parseExcel("constant(s, cells)")).toBeNull();
  });
});
