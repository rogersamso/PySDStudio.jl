/// <reference types="node" />
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import type { Project } from "../doc/types";
import { buildHierarchy, cardOf, descendants, zoomLevel } from "./hierarchy";
import { SceneBuilder, bundleCounts, bundleEnds, computeScene } from "./build";
import { planModules, planPlacement } from "./autolayout";
import { filterVariables } from "../lenses/graph";

const fixture = (name: string): Project =>
  JSON.parse(fs.readFileSync(path.join(__dirname, "../../../test/fixtures", name), "utf8"));
const varsOf = (p: Project) => new Map(p.doc.variables.map((v) => [v.id, v]));

describe("hierarchy", () => {
  const p = fixture("modules-2000.project.json");
  const h = buildHierarchy(p);

  it("modules, submodules and component depths", () => {
    expect(h.modules.filter((m) => !h.parent.get(m))).toHaveLength(8);
    expect(h.modules).toHaveLength(28);
    expect(h.parent.get("group:Energy/Supply")).toBe("group:Energy");
    expect(h.parent.get("energy_supply_1")).toBe("group:Energy/Supply");
    expect(h.depth.get("energy_supply_1")).toBe(2);
    expect(h.levels).toBe(3);
    expect(descendants(h, "group:Energy").size).toBe(3 + 12);
  });

  it("cards and zoom levels", () => {
    expect(cardOf(h, "energy_supply_1", 0)).toBe("group:Energy");
    expect(cardOf(h, "energy_supply_1", 1)).toBe("group:Energy/Supply");
    expect(cardOf(h, "energy_supply_1", 2)).toBe("energy_supply_1");
    expect(zoomLevel(1, 3)).toBeNull();
    expect(zoomLevel(0.4, 3)).toBe(2);
    expect(zoomLevel(0.15, 3)).toBe(1);
    expect(zoomLevel(0.03, 3)).toBe(0);
    expect(zoomLevel(0.03, 1)).toBe(0);                 // no modules: component cards
  });

  it("a model without groups has one card level", () => {
    expect(buildHierarchy(fixture("teacup.project.json")).levels).toBe(1);
  });

  it("fresh layout packs modules as nested, non-overlapping islands", async () => {
    const plan = await planPlacement(p, varsOf(p), {});
    expect(Object.keys(plan.nodes)).toHaveLength(2000);
    const q: Project = { ...p, layout: { ...p.layout, nodes: plan.nodes, clouds: plan.clouds, regions: plan.regions } };
    const sc = computeScene(q, varsOf(q), (id) => q.layout.nodes[id]);
    const tops = sc.hier.modules.filter((m) => !sc.hier.parent.get(m)).map((m) => sc.regionBoxes.get(m)!);
    for (let i = 0; i < tops.length; i++) for (let j = i + 1; j < tops.length; j++) {
      const a = tops[i], b = tops[j];
      expect(a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h).toBe(false);
    }
    // each component inside its module's box
    const inside = (k: string, m: string) => { const a = sc.regionBoxes.get(k)!, b = sc.regionBoxes.get(m)!; return a.x >= b.x && a.y >= b.y && a.x + a.w <= b.x + b.w && a.y + a.h <= b.y + b.h; };
    expect(inside("energy_supply_1", "group:Energy/Supply")).toBe(true);
    expect(inside("group:Energy/Supply", "group:Energy")).toBe(true);
    // collapsed at level 0: 8 module cards and aggregated links between modules
    const r = new SceneBuilder().build({ project: q, vars: varsOf(q), pos: (id) => q.layout.nodes[id] ?? q.layout.clouds[id.slice(6)], selection: new Set(), level: 0, withRegions: true });
    expect(r.nodes.filter((n) => n.type === "region" && n.data.collapsed)).toHaveLength(8);
    expect(r.edges.every((e) => e.type === "agg" && e.source.startsWith("region:group:") && e.target.startsWith("region:group:"))).toBe(true);
    // level 1: module islands + submodule cards
    const r1 = new SceneBuilder().build({ project: q, vars: varsOf(q), pos: (id) => q.layout.nodes[id], selection: new Set(), level: 1, withRegions: true });
    expect(r1.nodes.filter((n) => n.type === "region" && n.data.collapsed)).toHaveLength(20);
    expect(r1.nodes.filter((n) => n.type === "region" && !n.data.collapsed)).toHaveLength(8);
    // one card link per pair of cards, both directions together
    const pairs = r.edges.map((e) => [e.source, e.target].sort().join(" "));
    expect(new Set(pairs).size).toBe(pairs.length);
    // intermediate zoom: every region open, the links between them bundled per pair of top modules
    const pos = (id: string) => q.layout.nodes[id] ?? q.layout.clouds[id.slice(6)];
    const plain = new SceneBuilder().build({ project: q, vars: varsOf(q), pos, selection: new Set(), level: null, withRegions: true });
    const bundled = new SceneBuilder().build({ project: q, vars: varsOf(q), pos, selection: new Set(), level: null, withRegions: true, bundle: true });
    const cross = plain.edges.filter((e) => e.type === "link" && e.data!.cross);
    const bundles = bundled.edges.filter((e) => e.id.startsWith("bundle:"));
    expect(cross.length).toBeGreaterThan(bundles.length);
    expect(bundled.edges.filter((e) => e.type === "link" && e.data!.cross)).toHaveLength(0);
    expect(bundles.reduce((n, e) => n + (e.data as { count: number }).count, 0)).toBe(cross.length);
    expect(bundles.every((e) => (e.data as { bundle?: boolean }).bundle)).toBe(true);
    // a selected variable keeps its own links
    const sel = cross[0].source;
    const withSel = new SceneBuilder().build({ project: q, vars: varsOf(q), pos, selection: new Set([sel]), level: null, withRegions: true, bundle: true });
    expect(withSel.edges.some((e) => e.type === "link" && e.source === sel && e.data!.cross)).toBe(true);
  }, 60000);
});

describe("bundled links", () => {
  const h = buildHierarchy(fixture("modules-2000.project.json"));
  it("bundleEnds: the two sides just under the innermost module holding both", () => {
    expect(bundleEnds(h, "energy_supply_1", "energy_supply_2")).toEqual(["energy_supply_1", "energy_supply_2"]);
    expect(bundleEnds(h, "energy_supply_1", "energy_demand_1")).toEqual(["group:Energy/Supply", "group:Energy/Demand"]);
    expect(bundleEnds(h, "energy_supply_1", "climate_temperature_1")).toEqual(["group:Energy", "group:Climate"]);
    expect(bundleEnds(h, "energy_supply_1", "energy_supply_1")).toBeNull();
    expect(bundleEnds(h, "energy_supply_1", "group:Energy")).toBeNull();
  });
  it("bundleCounts: one per pair, the links the other way counted apart", () => {
    const m = bundleCounts([["a", "b"], ["b", "a"], ["a", "b"], ["c", "a"]]);
    expect([...m.values()]).toEqual([{ a: "a", b: "b", count: 3, back: 1 }, { a: "a", b: "c", count: 1, back: 1 }]);
  });
});

describe("module regions for newly grouped components", () => {
  it("creates the module around its children, gathering them when it would overlap others", () => {
    const p = fixture("synthetic-2000.project.json");
    // a laid-out model: regions in a row; then two far-apart components join one module
    let x = 0;
    for (const c of p.doc.components) { p.layout.regions[c.id] = { x, y: 0, w: 400, h: 300, title: c.title ?? c.id }; x += 500; }
    for (const v of p.doc.variables) { const r = p.layout.regions[v.component]; p.layout.nodes[v.id] = { x: r.x + 200, y: 150 }; }
    p.doc.components[0].group = "Pair";
    p.doc.components[5].group = "Pair";
    const set = planModules(p, varsOf(p), {})!;
    const m = set.regions!["group:Pair"]!;
    expect(m).toBeTruthy();
    // gathered to the nearest free space: it overlaps no other region, both children inside
    for (const c of p.doc.components.slice(1)) {
      if (c.group) continue;
      const r = p.layout.regions[c.id];
      expect(m.x < r.x + r.w && r.x < m.x + m.w && m.y < r.y + r.h && r.y < m.y + m.h).toBe(false);
    }
    for (const k of [p.doc.components[0].id, p.doc.components[5].id]) {
      const r = set.regions![k]!;
      expect(r.parent).toBe("group:Pair");
      expect(r.x >= m.x && r.x + r.w <= m.x + m.w).toBe(true);
    }
    // nothing else moved
    expect(set.regions![p.doc.components[1].id]).toBeUndefined();
  });

  it("a module whose children are already together is drawn where they are", () => {
    const p = fixture("synthetic-2000.project.json");
    let x = 0;
    for (const c of p.doc.components) { p.layout.regions[c.id] = { x, y: 0, w: 400, h: 300, title: c.title ?? c.id }; x += 600; }
    for (const v of p.doc.variables) { const r = p.layout.regions[v.component]; p.layout.nodes[v.id] = { x: r.x + 200, y: 150 }; }
    p.doc.components[0].group = "Solo";
    const set = planModules(p, varsOf(p), {})!;
    const m = set.regions!["group:Solo"]!;
    expect(m.x).toBeLessThan(0);
    expect(set.regions![p.doc.components[0].id]!.parent).toBe("group:Solo");
  });
});

describe("lens filter by module", () => {
  it("matches components in a module and its submodules", () => {
    const p = fixture("modules-2000.project.json");
    const g = new Map(p.doc.components.map((c) => [c.id, c.group]));
    const ids = filterVariables(p.doc.variables, { components: ["group:Energy"], kinds: ["stock"] }, undefined, (v) => g.get(v.component));
    expect(ids).toHaveLength(24);
    expect(filterVariables(p.doc.variables, { components: ["group:Energy/Supply"], kinds: ["stock"] }, undefined, (v) => g.get(v.component))).toHaveLength(8);
  });
});

describe("real components: ports and connections", () => {
  it("inputs left, outputs right, connections between ports instead of links", async () => {
    const p = fixture("components.project.json");
    const plan = await planPlacement(p, varsOf(p), {});
    const q: Project = { ...p, layout: { ...p.layout, nodes: plan.nodes, clouds: plan.clouds, regions: plan.regions } };
    const r = new SceneBuilder().build({ project: q, vars: varsOf(q), pos: (id) => q.layout.nodes[id] ?? q.layout.clouds[id.slice(6)], selection: new Set(), level: null, withRegions: true });
    const retailer = r.nodes.find((n) => n.id === "region:retailer")!;
    expect(retailer.type === "region" && retailer.data.inputs).toBe("retailer.orders_in|retailer.shipments_in");
    expect(retailer.type === "region" && retailer.data.outputs).toBe("retailer.orders_out|retailer.shipments_out");
    const ports = r.edges.filter((e) => e.type === "port");
    expect(ports.map((e) => e.id).sort()).toEqual([
      "port:factory.shipments_out->wholesaler.shipments_in", "port:retailer.orders_out->wholesaler.orders_in",
      "port:wholesaler.orders_out->factory.orders_in", "port:wholesaler.shipments_out->retailer.shipments_in",
    ]);
    expect(r.edges.some((e) => e.id === "link:retailer.orders_out->wholesaler.orders_in")).toBe(false);
  }, 30000);
});
