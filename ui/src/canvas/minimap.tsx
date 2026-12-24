// The minimap's shapes: one class per kind, coloured by the theme (canvas.css, light and dark).
// React Flow's own minimap node paints an inline fill and a stroke that shrinks with the map,
// so on a large model (tens of thousands of pixels wide) regions and variables fade to nothing.
// Here strokes keep their width on screen (non-scaling-stroke) and colours come from CSS.
import { memo } from "react";
import type { MiniMapNodeProps } from "@xyflow/react";
import type { MapNode } from "./nodes";

export type MiniKind = "module" | "region" | "stock" | "flow" | "cloud"
  | "auxiliary" | "parameter" | "lookup" | "data" | "initial";

/** What a map node is drawn as in the minimap. */
export function miniKind(n: MapNode): MiniKind {
  if (n.type === "region") return n.data.isModule || n.data.key.startsWith("group:") ? "module" : "region";
  if (n.type === "cloud") return "cloud";
  if (n.type === "stock" || n.type === "flow") return n.type;
  const k = n.data.v.kind;
  return k === "stock" || k === "flow" ? "auxiliary" : k;
}

/** The class name the minimap gives a node (MiniMap's `nodeClassName`). */
export function miniClass(n: MapNode): string {
  const sel = n.selected ? " sf-mini-sel" : "";
  return `sf-mini sf-mini-${miniKind(n)}${sel}`;
}

// (the map node's own style, which React Flow passes on, isn't used: colours are the theme's)
function MiniNodeComponent({ id, x, y, width, height, className, borderRadius, shapeRendering, onClick }: MiniMapNodeProps) {
  return (
    <rect
      className={"react-flow__minimap-node " + className}
      x={x} y={y} width={width} height={height} rx={borderRadius} ry={borderRadius}
      vectorEffect="non-scaling-stroke"
      shapeRendering={shapeRendering}
      onClick={onClick ? (e) => onClick(e, id) : undefined}
    />
  );
}

/** MiniMap's `nodeComponent`. */
export const MiniNode = memo(MiniNodeComponent);
