import { describe, expect, it } from "vitest";
import { commentText, equationKeys, withComment } from "./comments";
import type { Variable } from "../../doc/types";

describe("comments", () => {
  it("shows a comment as plain text", () => {
    expect(commentText("# how fast the water drains")).toBe("how fast the water drains");
    expect(commentText("\n# a\n#\n# b\n")).toBe("a\n\nb");
    expect(commentText("#tight")).toBe("tight");
    expect(commentText("\n\n")).toBe("");
    expect(commentText(undefined)).toBe("");
  });

  it("writes it back with the blank lines around it", () => {
    expect(withComment(undefined, "how fast")).toBe("# how fast");
    expect(withComment("\n# old", "new\n\nsecond")).toBe("\n# new\n#\n# second");
    expect(withComment("# old\n", "new")).toBe("# new\n");
    expect(withComment("\n", "a comment")).toBe("\n# a comment");
    // a comment removed: the blank lines stay, none at all is the editor's spacing
    expect(withComment("\n# old", "")).toBe("\n");
    expect(withComment("# old", "  \n")).toBeUndefined();
    // unchanged text round-trips
    for (const t of ["# a", "\n# a\n# b", "# a\n#\n# b"]) expect(withComment(t, commentText(t))).toBe(t);
  });

  it("keys a variable's equations as the engine does", () => {
    const base = { component: "c", dims: [], unit: "" };
    const stock = { ...base, id: "c.s", name: "s", kind: "stock", initialValue: "1", rate: "x" } as Variable;
    expect(equationKeys(stock, true).map((e) => e.key)).toEqual(["s", "s(t₀)"]);
    const parts = { ...base, id: "p", name: "p", kind: "stock", parts: [{ selector: "r = At(:a)", equation: "1" }] } as Variable;
    expect(equationKeys(parts, false).map((e) => e.key)).toEqual(["p[r = At(:a)]"]);
    const input = { ...base, id: "c.i", name: "i", kind: "auxiliary", input: true, equation: "o.x" } as Variable;
    expect(equationKeys(input, true)).toEqual([{ key: "c.i", label: "its connection" }]);
    const aux = { ...base, id: "a", name: "a", kind: "auxiliary", equation: "1", equationComments: { "a(t₀)": "# old" } } as Variable;
    expect(equationKeys(aux, false).map((e) => e.key)).toEqual(["a", "a(t₀)"]);
    const par = { ...base, id: "k", name: "k", kind: "parameter", value: "1" } as Variable;
    expect(equationKeys(par, false)).toEqual([]);
  });
});
