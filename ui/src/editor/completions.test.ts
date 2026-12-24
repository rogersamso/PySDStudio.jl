// Completion sources: variables in scope (by name in their own component, by id elsewhere),
// functions, dimensions, elements inside At(…), units inside u"…", LaTeX escapes.
import { beforeEach, describe, expect, it } from "vitest";
import { EditorState } from "@codemirror/state";
import { CompletionContext, type CompletionResult } from "@codemirror/autocomplete";
import { equationCompletions, refName } from "./completions";
import { useFunctions } from "./functions";
import { seed, v } from "../test/fixtures";

function complete(text: string, scope = {}, explicit = false): CompletionResult | null {
  const state = EditorState.create({ doc: text });
  return equationCompletions(() => scope)(new CompletionContext(state, text.length, explicit)) as CompletionResult | null;
}
const labels = (r: CompletionResult | null) => (r?.options ?? []).map((o) => o.label);

beforeEach(() => {
  seed("features");
  useFunctions.setState({ list: [{ name: "smooth", signature: "smooth(x, τ)", doc: "first-order", aka: "SMOOTH", category: "memory" }, { name: "ifelse", signature: "ifelse(c, a, b)", doc: "ifelse(c, a, b)", category: "logic" }] as never, loaded: true });
});

describe("refName", () => {
  it("writes a variable by name in its own component, by id elsewhere", () => {
    expect(refName(v("retailer.inventory"), "retailer_c")).toBe("inventory");
    expect(refName(v("retailer.inventory"), "main")).toBe("retailer.inventory");
    expect(refName(v("population"))).toBe("population");
  });
});

describe("equationCompletions", () => {
  it("words: variables (not itself), functions, dimensions, keywords and ASCII aliases", () => {
    const r = complete("pop", { component: "main", varId: "births" });
    const ls = labels(r);
    expect(r!.from).toBe(0);
    expect(ls).toContain("population");
    expect(ls).toContain("retailer.inventory");
    expect(ls).not.toContain("births");
    expect(ls).toContain("smooth");
    expect(ls).toContain("region");
    expect(ls).toContain("t₀");
    expect(ls).toContain("t0");
    const pop = r!.options.find((o) => o.label === "population")!;
    expect(pop.detail).toBe("stock [person] [region]");
    expect(pop.info).toBe("Population");
    const sm = r!.options.find((o) => o.label === "smooth")!;
    expect(sm.info).toBe("first-order\naka SMOOTH");
    expect(r!.options.find((o) => o.label === "ifelse")!.info).toBeUndefined();
  });

  it("in another component, its own variables by name", () => {
    expect(labels(complete("inv", { component: "retailer_c" }))).toContain("inventory");
  });

  it("nothing inside a string or without a word (unless asked)", () => {
    expect(complete('"pop')).toBeNull();
    expect(complete("1 + ")).toBeNull();
    expect(labels(complete("1 + ", {}, true))).toContain("population");
  });

  it("elements inside At(…): of the named dimension, or of the variable's own dims", () => {
    expect(labels(complete("population[region = At(:"))).toEqual([":north", ":south", ":east"]);
    expect(labels(complete("x[At(:", { varId: "cost" }))).toEqual([":north", ":south", ":east", ":solar", ":wind"]);
    expect(labels(complete("x[At(:s"))).toContain(":solar");
    expect(complete("x[nope = At(:")).toBeNull();
  });

  it("units inside u\"…\", with the model's own units", () => {
    const r = complete('3u"per');
    expect(labels(r).some((l) => l.startsWith("person"))).toBe(true);
    expect(r!.from).toBe(3);                     // just after u"
    expect(labels(complete('3u"m/s'))).toContain("s");
  });

  it("LaTeX escapes", () => {
    const r = complete("\\Del");
    expect(labels(r)).toContain("\\Delta");
    expect(r!.options[0].apply).toBe("Δ");
    expect(labels(complete("\\zzz")).some((l) => l.startsWith("\\"))).toBe(false);   // no escape: plain words
  });
});
