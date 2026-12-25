import { describe, expect, it } from "vitest";
import type { MapNode } from "./nodes";
import { mergeBuilt } from "./rfchanges";

const node = (id: string, extra: Partial<MapNode> = {}): MapNode =>
  ({ id, type: "var", position: { x: 0, y: 0 }, data: {}, ...extra }) as unknown as MapNode;

describe("mergeBuilt", () => {
  it("gives a rebuilt node the size React Flow measured before, so it isn't hidden again", () => {
    const prev = [node("a", { measured: { width: 120, height: 28 } })];
    const built = [node("a", { position: { x: 5, y: 5 } })];
    const [a] = mergeBuilt(prev, built, new Map(), new Set());
    expect(a.measured).toEqual({ width: 120, height: 28 });
    expect(a.position).toEqual({ x: 5, y: 5 });
  });

  it("keeps the shown node when the builder kept it unchanged, or while it is dragged", () => {
    const kept = node("a");
    const shownA = { ...kept, measured: { width: 1, height: 1 } };
    const shownB = node("b", { position: { x: 9, y: 9 } });
    const out = mergeBuilt([shownA, shownB], [kept, node("b")], new Map([["a", kept]]), new Set(["b"]));
    expect(out[0]).toBe(shownA);
    expect(out[1]).toBe(shownB);
  });

  it("leaves new nodes, nodes of another type and nodes never measured as built", () => {
    const prev = [node("a", { type: "stock", measured: { width: 9, height: 9 } } as Partial<MapNode>), node("b")];
    const built = [node("a"), node("b"), node("c")];
    const out = mergeBuilt(prev, built, new Map(), new Set());
    expect(out).toEqual(built);
    expect(out[0]).toBe(built[0]);
    expect(out[2]).toBe(built[2]);
  });
});
