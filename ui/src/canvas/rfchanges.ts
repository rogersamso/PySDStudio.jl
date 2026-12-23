// Applying React Flow node changes cheaply.
import type { NodeChangeset } from "@xyflow/react";
import type { MapNode } from "./nodes";

export /** Apply React Flow's node changes, creating new objects only for the nodes they touch
 *  (Changeset.applyTo copies every node, which re-renders them all on each measurement). */
function applyNodeChanges<N extends MapNode = MapNode>(changes: NodeChangeset<N>, ns: N[]): N[] {
  const simple = new Map<string, N>();
  const index = new Map(ns.map((n, i) => [n.id, i]));
  for (const c of changes) {
    if (c.type !== "dimensions" && c.type !== "position" && c.type !== "select") return changes.applyTo(ns);
    const i = index.get(c.id);
    if (i === undefined) continue;
    const n = simple.get(c.id) ?? { ...ns[i] };
    if (c.type === "dimensions") {
      if (c.dimensions) n.measured = { ...c.dimensions };
      if (c.dimensions && c.setAttributes) {
        if (c.setAttributes === true || c.setAttributes === "width") n.width = c.dimensions.width;
        if (c.setAttributes === true || c.setAttributes === "height") n.height = c.dimensions.height;
      }
    } else if (c.type === "position") {
      if (c.position) n.position = c.position;
      if (c.dragging !== undefined) n.dragging = c.dragging;
    } else n.selected = c.selected;
    simple.set(c.id, n as N);
  }
  if (!simple.size) return ns;
  return ns.map((n) => simple.get(n.id) ?? n);
}

