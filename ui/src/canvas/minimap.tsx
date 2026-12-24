// The minimap's shapes: one class per kind, coloured by the theme (canvas.css, light and dark).
// React Flow's own minimap node paints an inline fill and a stroke that shrinks with the map,
// so on a large model (tens of thousands of pixels wide) regions and variables fade to nothing.
// Here strokes keep their width on screen (non-scaling-stroke) and colours come from CSS.
import { memo } from "react";
import type { MiniMapNodeProps } from "@xyflow/react";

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
