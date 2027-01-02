/// <reference types="node" />
// The graph build: parameters shown, faded or hidden; links through via points; pipes editable on the map.
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import type { Project } from "../doc/types";
import { SceneBuilder, type BuildOptions } from "./build";
import type { LinkData, PipeData } from "./edges";
import type { ParamView } from "./params";

const fixture = (name: string): Project =>
  JSON.parse(fs.readFileSync(path.join(__dirname, "../../../test/fixtures", name), "utf8"));

function build(p: Project, more: Partial<BuildOptions> = {}) {
  return new SceneBuilder().build({
    project: p, vars: new Map(p.doc.variables.map((v) => [v.id, v])),
    pos: (id) => (id.startsWith("cloud:") ? p.layout.clouds[id.slice(6)] : p.layout.nodes[id]),
    selection: new Set<string>(), level: null, withRegions: true, ...more,
  });
}
const ids = (r: ReturnType<typeof build>) => ({ nodes: r.nodes.map((n) => n.id), edges: r.edges.map((e) => e.id) });

describe("parameters in the graph", () => {
  const p = fixture("teacup.project.json");
  const link = "link:room_temperature->heat_loss_to_room";

  it("shown: drawn as always", () => {
    const r = ids(build(p, { params: "shown" }));
    expect(r.nodes).toContain("room_temperature");
    expect(r.edges).toContain(link);
  });

  it("faded: drawn like ghosts, their arrows too", () => {
    const r = build(p, { params: "faded" });
    expect(r.nodes.find((n) => n.id === "room_temperature")!.data).toMatchObject({ ghost: true });
    expect(r.nodes.find((n) => n.id === "heat_loss_to_room")!.data.ghost).toBeUndefined();
    expect((r.edges.find((e) => e.id === link)!.data as LinkData).ghost).toBe(true);
    expect((r.edges.find((e) => e.id === "link:teacup_temperature->heat_loss_to_room")!.data as LinkData).ghost).toBe(false);
  });

  it("hidden: parameters and their arrows left out, but a selected one is drawn", () => {
    const hidden: ParamView = "hidden";
    const r = ids(build(p, { params: hidden }));
    for (const id of ["room_temperature", "characteristic_time", "cup_volume"]) expect(r.nodes).not.toContain(id);
    expect(r.nodes).toContain("cooling_effect");             // a lookup is not a parameter
    expect(r.edges).not.toContain(link);
    expect(r.edges).toContain("link:teacup_temperature->heat_loss_to_room");
    const sel = ids(build(p, { params: hidden, selection: new Set(["room_temperature"]) }));
    expect(sel.nodes).toContain("room_temperature");
    expect(sel.edges).toContain(link);
  });
});

describe("links and pipes reshaped by hand", () => {
  it("a link's via points go to its edge; pipes can be reshaped on the map, not in a lens", () => {
    const p = fixture("teacup.project.json");
    const key = "teacup_temperature->heat_loss_to_room";
    p.layout.links[key] = { bend: 0.2, via: [{ t: 0.5, n: 0.3 }] };
    const r = build(p);
    expect((r.edges.find((e) => e.id === `link:${key}`)!.data as LinkData).via).toEqual([{ t: 0.5, n: 0.3 }]);
    expect((r.edges.find((e) => e.id === "link:room_temperature->heat_loss_to_room")!.data as LinkData).via).toBeUndefined();
    expect((r.edges.find((e) => e.type === "pipe")!.data as PipeData).editable).toBe(true);
    const lens = build(p, { only: new Set(p.doc.variables.map((v) => v.id)), withRegions: false, scope: "lens" });
    expect((lens.edges.find((e) => e.type === "pipe")!.data as PipeData).editable).toBeUndefined();
    // via points are relative to the ends: they are drawn in lens views too, and can be edited there
    const le = lens.edges.find((e) => e.id === `link:${key}`)!.data as LinkData;
    expect(le.via).toEqual([{ t: 0.5, n: 0.3 }]);
    expect(le.editable).toBe(true);
  });
});
