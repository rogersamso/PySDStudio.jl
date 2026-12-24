// Turning React Flow's selection events into the project's selection (map and lenses).

interface SelNode { id: string; type?: string }
interface SelEdge { type?: string; data?: Record<string, unknown> }

/**
 * The variable ids a React Flow selection stands for, or null when the project's selection should stay
 * as it is. Clouds are not variables; a selected pipe selects its flow; a selected link keeps the
 * variable selection.
 *
 * `emptyClears`: whether an empty event may clear the selection. React Flow sends an empty event when
 * a view mounts or its nodes are rebuilt (a lens opening): a lens passes false and clears on a pane
 * click itself, so opening a lens never loses the selection it was opened for.
 */
export function selectionFromFlow(nodes: SelNode[], edges: SelEdge[], cur: string[], emptyClears: boolean): string[] | null {
  const ids = nodes.filter((n) => n.type !== "cloud").map((n) => n.id);
  for (const e of edges) if (e.type === "pipe" && typeof e.data?.flow === "string") ids.push(e.data.flow);
  const uniq = [...new Set(ids)];
  if (!uniq.length && (edges.length || !emptyClears)) return null;
  if (uniq.length === cur.length && uniq.every((x, i) => x === cur[i])) return null;
  return uniq;
}
