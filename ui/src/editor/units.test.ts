import { describe, expect, it } from "vitest";
import { completeUnit, unitTokenAt } from "./units";
import { completeLatex, latexTokenAt } from "./unicode";

describe("unit completion", () => {
  it("finds the token being typed after an operator", () => {
    expect(unitTokenAt("kg/y")).toEqual({ from: 3, word: "y" });
    expect(unitTokenAt("°F/min")).toEqual({ from: 3, word: "min" });
    expect(unitTokenAt("m^2*k", 5)).toEqual({ from: 4, word: "k" });
    expect(unitTokenAt("")).toEqual({ from: 0, word: "" });
  });
  it("prefix matches come first, custom units before common ones", () => {
    const r = completeUnit("m", [{ symbol: "meal", label: "Meal" }]).map((u) => u.symbol);
    expect(r[0]).toBe("meal");
    expect(r).toContain("minute");
    expect(r.indexOf("m")).toBeLessThan(r.indexOf("km"));
    expect(completeUnit("year").map((u) => u.symbol)).toContain("yr");    // by label
    expect(completeUnit("°").map((u) => u.symbol).slice(0, 3)).toEqual(["°C", "°F", "°"]);
    // PySD.jl's own units, which system dynamics models use a lot
    for (const u of ["people", "dollar", "month"]) expect(completeUnit(u)[0].symbol).toBe(u);
  });
});

describe("unicode helpers", () => {
  it("LaTeX-style escapes", () => {
    expect(latexTokenAt("x + \\Del")).toEqual({ from: 4, word: "\\Del" });
    expect(latexTokenAt("x(t\\_0", 6)).toEqual({ from: 3, word: "\\_0" });
    expect(latexTokenAt("abc")).toBeNull();
    expect(completeLatex("\\Delta")[0]).toEqual({ name: "\\Delta", char: "Δ" });
    expect(completeLatex("\\_").map((x) => x.char)).toContain("₀");
  });
});
