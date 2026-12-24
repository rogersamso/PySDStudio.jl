// What each map node is in the minimap: a class per kind, coloured by the theme (canvas.css).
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
