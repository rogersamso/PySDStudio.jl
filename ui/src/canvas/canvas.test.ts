/// <reference types="node" />
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import type { Project, Variable } from "../doc/types";
import { autoName, flowEnds, infoLinksInto, isIdentifier, newVariable, regionKeys, regionTitle, variableId } from "./model";
import { bendFromPoint, clipToRect, linkGeometry, nodeSize, pipeRoute } from "./geometry";
import { SceneBuilder } from "./build";
import { freeSpotNear, planPlacement } from "./autolayout";
import { searchVariables } from "./SearchBox";

const fixture = (name: string): Project =>
  JSON.parse(fs.readFileSync(path.join(__dirname, "../../../test/fixtures", name), "utf8"));
const varsOf = (p: Project) => new Map(p.doc.variables.map((v) => [v.id, v]));

describe("model helpers", () => {
  const p = fixture("teacup.project.json");
  const vars = varsOf(p);

  it("flow ends: source stock, sink cloud", () => {
    expect(flowEnds(vars.values()).get("heat_loss_to_room")).toEqual({ source: "teacup_temperature", sink: null });
  });

  it("info links skip a stock's own pipes", () => {
    const stock = { ...vars.get("teacup_temperature")!, deps: ["heat_loss_to_room"] };
    expect(infoLinksInto(stock, vars)).toEqual([]);
    expect(infoLinksInto(vars.get("heat_loss_to_room")!, vars).map((l) => l.from).sort())
      .toEqual(["characteristic_time", "room_temperature", "teacup_temperature"]);
  });

  it("auto names and ids", () => {
    const c = p.doc.components[0];
    expect(autoName("stock", c, new Set(["stock_1"]))).toBe("stock_2");
    expect(variableId("x", { id: "e", name: "energy", metadata: {} })).toBe("energy.x");
    expect(newVariable("stock", "s", c)).toMatchObject({ kind: "stock", initialValue: "0", inflows: [], outflows: [] });
    expect(newVariable("initial", "i", c)).toMatchObject({ kind: "initial", equation: "0" });
    // data: the first input sheet when the model has one, else a series of points
    expect(newVariable("data", "d", c).value).toBe("piecewise_linear(0 => 0, 10 => 1)");
    expect(newVariable("data", "d", c, [{ name: "scenario", file: "in.xlsx", sheet: "S" }]).value).toBe('data(scenario, "A", "B")');
    expect(isIdentifier("stock_1")).toBe(true);
    expect(isIdentifier("1x")).toBe(false);
    expect(isIdentifier("café_ñ")).toBe(true);
  });

  it("regions: components and views", () => {
    expect(regionKeys(fixture("arrays.project.json"))).toEqual(expect.arrayContaining(["model", "view:Population", "view:Policies"]));
  });

  it("region titles: a new model's one unnamed component shows the model's name", () => {
    const p = fixture("arrays.project.json");
    const blank = (id: string): Project => ({ ...p, name: "teacup", layout: { ...p.layout, regions: {} },
      doc: { ...p.doc, components: [{ id, name: null, metadata: {} } as unknown as Project["doc"]["components"][number]] } });
    expect(regionTitle(blank("equations"), "equations")).toBe("teacup");
    expect(regionTitle(blank("equations_view"), "equations_view")).toBe("teacup");
    expect(regionTitle(blank("population_view"), "population_view")).toBe("population_view");
  });
});

describe("geometry", () => {
  it("clips a ray to a box", () => {
    expect(clipToRect({ x: 0, y: 0, w: 100, h: 40 }, { x: 200, y: 0 })).toEqual({ x: 50, y: 0 });
    expect(clipToRect({ x: 0, y: 0, w: 100, h: 40 }, { x: 0, y: -90 })).toEqual({ x: 0, y: -20 });
  });

  it("routes a straight pipe between level ends", () => {
    const r = pipeRoute({ x: 0, y: 0, w: 100, h: 50 }, { x: 200, y: 0 }, { x: 400, y: 0, w: 100, h: 50 });
    expect(r).toEqual([{ x: 50, y: 0 }, { x: 350, y: 0 }]);
  });

  it("routes an orthogonal pipe around a valve off the line", () => {
    const r = pipeRoute({ x: 0, y: 0, w: 100, h: 50 }, { x: 200, y: 100 }, { x: 400, y: 200, w: 100, h: 50 });
    for (let i = 0; i + 1 < r.length; i++) expect(r[i].x === r[i + 1].x || r[i].y === r[i + 1].y).toBe(true);
    expect(r[0]).toEqual({ x: 50, y: 0 });
    expect(r[r.length - 1]).toEqual({ x: 350, y: 200 });
  });

  it("keeps a saved route while it fits", () => {
    const saved = [{ x: 50, y: 10 }, { x: 120, y: 10 }, { x: 120, y: 60 }, { x: 350, y: 60 }];
    expect(pipeRoute({ x: 0, y: 0, w: 100, h: 50 }, { x: 200, y: 60 }, { x: 400, y: 60, w: 100, h: 50 }, saved)).toBe(saved);
  });

  it("bend from a point inverts the link geometry", () => {
    const a = { x: 0, y: 0, w: 20, h: 20 }, b = { x: 300, y: 100, w: 20, h: 20 };
    for (const bend of [-0.6, 0, 0.3]) {
      const g = linkGeometry(a, b, bend);
      expect(bendFromPoint(a, b, g.handle)).toBeCloseTo(bend, 6);
    }
  });

  it("stocks grow to fit their names", () => {
    const v = { id: "a_very_long_stock_name", name: "a_very_long_stock_name", kind: "stock" } as Variable;
    expect(nodeSize(v, { w: 60 }).w).toBeGreaterThan(120);
  });
});

describe("scene builder", () => {
  it("teacup: nodes, cloud, pipe, links, region", () => {
    const p = fixture("teacup.project.json");
    const b = new SceneBuilder();
    const opts = {
      project: p, vars: varsOf(p), pos: (id: string) => (id.startsWith("cloud:") ? p.layout.clouds[id.slice(6)] : p.layout.nodes[id]),
      selection: new Set<string>(), level: null, withRegions: true,
    };
    const r = b.build(opts);
    const types = r.nodes.map((n) => n.type).sort();
    expect(types.filter((t) => t === "region")).toHaveLength(1);
    expect(types.filter((t) => t === "cloud")).toHaveLength(1);
    expect(r.nodes.filter((n) => n.type !== "region" && n.type !== "cloud")).toHaveLength(7);
    expect(r.edges.filter((e) => e.type === "pipe").map((e) => [e.source, e.target]))
      .toEqual([["teacup_temperature", "cloud:heat_loss_to_room:sink"]]);
    expect(r.edges.filter((e) => e.type === "link")).toHaveLength(4);
    // rebuilding unchanged reuses every object; selecting one node replaces only it
    const r2 = b.build(opts);
    expect(r2.nodes.every((n, i) => n === r.nodes[i])).toBe(true);
    const r3 = b.build({ ...opts, selection: new Set(["room_temperature"]) });
    expect(r3.nodes.filter((n, i) => n !== r2.nodes[i]).map((n) => n.id)).toEqual(["room_temperature"]);
  });

  it("collapsed: region cards and aggregated links", () => {
    const p = fixture("arrays.project.json");
    const b = new SceneBuilder();
    const r = b.build({
      project: p, vars: varsOf(p), pos: (id) => p.layout.nodes[id] ?? (id.startsWith("cloud:") ? p.layout.clouds[id.slice(6)] : undefined),
      selection: new Set(), level: 0, withRegions: true,
    });
    expect(r.nodes.every((n) => n.type === "region")).toBe(true);
    expect(r.edges.length).toBeGreaterThan(0);
    expect(r.edges.every((e) => e.type === "agg" && (e.data as { count: number }).count > 0)).toBe(true);
  });
});

describe("auto-layout", () => {
  it("lays out a model with no positions: every variable placed, regions in a grid", async () => {
    const p = fixture("synthetic-2000.project.json");
    // three components are enough here
    const keep = new Set(p.doc.components.slice(0, 3).map((c) => c.id));
    p.doc.components = p.doc.components.filter((c) => keep.has(c.id));
    p.doc.variables = p.doc.variables.filter((v) => keep.has(v.component));
    const ids = new Set(p.doc.variables.map((v) => v.id));
    for (const v of p.doc.variables) v.deps = v.deps?.filter((d) => ids.has(d));
    const plan = await planPlacement(p, varsOf(p), {});
    expect(Object.keys(plan.nodes)).toHaveLength(p.doc.variables.length);
    const boxes = Object.values(plan.regions);
    expect(boxes).toHaveLength(3);
    for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i], b = boxes[j];
      const overlap = a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
      expect(overlap).toBe(false);
    }
  }, 30000);

  it("places a few new variables near their dependencies without moving others", async () => {
    const p = fixture("teacup.project.json");
    const c = p.doc.components[0];
    const nv = { ...newVariable("auxiliary", "new_aux", c), equation: "room_temperature * 2", deps: ["room_temperature"] };
    p.doc.variables.push(nv);
    const before = JSON.stringify(p.layout.nodes);
    const plan = await planPlacement(p, varsOf(p), {});
    expect(Object.keys(plan.nodes)).toEqual(["new_aux"]);
    const q = plan.nodes.new_aux, r = p.layout.nodes.room_temperature;
    expect(Math.hypot(q.x - r.x, q.y - r.y)).toBeLessThan(250);
    expect(JSON.stringify(p.layout.nodes)).toBe(before);
  });

  it("free spot search avoids overlaps", () => {
    const others = [{ x: 0, y: 0, w: 100, h: 30 }];
    const q = freeSpotNear({ x: 0, y: 0 }, { w: 100, h: 30 }, others);
    expect(Math.abs(q.x) >= 114 || Math.abs(q.y) >= 44).toBe(true);
  });
});

describe("search", () => {
  it("ranks exact and prefix matches first", () => {
    const p = fixture("teacup.project.json");
    expect(searchVariables(p.doc.variables, "room")[0].id).toBe("room_temperature");
    expect(searchVariables(p.doc.variables, "temperature").map((v) => v.id)).toEqual(["room_temperature", "teacup_temperature"]);
    expect(searchVariables(p.doc.variables, "Heat Loss").map((v) => v.id)).toEqual(["heat_loss_to_room"]);
  });
});
