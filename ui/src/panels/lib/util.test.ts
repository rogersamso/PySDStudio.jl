import { describe, expect, it } from "vitest";
import { isIdentifier, parseNum, parseElements, countDiagnostics } from "./util";
import { TEMPLATES, templatePlain } from "./templates";

describe("helpers", () => {
  it("identifiers", () => {
    expect(isIdentifier("teacup_temperature")).toBe(true);
    expect(isIdentifier("τ₀")).toBe(true);
    expect(isIdentifier("1x")).toBe(false);
    expect(isIdentifier("a.b")).toBe(false);
  });
  it("numbers", () => {
    expect(parseNum("")).toBeNull();
    expect(parseNum("-Inf")).toBe(-Infinity);
    expect(parseNum("2.5e3")).toBe(2500);
    expect(parseNum("abc")).toBeUndefined();
  });
  it("elements", () => expect(parseElements(":a, b  c")).toEqual(["a", "b", "c"]));
  it("diagnostic counts", () => {
    expect(countDiagnostics([{ diagnostics: [{ severity: "error" }, { severity: "warning" }] }, {}], [{ severity: "error" }]))
      .toEqual({ errors: 2, warnings: 1 });
  });
  it("templates have unique labels and named fields only", () => {
    expect(new Set(TEMPLATES.map((t) => t.label)).size).toBe(TEMPLATES.length);
    for (const t of TEMPLATES) expect(t.snippet).not.toMatch(/\$\{\d/);
    expect(templatePlain(TEMPLATES.find((t) => t.label === "fixed delay x(t - τ)")!)).toBe("x(t - τ; init = x0)");
  });
});
