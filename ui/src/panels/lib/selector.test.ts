import { describe, expect, it } from "vitest";
import { parseSelector, printSelector } from "./selector";

describe("part selectors", () => {
  it("builds At / Not(At) / several elements / several dims", () => {
    expect(printSelector([{ dim: "region", elements: ["north"], not: false }])).toBe("region = At(:north)");
    expect(printSelector([{ dim: "region", elements: ["north"], not: true }])).toBe("region = Not(At(:north))");
    expect(printSelector([{ dim: "region", elements: ["a", "b"], not: false }, { dim: "tech", elements: ["solar"], not: true }]))
      .toBe("region = At([:a, :b]), tech = Not(At(:solar))");
    expect(printSelector([{ dim: "region", elements: [], not: false }])).toBe("");
  });
  it("parses what it prints", () => {
    for (const s of ["region = At(:north)", "region = Not(At(:north))", "region = At([:a, :b]), tech = Not(At(:solar))"]) {
      expect(printSelector(parseSelector(s)!)).toBe(s);
    }
    expect(parseSelector("region=At( :north )")).toEqual([{ dim: "region", elements: ["north"], not: false }]);
    expect(parseSelector("")).toEqual([]);
  });
  it("returns null for forms it doesn't know (edited as text)", () => {
    expect(parseSelector("region = 1:2")).toBeNull();
    expect(parseSelector("region = Not(At(:north)")).toBeNull();
    expect(parseSelector("region = Between(:a, :b)")).toBeNull();
  });
});
