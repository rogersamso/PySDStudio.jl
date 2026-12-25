/// <reference types="node" />
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import type { Project, Variable } from "../doc/types";
import {
  allCycles, buildGraph, exprSign, filterVariables, lensMembers, lookupSign, lookupSigns, loopPolarity, loopsThrough, neighbourhood,
  OTHER_LOOPS, OTHER_LOOPS_MAX_VARS, shortestPath, simplePaths, sccs,
} from "./graph";

const fixture = (name: string): Project =>
  JSON.parse(fs.readFileSync(path.join(__dirname, "../../../test/fixtures", name), "utf8"));

const v = (id: string, kind: Variable["kind"], extra: Partial<Variable> = {}): Variable =>
  ({ id, name: id, component: "c", kind, dims: [], unit: "", ...extra });

/** a → b → c → a, plus c → d, and e isolated */
function ring() {
  return buildGraph([
    v("a", "auxiliary", { equation: "c", deps: ["c"] }),
    v("b", "auxiliary", { equation: "a * 2", deps: ["a"] }),
    v("c", "auxiliary", { equation: "1 / b", deps: ["b"] }),
    v("d", "auxiliary", { equation: "c", deps: ["c"] }),
    v("e", "parameter", { value: "1", deps: [] }),
  ]);
}

describe("graph structure", () => {
  it("builds edges from deps and pipes, with stock-flow signs", () => {
    const p = fixture("teacup.project.json");
    const g = buildGraph(p.doc.variables);
    expect([...g.out.get("teacup_temperature")!]).toContain("heat_loss_to_room");
    expect([...g.out.get("heat_loss_to_room")!]).toContain("teacup_temperature");
    expect(g.sign.get("heat_loss_to_room->teacup_temperature")).toBe("-");
    expect(g.sign.get("teacup_temperature->heat_loss_to_room")).toBe("+");
    expect(g.sign.get("room_temperature->heat_loss_to_room")).toBe("-");
    expect(g.sign.get("characteristic_time->heat_loss_to_room")).toBe("-");
  });

  it("neighbourhood: k hops up and down", () => {
    const g = ring();
    expect([...neighbourhood(g, "d", 1, 0)].sort()).toEqual(["c", "d"]);
    expect([...neighbourhood(g, "d", 2, 0)].sort()).toEqual(["b", "c", "d"]);
    expect([...neighbourhood(g, "a", 0, 1)].sort()).toEqual(["a", "b"]);
    expect([...neighbourhood(g, "a", 0, 3)].sort()).toEqual(["a", "b", "c", "d"]);
    expect([...neighbourhood(g, "e", 3, 3)]).toEqual(["e"]);
  });

  it("shortest path and all simple paths", () => {
    const g = ring();
    expect(shortestPath(g, "a", "d")).toEqual(["a", "b", "c", "d"]);
    expect(shortestPath(g, "d", "a")).toBeNull();
    expect(shortestPath(g, "e", "a")).toBeNull();
    expect(simplePaths(g, "b", "d")).toEqual([["b", "c", "d"]]);
    // diamond: two paths, shortest first, capped
    const d = buildGraph([
      v("s", "parameter", { deps: [] }),
      v("x", "auxiliary", { equation: "s", deps: ["s"] }),
      v("y", "auxiliary", { equation: "x", deps: ["x"] }),
      v("t", "auxiliary", { equation: "s + y", deps: ["s", "y"] }),
    ]);
    expect(simplePaths(d, "s", "t")).toEqual([["s", "t"], ["s", "x", "y", "t"]]);
    expect(simplePaths(d, "s", "t", 1)).toEqual([["s", "t"]]);
  });

  it("strongly connected components", () => {
    const comps = sccs(ring()).map((c) => c.sort().join(""));
    expect(comps).toContain("abc");
    expect(comps).toContain("d");
  });
});

describe("feedback loops", () => {
  it("finds the loop through a node, starting at it", () => {
    const g = ring();
    expect(loopsThrough(g, "b")).toEqual([["b", "c", "a"]]);
    expect(loopsThrough(g, "d")).toEqual([]);
  });

  it("teacup: the stock-flow loop is negative", () => {
    const g = buildGraph(fixture("teacup.project.json").doc.variables);
    const loops = loopsThrough(g, "teacup_temperature");
    expect(loops).toEqual([["teacup_temperature", "heat_loss_to_room"]]);
    expect(loopPolarity(g, loops[0])).toBe("-");
  });

  it("Johnson: all elementary cycles of a small graph", () => {
    // two loops sharing a node: a⇄b and b⇄c, plus a→b→c→a
    const g = buildGraph([
      v("a", "auxiliary", { equation: "b + c", deps: ["b", "c"] }),
      v("b", "auxiliary", { equation: "a + c", deps: ["a", "c"] }),
      v("c", "auxiliary", { equation: "b", deps: ["b"] }),
    ]);
    const cycles = allCycles(g).map((c) => c.join(">")).sort();
    // a>b>a, a>b>c>a, b>c>b ; (c>a has no edge a→c, so no a>c>b>a)
    expect(cycles).toEqual(["a>b", "a>b>c", "b>c"]);
    expect(loopsThrough(g, "c").length).toBe(2);
  });

  it("caps the number of loops on a dense graph", () => {
    const n = 9;
    const vars = Array.from({ length: n }, (_, i) => {
      const deps = Array.from({ length: n }, (_, j) => `n${j}`).filter((d) => d !== `n${i}`);
      return v(`n${i}`, "auxiliary", { equation: deps.join(" + "), deps });
    });
    const g = buildGraph(vars);
    expect(allCycles(g, 500).length).toBe(500);
    expect(loopsThrough(g, "n0", 50).length).toBe(50);
  });

  it("finds loops on the synthetic 2,000-variable model quickly", () => {
    const p = fixture("synthetic-2000.project.json");
    const g = buildGraph(p.doc.variables);
    const t0 = performance.now();
    const stock = p.doc.variables.find((x) => x.kind === "stock" && (x.outflows?.length ?? 0) > 0)!;
    const loops = loopsThrough(g, stock.id, 100);
    expect(performance.now() - t0).toBeLessThan(3000);
    for (const l of loops) {
      expect(l[0]).toBe(stock.id);
      for (let i = 0; i < l.length; i++) expect(g.out.get(l[i])!.has(l[(i + 1) % l.length])).toBe(true);
    }
  });
});

describe("link polarity heuristic", () => {
  it.each([
    ["a + b", "a", "+"], ["a - b", "b", "-"], ["a * b / c", "c", "-"], ["-(a - b)", "b", "+"],
    ["(a - b) / c", "a", "+"], ["smooth(a, 3)", "a", "+"], ["smooth(b, a)", "a", "?"],
    ["ifelse(t > 3, a, 2a)", "a", "+"], ["ifelse(a > 3, 1, 2)", "a", "?"], ["a^2", "a", "+"], ["a^-1", "a", "?"], ["a^b", "a", "?"],
    ["b^2 * a", "a", "+"], ["exp(-a)", "a", "-"], ["max(a, 0)", "a", "+"], ["f(a)", "a", "?"],
    ["a(t - 2; init = 0)", "a", "+"], ["sum_over(a[region = At(:north)], age)", "a", "+"],
    ["1 / (1 + a)", "a", "-"], ["b", "a", "?"],
  ])("sign of %s wrt %s is %s", (src, x, s) => {
    expect(exprSign(src as string, x as string)).toBe(s);
  });
});

describe("lens queries", () => {
  const p = fixture("teacup.project.json");
  const vars = new Map(p.doc.variables.map((x) => [x.id, x]));
  const g = buildGraph(p.doc.variables);

  it("neighbourhood lens", () => {
    const m = lensMembers(g, vars, { kind: "neighbourhood", of: "heat_loss_to_room", up: 1, down: 0 });
    expect([...m.ids].sort()).toEqual(["characteristic_time", "heat_loss_to_room", "room_temperature", "teacup_temperature"]);
  });

  it("loop lens: its variables in order; with `others`, the other loops through its first variable too", () => {
    const w = fixture("workforce-import.project.json");
    const wv = new Map(w.doc.variables.map((x) => [x.id, x] as [string, Variable]));
    const wg = buildGraph(wv.values());
    const loops = loopsThrough(wg, "hiring");
    expect(loops.length).toBeGreaterThan(1);
    const one = lensMembers(wg, wv, { kind: "loop", ids: [...loops[0], "gone"] });
    expect(one.loop).toEqual(loops[0]);
    expect(one.focus).toEqual(["hiring"]);
    expect(one.ids.size).toBe(loops[0].length);
    const all = lensMembers(wg, wv, { kind: "loop", ids: loops[0], others: true });
    expect(all.loop).toEqual(loops[0]);
    const expected = new Set(loops.slice(0, OTHER_LOOPS + 1).flat());
    for (const id of all.ids) expect(expected.has(id)).toBe(true);
    expect(all.ids.size).toBeGreaterThan(one.ids.size);
    expect(all.ids.size).toBeLessThanOrEqual(OTHER_LOOPS_MAX_VARS + Math.max(...loops.map((l) => l.length)));
  });

  it("path lens", () => {
    const m = lensMembers(g, vars, { kind: "path", from: "room_temperature", to: "smoothed_loss" });
    expect([...m.ids].sort()).toEqual(["heat_loss_to_room", "room_temperature", "smoothed_loss"]);
  });

  it("filter lens: kind, text, dims, unit", () => {
    expect(filterVariables(p.doc.variables, { kinds: ["parameter"] }).sort()).toEqual(["characteristic_time", "cup_volume", "room_temperature"]);
    expect(filterVariables(p.doc.variables, { text: "temp" }).sort()).toEqual(["room_temperature", "teacup_temperature"]);
    expect(filterVariables(p.doc.variables, { dims: ["cup"] })).toEqual(["cup_volume"]);
    expect(filterVariables(p.doc.variables, { unit: "°F" }).sort()).toEqual(["room_temperature", "teacup_temperature"]);
  });
});

describe("lookups in link signs", () => {
  it("a lookup's direction comes from its points, in x order", () => {
    expect(lookupSign([[0, 0], [1, 2], [2, 2], [3, 5]])).toBe("+");
    expect(lookupSign([[2, 0], [0, 3], [1, 1]])).toBe("-");          // sorted by x first
    expect(lookupSign([[0, 0], [1, 2], [2, 1]])).toBe("?");          // up and down
    expect(lookupSign([[0, 1], [1, 1]])).toBe("?");                  // flat
  });

  it("lookup(x) keeps x's sign when it rises and flips it when it falls; other lookups stay unknown", () => {
    const fns = lookupSigns([
      v("up", "parameter", { value: "piecewise_linear(-1 => 0, 0 => 2.5, 1 => 20, 3 => 25)" }),
      v("down", "lookup", { value: "piecewise_linear(0 => 1, 1 => 0.5)" }),
      v("hump", "lookup", { value: "piecewise_linear(0 => 0, 1 => 1, 2 => 0)" }),
      v("one", "lookup", { value: "piecewise_linear(0 => 1)" }),
      v("plain", "parameter", { value: "3" }),
    ]);
    expect([...fns.keys()].sort()).toEqual(["down", "hump", "up"]);
    expect(exprSign("up(x)", "x", fns)).toBe("+");
    expect(exprSign("up(-x)", "x", fns)).toBe("-");
    expect(exprSign("down(x)", "x", fns)).toBe("-");
    expect(exprSign("2 * down(x / y)", "y", fns)).toBe("+");
    expect(exprSign("hump(x)", "x", fns)).toBe("?");
    expect(exprSign("up(x)", "x")).toBe("?");                       // no lookups known
    expect(exprSign("up(y) + x", "x", fns)).toBe("+");
  });

  it("workforce: the hiring loops get a sign through the effect of pressure on hiring", () => {
    const p = fixture("workforce-import.project.json");
    const g = buildGraph(p.doc.variables);
    const loops = loopsThrough(g, "hiring");
    expect(loops.length).toBeGreaterThan(0);
    expect(loops.map((l) => loopPolarity(g, l))).not.toContain("?");
  });
});
