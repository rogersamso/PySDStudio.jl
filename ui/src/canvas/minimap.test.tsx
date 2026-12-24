// The minimap's shapes: kinds, classes, a rect whose stroke keeps its width on large maps.
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render } from "@testing-library/react";
import type { Variable } from "../doc/types";
import { MiniNode } from "./minimap";
import { miniClass, miniKind } from "./minimapKind";
import type { MapNode } from "./nodes";

const v = (kind: Variable["kind"]): Variable => ({ id: "x", name: "x", component: "c", kind, dims: [], unit: "" });
const varNode = (type: "stock" | "flow" | "var", kind: Variable["kind"], selected = false) =>
  ({ id: "x", type, position: { x: 0, y: 0 }, data: { v: v(kind) }, selected }) as MapNode;
const region = (key: string, isModule?: boolean) =>
  ({ id: "region:" + key, type: "region", position: { x: 0, y: 0 },
     data: { key, title: key, collapsed: false, stocks: 0, flows: 0, vars: 0, isComponent: false, isModule } }) as MapNode;

describe("minimap", () => {
  it("tells modules from component regions, and each variable kind", () => {
    expect(miniKind(region("group:Energy"))).toBe("module");
    expect(miniKind(region("energy_view", true))).toBe("module");
    expect(miniKind(region("energy_view"))).toBe("region");
    expect(miniKind({ id: "c", type: "cloud", position: { x: 0, y: 0 }, data: { flow: "f" } } as MapNode)).toBe("cloud");
    expect(miniKind(varNode("stock", "stock"))).toBe("stock");
    expect(miniKind(varNode("flow", "flow"))).toBe("flow");
    for (const k of ["auxiliary", "parameter", "lookup", "data", "initial"] as const) expect(miniKind(varNode("var", k))).toBe(k);
    expect(miniKind(varNode("var", "stock"))).toBe("auxiliary");      // a ghost drawn as a pill
  });

  it("classes: kind and selection", () => {
    expect(miniClass(region("group:Energy"))).toBe("sf-mini sf-mini-module");
    expect(miniClass(varNode("var", "data", true))).toBe("sf-mini sf-mini-data sf-mini-sel");
  });

  it("draws a rect with a non-scaling stroke and no inline colour; clicks report the node", () => {
    const onClick = vi.fn();
    const { container } = render(
      <svg><MiniNode id="n1" x={1} y={2} width={30} height={10} className="sf-mini sf-mini-stock" borderRadius={2}
        shapeRendering="geometricPrecision" color="red" strokeColor="blue" strokeWidth={9} selected={false} onClick={onClick} /></svg>);
    const r = container.querySelector("rect")!;
    expect(r.getAttribute("class")).toBe("react-flow__minimap-node sf-mini sf-mini-stock");
    expect(r.getAttribute("vector-effect")).toBe("non-scaling-stroke");
    expect([r.getAttribute("x"), r.getAttribute("width"), r.getAttribute("rx")]).toEqual(["1", "30", "2"]);
    expect(r.getAttribute("style")).toBeNull();                        // colours come from the theme
    fireEvent.click(r);
    expect(onClick.mock.calls[0][1]).toBe("n1");
    const { container: c2 } = render(<svg><MiniNode id="n2" x={0} y={0} width={1} height={1} className="sf-mini"
      borderRadius={0} shapeRendering="crispEdges" color="" strokeColor="" strokeWidth={0} selected={false} /></svg>);
    fireEvent.click(c2.querySelector("rect")!);                       // no handler: nothing happens
  });
});
