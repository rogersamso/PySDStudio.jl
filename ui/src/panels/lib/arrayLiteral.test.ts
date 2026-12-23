import { describe, expect, it } from "vitest";
import { parseArrayLiteral, printArrayLiteral, shapeGrid } from "./arrayLiteral";

describe("array literals ↔ grids", () => {
  it("vectors", () => {
    expect(parseArrayLiteral("[200, 400]")).toEqual([["200"], ["400"]]);
    expect(printArrayLiteral([["1"], ["2"], ["3"]], true)).toBe("[1, 2, 3]");
    expect(printArrayLiteral(parseArrayLiteral("[1.5, -2, 3e-4]")!, true)).toBe("[1.5, -2, 3e-4]");
  });
  it("matrices", () => {
    expect(parseArrayLiteral("[1 2; 3 4]")).toEqual([["1", "2"], ["3", "4"]]);
    expect(parseArrayLiteral("[1 -2\n3 (4 + 1)]")).toEqual([["1", "-2"], ["3", "(4 + 1)"]]);
    expect(printArrayLiteral([["1", "2"], ["3", "4"], ["5", "6"]], false)).toBe("[1 2; 3 4; 5 6]");
    expect(parseArrayLiteral("[1 2]")).toEqual([["1", "2"]]);
  });
  it("rejects what isn't a plain literal", () => {
    expect(parseArrayLiteral("fill(0, 3)")).toBeNull();
    expect(parseArrayLiteral("[[1, 2], [3]]")).toBeNull();
    expect(parseArrayLiteral("[]")).toEqual([]);
  });
  it("shapes a grid from the dimensions", () => {
    expect(shapeGrid(2, 3, "0")).toEqual([["0", "0", "0"], ["0", "0", "0"]]);
    expect(shapeGrid(3, 1, "0", [["1"], ["2"]])).toEqual([["1"], ["2"], ["0"]]);
  });
});
