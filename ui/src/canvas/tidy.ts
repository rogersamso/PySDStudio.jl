// "Tidy up": a fresh layered layout for the selected variables, or for a selected region.
import type { Op, Point, Project, Variable } from "../doc/types";
import { useProject } from "../store/project";
import { layeredLayout } from "./autolayout";
import { REGION_PAD, REGION_TITLE, type SceneBuilder } from "./build";
import { cloudKey, flowEnds } from "./model";

/** Lay the selection (or the selected region) out again. Resolves to whether it did. */
export async function tidyUp(p: Project, vars: Map<string, Variable>, selection: string[], b: SceneBuilder): Promise<boolean> {
  const sc = b.scene;
  let ids: string[];
  let region: string | null = null;
  const regionSel = selection.find((s) => s.startsWith("region:"));
  if (regionSel) {
    region = regionSel.slice(7);
    ids = [...(sc?.regionOfVar ?? [])].filter(([, r]) => r === region).map(([id]) => id);
  } else {
    ids = selection.filter((id) => vars.has(id));
  }
  if (ids.length < 2) {
    useProject.getState().setError("Tidy up: select a region (click its title) or at least two variables");
    return false;
  }
  const L = p.layout;
  const placedIds = ids.filter((id) => L.nodes[id]);
  // anchor: the region's top-left, or the selection's top-left
  let origin: Point;
  if (region && sc?.regionBoxes.get(region)) {
    const box = sc.regionBoxes.get(region)!;
    origin = { x: box.x + REGION_PAD, y: box.y + REGION_PAD + REGION_TITLE };
  } else {
    origin = {
      x: Math.min(...placedIds.map((id) => L.nodes[id].x)) - 40,
      y: Math.min(...placedIds.map((id) => L.nodes[id].y)) - 20,
    };
  }
  const res = await layeredLayout(ids, vars);
  const nodes: Record<string, NonNullable<Project["layout"]["nodes"][string]>> = {};
  const clouds: Record<string, Point> = {};
  const flows: Record<string, null> = {};
  for (const [id, q] of res.positions) {
    const pt = { x: Math.round(origin.x + q.x), y: Math.round(origin.y + q.y) };
    if (id.startsWith("cloud:")) {
      // a cloud standing in for a stock outside the selection is not a real cloud
      const key = id.slice(6);
      const [f, end] = [key.slice(0, key.lastIndexOf(":")), key.slice(key.lastIndexOf(":") + 1) as "source" | "sink"];
      const e = flowEnds(vars.values()).get(f);
      if (e && !e[end]) clouds[cloudKey(f, end)] = pt;
    } else nodes[id] = { ...(L.nodes[id] ?? {}), ...pt };
  }
  for (const id of ids) if (L.flows[id]) flows[id] = null;
  for (const v of vars.values()) if (v.kind === "stock" && ids.includes(v.id)) {
    for (const f of [...(v.inflows ?? []), ...(v.outflows ?? [])]) if (L.flows[f]) flows[f] = null;
  }
  const set: Extract<Op, { op: "layout" }>["set"] = { nodes, clouds, flows };
  if (region && L.regions[region]) {
    const r = L.regions[region];
    set.regions = { [region]: { ...r, w: Math.round(res.w + 2 * REGION_PAD), h: Math.round(res.h + 2 * REGION_PAD + REGION_TITLE) } };
  }
  await useProject.getState().send([{ op: "layout", set }]);
  return true;
}
