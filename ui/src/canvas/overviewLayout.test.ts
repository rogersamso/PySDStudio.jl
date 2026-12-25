// The module overview (overviewLayout.ts): links between regions, layers or packing, nested
// modules, the measures; and the overview Auto layout (tidy.ts planOverview).
import { describe, expect, it } from "vitest";
import ELK from "elkjs/lib/elk.bundled.js";
import type { ELK as ElkApi } from "elkjs/lib/elk-api";
import type { Project, Variable } from "../doc/types";
import { fixture } from "../test/fixtures";
import { buildHierarchy, type Hierarchy } from "./hierarchy";
import { computeScene } from "./build";
import { arrangeBoxes, arrangeNested, chooseArrangement, liftEdges, overviewMetrics, regionEdges, wrapLayers, type OBox } from "./overviewLayout";
import { planAutoLayout, planOverview } from "./tidy";
import { planPlacement } from "./autolayout";

const elk = new ELK() as ElkApi;
const v = (id: string, component: string, extra: Partial<Variable> = {}): Variable => ({ id, name: id, component, kind: "auxiliary", dims: [], unit: "", ...extra });

describe("regionEdges / liftEdges", () => {
  it("counts the links and pipes between regions, one entry per ordered pair", () => {
    const vars = new Map([
      v("a", "A"), v("b", "B", { deps: ["a"] }), v("c", "B", { deps: ["a", "b", "zz"] }),
      v("s", "C", { kind: "stock", inflows: ["f"], deps: ["f"] }), v("f", "A", { kind: "flow" }),
    ].map((x) => [x.id, x] as [string, Variable]));
    const e = regionEdges(vars, (id) => vars.get(id)?.component);
    expect(e.sort((x, y) => (x.from + x.to).localeCompare(y.from + y.to))).toEqual([
      { from: "A", to: "B", count: 2 }, { from: "A", to: "C", count: 1 },
    ]);
    // a variable with no region is left out
    expect(regionEdges(vars, (id) => (id === "a" ? undefined : vars.get(id)?.component))).toEqual([{ from: "A", to: "C", count: 1 }]);
  });
  it("lifts leaf links to the siblings they are inside", () => {
    const up = (k: string) => ({ a1: "A", a2: "A", b1: "B" } as Record<string, string>)[k];
    expect(liftEdges([{ from: "a1", to: "b1", count: 2 }, { from: "a2", to: "b1", count: 1 }, { from: "a1", to: "a2", count: 5 }, { from: "x", to: "b1", count: 1 }], up))
      .toEqual([{ from: "A", to: "B", count: 3 }]);
  });
});

describe("chooseArrangement", () => {
  it("layers when enough boxes are linked, packing when few are", () => {
    expect(chooseArrangement(1, [])).toBe("packed");
    expect(chooseArrangement(2, [{ from: "a", to: "b", count: 1 }])).toBe("layered");
    expect(chooseArrangement(2, [])).toBe("packed");
    expect(chooseArrangement(9, [{ from: "a", to: "b", count: 9 }])).toBe("packed");
    const chain = ["a", "b", "c", "d", "e"].map((x, i, xs) => ({ from: x, to: xs[(i + 1) % xs.length], count: 1 }));
    expect(chooseArrangement(5, chain)).toBe("layered");
  });
});

describe("arrangeBoxes", () => {
  const boxes = ["a", "b", "c"].map((key, i) => ({ key, w: 300 + i * 50, h: 200 }));
  it("layered: what feeds the others on their left, the stronger direction of a pair wins", async () => {
    const r = await arrangeBoxes(elk, boxes, [{ from: "c", to: "b", count: 3 }, { from: "b", to: "a", count: 3 }, { from: "a", to: "b", count: 1 }], 100);
    expect(r.how).toBe("layered");
    expect(r.at.get("c")!.x).toBeLessThan(r.at.get("b")!.x);
    expect(r.at.get("b")!.x).toBeLessThan(r.at.get("a")!.x);
    expect(Math.min(...[...r.at.values()].map((q) => q.x))).toBe(0);
  });
  it("packed: no overlaps, gaps kept", async () => {
    const r = await arrangeBoxes(elk, boxes, [], 100);
    expect(r.how).toBe("packed");
    const bs = boxes.map((b) => ({ ...b, ...r.at.get(b.key)! }));
    for (let i = 0; i < bs.length; i++) for (let j = i + 1; j < bs.length; j++) {
      const a = bs[i], b = bs[j];
      expect(a.x + a.w + 99 <= b.x || b.x + b.w + 99 <= a.x || a.y + a.h + 99 <= b.y || b.y + b.h + 99 <= a.y).toBe(true);
    }
    expect(r.w).toBeGreaterThan(0);
  });
  it("one box or none", async () => {
    expect((await arrangeBoxes(elk, [], [], 10)).at.size).toBe(0);
    const one = await arrangeBoxes(elk, [boxes[0]], [], 10);
    expect([one.at.get("a"), one.w, one.h]).toEqual([{ x: 0, y: 0 }, 300, 200]);
  });
  it("a long chain of layers wraps into rows, read like text", async () => {
    const many = Array.from({ length: 12 }, (_, i) => ({ key: `n${String(i).padStart(2, "0")}`, w: 300, h: 200 }));
    const chain = many.slice(1).map((b, i) => ({ from: many[i].key, to: b.key, count: 1 }));
    const r = await arrangeBoxes(elk, many, chain, 100);
    expect(r.w / r.h).toBeLessThan(3);
    expect(r.w / r.h).toBeGreaterThan(0.8);
    // each box after the one before it: further right in its row, or in a row further down
    for (let i = 1; i < many.length; i++) {
      const a = r.at.get(many[i - 1].key)!, b = r.at.get(many[i].key)!;
      expect(b.y > a.y || (b.y === a.y && b.x > a.x)).toBe(true);
    }
  });
  it("wrapLayers: layers kept together, stacked in their order", () => {
    const boxes = [{ key: "a", w: 100, h: 50 }, { key: "b", w: 100, h: 50 }, { key: "c", w: 100, h: 50 }, { key: "d", w: 100, h: 50 }];
    // two layers of one box, then one layer of two
    const at = new Map([["a", { x: 0, y: 0 }], ["b", { x: 200, y: 0 }], ["c", { x: 400, y: 80 }], ["d", { x: 400, y: 0 }]]);
    const r = wrapLayers(at, boxes, 20);
    expect(r.at.get("d")!.x).toBe(r.at.get("c")!.x);
    expect(r.at.get("d")!.y).toBeLessThan(r.at.get("c")!.y);
    expect(r.w).toBeGreaterThan(0);
  });
});

describe("arrangeNested", () => {
  // modules M (leaves m1, m2) and N (leaf n1), plus a top-level leaf t
  const h: Hierarchy = {
    parent: new Map<string, string | undefined>([["group:M", undefined], ["group:N", undefined], ["m1", "group:M"], ["m2", "group:M"], ["n1", "group:N"], ["t", undefined]]),
    depth: new Map([["group:M", 0], ["group:N", 0], ["m1", 1], ["m2", 1], ["n1", 1], ["t", 0]]),
    children: new Map([["group:M", ["m1", "m2"]], ["group:N", ["n1"]]]),
    modules: ["group:M", "group:N"], leaves: ["m1", "m2", "n1", "t"], levels: 2,
  };
  it("modules hold their arranged children; the top arranged by the links lifted to it", async () => {
    const leaves = new Map<string, { x: number; y: number }>(), mods = new Map<string, OBox>();
    const r = await arrangeNested(elk, h, ["group:M", "group:N", "t"], () => true, () => ({ w: 200, h: 100 }),
      (k, x, y) => leaves.set(k, { x, y }), (k, b) => mods.set(k, { key: k, ...b }), (a, b) => a.localeCompare(b),
      [{ from: "n1", to: "m1", count: 2 }, { from: "m1", to: "m2", count: 1 }, { from: "m2", to: "t", count: 1 }]);
    r.place(0, 0);
    expect([...leaves.keys()].sort()).toEqual(["m1", "m2", "n1", "t"]);
    expect([...mods.keys()].sort()).toEqual(["group:M", "group:N"]);
    // N feeds M, which feeds t: left to right; inside M, m1 before m2
    expect(mods.get("group:N")!.x).toBeLessThan(mods.get("group:M")!.x);
    expect(mods.get("group:M")!.x).toBeLessThan(leaves.get("t")!.x);
    expect(leaves.get("m1")!.x).toBeLessThan(leaves.get("m2")!.x);
    const M = mods.get("group:M")!;
    for (const k of ["m1", "m2"]) { const q = leaves.get(k)!; expect(q.x).toBeGreaterThan(M.x); expect(q.y).toBeGreaterThan(M.y); expect(q.x + 200).toBeLessThan(M.x + M.w); }
    expect(r.how.get("")).toBe("layered");
    expect(r.how.get("group:M")).toBe("layered");
  });
});

describe("overviewMetrics", () => {
  const h = buildHierarchy({ doc: { components: [{ id: "a" }, { id: "b" }, { id: "c" }, { id: "d" }] }, layout: { regions: {}, nodes: {} } } as unknown as Project);
  it("overlaps, crossings, length, links against the reading order", () => {
    const boxes = new Map<string, OBox>([
      ["a", { key: "a", x: 0, y: 0, w: 100, h: 100 }], ["b", { key: "b", x: 200, y: 200, w: 100, h: 100 }],
      ["c", { key: "c", x: 200, y: 0, w: 100, h: 100 }], ["d", { key: "d", x: 0, y: 200, w: 100, h: 100 }],
    ]);
    const m = overviewMetrics(h, boxes, [{ from: "a", to: "b", count: 2 }, { from: "c", to: "d", count: 1 }, { from: "c", to: "a", count: 1 }, { from: "d", to: "a", count: 1 }]);
    expect(m.boxes).toBe(4);
    expect(m.overlaps).toBe(0);
    expect(m.crossings).toBe(1);
    expect(m.links).toBe(5);
    // c → a: same row, to the left; d → a: up a row
    expect(m.backward).toBe(2);
    expect(m.length).toBe(Math.round(2 * Math.hypot(200, 200) + Math.hypot(200, 200) + 200 + 200));
    boxes.set("b", { key: "b", x: 50, y: 50, w: 100, h: 100 });
    expect(overviewMetrics(h, boxes, []).overlaps).toBeGreaterThan(0);
  });
});

describe("overview on the fixtures", () => {
  const varsOf = (p: Project) => new Map(p.doc.variables.map((x) => [x.id, x] as [string, Variable]));
  async function opened(name: string): Promise<Project> {
    const p = fixture(name), vars = varsOf(p);
    const plan = await planPlacement(p, vars, {});
    p.layout.nodes = plan.nodes; p.layout.clouds = plan.clouds; p.layout.regions = plan.regions as Project["layout"]["regions"];
    return p;
  }
  it("components: opened without positions, its regions arranged inside their module without overlaps", async () => {
    const p = await opened("components");
    const h = buildHierarchy(p);
    expect(Object.keys(p.layout.regions).sort()).toEqual(["factory", "group:Supply chain", "retailer", "wholesaler"]);
    const boxes = new Map(Object.entries(p.layout.regions).map(([key, r]) => [key, { key, ...r }]));
    expect(overviewMetrics(h, boxes, []).overlaps).toBe(0);
  });

  it("the overview Auto layout moves regions with what's inside them, never lays them out", async () => {
    const p = await opened("components"), vars = varsOf(p);
    // shuffle the regions: put the factory far away
    const f = p.layout.regions.factory;
    const dx = 5000;
    p.layout.regions.factory = { ...f, x: f.x + dx };
    for (const x of p.doc.variables) if (x.component === "factory" && p.layout.nodes[x.id]) p.layout.nodes[x.id] = { ...p.layout.nodes[x.id], x: p.layout.nodes[x.id].x + dx };
    const flows = new Set(p.doc.variables.filter((x) => x.component === "factory" && x.kind === "flow").map((x) => x.id));
    for (const [k, c] of Object.entries(p.layout.clouds)) if (flows.has(k.slice(0, k.lastIndexOf(":")))) p.layout.clouds[k] = { ...c, x: c.x + dx };
    const sc = computeScene(p, vars, (id) => p.layout.nodes[id] ?? (id.startsWith("cloud:") ? p.layout.clouds[id.slice(6)] : undefined));
    const set = (await planOverview(p, vars, sc))!;
    expect(Object.keys(set.regions!).sort()).toEqual(["factory", "group:Supply chain", "retailer", "wholesaler"]);
    // the factory came back near the others; its variables moved by the same amount as its box
    const nf = set.regions!.factory!;
    expect(nf.x).toBeLessThan(f.x + dx);
    const moved = nf.x - (f.x + dx);
    let n = 0;
    for (const x of p.doc.variables) {
      if (x.component !== "factory" || !set.nodes![x.id]) continue;
      expect(set.nodes![x.id]!.x - p.layout.nodes[x.id].x).toBe(moved);
      n++;
    }
    expect(n).toBeGreaterThan(3);
    // clouds move with their flow's region
    const regionOfCloud = (k: string) => p.doc.variables.find((x) => x.id === k.slice(0, k.lastIndexOf(":")))!.component;
    for (const [k, c] of Object.entries(set.clouds!)) expect(c!.x - p.layout.clouds[k].x).toBe(set.regions![regionOfCloud(k)]!.x - p.layout.regions[regionOfCloud(k)].x);
    // the same through planAutoLayout
    expect(await planAutoLayout(p, vars, { overview: true }, sc)).toEqual(set);
  });

  it("one region: nothing to arrange", async () => {
    const p = fixture("teacup"), vars = varsOf(p);
    const sc = computeScene(p, vars, (id) => p.layout.nodes[id]);
    expect(await planOverview(p, vars, sc)).toBeNull();
  });
});
