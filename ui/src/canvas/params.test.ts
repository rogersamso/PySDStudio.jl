/// <reference types="node" />
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import type { Point, Project } from "../doc/types";
import { isParameter, parseParamView, tuckParameters, tuckScope, usersOf } from "./params";
import { extraWidth, nodeSize } from "./geometry";

const fixture = (name: string): Project =>
  JSON.parse(fs.readFileSync(path.join(__dirname, "../../../test/fixtures", name), "utf8"));

describe("parameters on the map", () => {
  const p = fixture("teacup.project.json");
  const vars = new Map(p.doc.variables.map((v) => [v.id, v]));
  const pos = (id: string): Point | undefined => p.layout.nodes[id];

  it("the view setting: shown unless saved as faded or hidden", () => {
    expect(parseParamView(null)).toBe("shown");
    expect(parseParamView("junk")).toBe("shown");
    expect(parseParamView("faded")).toBe("faded");
    expect(parseParamView("hidden")).toBe("hidden");
    expect(isParameter(vars.get("room_temperature"))).toBe(true);
    expect(isParameter(vars.get("cooling_effect"))).toBe(false);
    expect(isParameter(undefined)).toBe(false);
    expect(usersOf("room_temperature", vars).map((v) => v.id)).toEqual(["heat_loss_to_room"]);
  });

  it("Tuck: each used parameter beside its user, clear of every other symbol", () => {
    const set = tuckParameters(p, vars, pos);
    expect(Object.keys(set).sort()).toEqual(["characteristic_time", "room_temperature"]);  // cup_volume: used by nothing
    const size = (id: string) => { const v = vars.get(id)!; const s = nodeSize(v, p.layout.nodes[id]); return { w: s.w + extraWidth(v), h: s.h }; };
    const at = (id: string) => (set[id] ?? p.layout.nodes[id]) as Point;
    const flow = p.layout.nodes.heat_loss_to_room;
    for (const id of Object.keys(set)) {
      expect(Math.hypot(set[id].x - flow.x, set[id].y - flow.y)).toBeLessThan(260);
      for (const o of Object.keys(p.layout.nodes)) {
        if (o === id) continue;
        const a = at(id), b = at(o), sa = size(id), sb = size(o);
        const apart = Math.abs(a.x - b.x) >= (sa.w + sb.w) / 2 || Math.abs(a.y - b.y) >= (sa.h + sb.h) / 2;
        expect(apart, `${id} overlaps ${o}`).toBe(true);
      }
    }
    // clear of the pipe (its stretches as boxes) and the cloud too
    const pipe = p.layout.flows.heat_loss_to_room.points;
    for (const id of Object.keys(set)) {
      const a = set[id], sa = size(id);
      for (let i = 0; i + 1 < pipe.length; i++) {
        const q0 = pipe[i], q1 = pipe[i + 1];
        const bx = { x: (q0.x + q1.x) / 2, y: (q0.y + q1.y) / 2, w: Math.abs(q1.x - q0.x) + 14, h: Math.abs(q1.y - q0.y) + 14 };
        expect(Math.abs(a.x - bx.x) >= (sa.w + bx.w) / 2 || Math.abs(a.y - bx.y) >= (sa.h + bx.h) / 2, `${id} on the pipe`).toBe(true);
      }
      const c = p.layout.clouds["heat_loss_to_room:sink"];
      expect(Math.abs(a.x - c.x) >= (sa.w + 40) / 2 || Math.abs(a.y - c.y) >= (sa.h + 40) / 2).toBe(true);
    }
    // only the asked ones
    expect(Object.keys(tuckParameters(p, vars, pos, ["room_temperature"]))).toEqual(["room_temperature"]);
  });

  it("what Tuck moves for a selection", () => {
    const regions = new Map(p.doc.variables.map((v) => [v.id, v.component]));
    const comp = p.doc.variables[0].component;
    expect(tuckScope([], vars, regions)).toBeUndefined();
    expect(tuckScope(["heat_loss_to_room"], vars, regions)!.sort()).toEqual(["characteristic_time", "room_temperature"]);
    expect(tuckScope(["cup_volume"], vars, regions)).toEqual(["cup_volume"]);
    expect(tuckScope([`region:${comp}`], vars, regions)!.sort()).toEqual(["characteristic_time", "cup_volume", "room_temperature"]);
  });
});
