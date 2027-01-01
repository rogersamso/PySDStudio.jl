// The one map: regions with semantic zoom, the stock-and-flow notation, editing with tools.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Background, ControlButton, Controls, MiniMap, ReactFlow, ReactFlowProvider, useReactFlow, useReactFlowStoreApi, useViewportStore,
  type NodeChangeset, type EdgeChangeset, type OnSelectionChangeParams,
} from "@xyflow/react";
import "@xyflow/react/dist/base.css";
import "./canvas.css";
import type { Op, Point, Project, VarKind } from "../doc/types";
import { useProject } from "../store/project";
import { useTool, type Tool } from "./tools";
import { editKey, useCanvas } from "./state";
import { nodeTypes, type MapNode } from "./nodes";
import { edgeTypes, type MapEdge } from "./edges";
import { SceneBuilder, computeScene, type RegionBox } from "./build";
import { autoName, cloudKey, cloudNodeId as cloudNodeIdOf, newVariable, regionNodeId, regionTitle } from "./model";
import { CLOUD, clearOf, clipToRect, freshRoute, nearestOnPolyline, nodeSize, pipeRoute, type Rect } from "./geometry";
import { planModules, planPlacement, unplaced } from "./autolayout";
import { SearchBox } from "./SearchBox";
import { Navigator } from "./Navigator";
import { useCanvasKeys } from "./keys";
import { autoLayoutScope, layoutScopeOf, type LayoutScope } from "./tidy";
import { scopeOf, tidyOverlaps, type OverlapScope } from "./tidyOverlaps";
import { tuckParameters, tuckScope } from "./params";
import { perf } from "./perf";
import { BUNDLE_ZOOM, descendants, FULL_ZOOM, isModule } from "./hierarchy";
import { fmt, useRunViewSync } from "./runView";
import { MiniNode } from "./minimap";
import { miniClass } from "./minimapKind";
import { atLeastZoom, fitsView, modelBounds, openZoomFloor } from "./minimapView";
import { applyNodeChanges, mergeBuilt } from "./rfchanges";
import { requestInsertRef } from "./events";
import { selectionFromFlow } from "./selection";
import { deleteOps } from "./keys";
import { swallowClickAfterLift, useTouchGestures, type LongPressHit } from "./useTouch";
import { boxSelection, nodesInBox, toggleInSelection, type Pt } from "./touch";
import { NodeMenu, type MenuItem, type MenuState } from "./NodeMenu";
import { copySelection, cutSelection, duplicateSelection, pasteClipboard, registerMap } from "./copyPaste";

const DEBUG = new URLSearchParams(typeof location !== "undefined" ? location.search : "");

/** Below this zoom, regions collapse to cards. */
export const COLLAPSE_ZOOM = FULL_ZOOM;
/** A module opens (shows its children) when its card would be wider or taller than this on screen. */
const OPEN_W = 640, OPEN_H = 420;
/** From this zoom on, parameters show their value after the name. */
export const DETAIL_ZOOM = 0.9;
const MIN_ZOOM = 0.03, MAX_ZOOM = 4;
/** Room around the model when the view fits it. React Flow reads a bare number as pixels (0.12 was no room
 *  at all: the model touched the edges, under the zoom buttons), so a share of the map's size. */
const FIT_PADDING = "6%";

const VAR_TOOLS: Partial<Record<Tool, VarKind>> = {
  stock: "stock", auxiliary: "auxiliary", parameter: "parameter", lookup: "lookup", initial: "initial", data: "data",
};

export function MapCanvas() {
  return (
    <ReactFlowProvider>
      <MapInner />
    </ReactFlowProvider>
  );
}


function innermostRegion(boxes: Iterable<RegionBox>, p: Point): RegionBox | null {
  let best: RegionBox | null = null;
  for (const b of boxes) {
    if (p.x >= b.x && p.x <= b.x + b.w && p.y >= b.y && p.y <= b.y + b.h && (!best || b.w * b.h < best.w * best.h)) best = b;
  }
  return best;
}

/** The component a new variable at p belongs to: the region under it, else the first component. */
function componentAt(p: Project, boxes: Iterable<RegionBox>, at: Point, regionOfVar: Map<string, string>) {
  const all = [...boxes];
  const r = innermostRegion(all.filter((b) => !isModule(b.key)), at);
  const comps = p.doc.components;
  if (!r) {
    // inside a module but outside its components: the module's first component
    const m = innermostRegion(all.filter((b) => isModule(b.key)), at);
    const path = m?.key.slice(6);
    const c = path ? comps.find((x) => x.group === path || x.group?.startsWith(path + "/")) : undefined;
    if (c) return { component: c, region: undefined as string | undefined };
  }
  if (r) {
    const c = comps.find((c) => c.id === r.key);
    if (c) return { component: c, region: undefined as string | undefined };
    // a view region: the component most of its variables belong to
    const counts = new Map<string, number>();
    for (const [id, reg] of regionOfVar) if (reg === r.key) {
      const cid = p.doc.variables.find((v) => v.id === id)?.component;
      if (cid) counts.set(cid, (counts.get(cid) ?? 0) + 1);
    }
    const cid = [...counts].sort((a, b) => b[1] - a[1])[0]?.[0];
    return { component: comps.find((c) => c.id === cid) ?? comps[0], region: r.key };
  }
  return { component: comps[0], region: undefined };
}

interface DragState {
  kind: "flow" | "link" | "region" | "box";
  from: string | null;          // node id
  start: Point;                 // flow coords
  end: Point;
}

function MapInner() {
  const project = useProject((s) => s.project);
  const vars = useProject((s) => s.vars);
  const selection = useProject((s) => s.selection);
  const tool = useTool((s) => s.tool);
  const placed = useCanvas((s) => s.placed);
  // the scene (positions, region boxes, hierarchy) is computed once per change and shared with the build
  const pos = useCallback((id: string): Point | undefined => {
    const L = project?.layout;
    if (!L) return undefined;
    if (id.startsWith("cloud:")) return placed[id] ?? L.clouds[id.slice(6)];
    return placed[id] ?? L.nodes[id];
  }, [project, placed]);
  const scene = useMemo(() => (project ? computeScene(project, vars, pos) : null), [project, vars, pos]);
  const sceneRef = useRef(scene);
  useEffect(() => { sceneRef.current = scene; }, [scene]);
  // semantic zoom by size: a module opens when its card would be big on screen; variables from FULL_ZOOM
  const openKey = useViewportStore((s) => {
    const z = s.transform[2];
    if (z >= FULL_ZOOM || !scene) return "*";
    const out: string[] = [];
    for (const m of scene.hier.modules) {
      const b = scene.regionBoxes.get(m);
      if (b && (b.w * z > OPEN_W || b.h * z > OPEN_H)) out.push(m);
    }
    return out.join("|");
  });
  const expanded = useMemo(() => (openKey === "*" ? null : new Set(openKey.split("|").filter(Boolean))), [openKey]);
  const collapsed = expanded !== null;
  const detail = useViewportStore((s) => s.transform[2] >= DETAIL_ZOOM);
  // intermediate zoom: links between regions bundled, one thick line per pair (?nobundle: never)
  const bundle = useViewportStore((s) => s.transform[2] >= FULL_ZOOM && s.transform[2] < BUNDLE_ZOOM) && !DEBUG.has("nobundle");
  const motion = useCanvas((s) => s.motion);
  const paramView = useCanvas((s) => s.params);
  // the minimap: the user's switch, and hidden while the whole model is in view (it would only cover it)
  const minimapOn = useCanvas((s) => s.minimap);
  const bounds = useMemo(() => (project && scene ? modelBounds(project, scene.regionBoxes.values(), pos) : null), [project, scene, pos]);
  const allInView = useViewportStore((s) => fitsView(bounds, s.transform, s.width, s.height));
  const inView = useRef(true);
  useEffect(() => { inView.current = allInView; }, [allInView]);
  const runData = useRunViewSync();
  const rf = useReactFlow<MapNode, MapEdge>();
  const storeApi = useReactFlowStoreApi<MapNode, MapEdge>();
  const builder = useRef(new SceneBuilder());
  const wrapper = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<DragState | null>(null);
  const draggingIds = useRef<Set<string>>(new Set());
  // touch: a half-drawn flow/link/box to drop when a pinch starts, the node menu, a hint over the map
  const cancelDraw = useRef<(() => void) | null>(null);
  const [menu, setMenu] = useState<MenuState | null>(null);
  const [hint, setHint] = useState<string | null>(null);
  // a message over the map that goes away by itself (results of Tidy overlaps)
  const hintTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const say = useCallback((msg: string) => {
    setHint(msg);
    if (hintTimer.current) clearTimeout(hintTimer.current);
    hintTimer.current = setTimeout(() => setHint((h) => (h === msg ? null : h)), 6000);
  }, []);
  useEffect(() => () => { if (hintTimer.current) clearTimeout(hintTimer.current); }, []);
  // a message about the previous model ("moved 8 symbols apart") goes when another one is loaded
  useEffect(() => useProject.subscribe((s, prev) => { if (s.loads !== prev.loads) setHint(null); }), []);
  const closeMenu = useCallback(() => setMenu(null), []);
  // what a copy or paste did (canvas state: the actions run outside the map)
  useEffect(() => useCanvas.subscribe((st, prev) => { if (st.notice && st.notice !== prev.notice) say(st.notice.text); }), [say]);

  const selSet = useMemo(() => new Set(selection), [selection]);
  // regions near the viewport: only their contents go to React Flow (fluid with thousands of variables)
  const [visibleRegions, setVisibleRegions] = useState<Set<string> | null>(null);
  const updateVisibleRegions = useCallback(() => {
    const boxes = builder.current.scene?.regionBoxes;
    const el = wrapper.current;
    if (!boxes || !el) return;
    const { x, y, zoom } = rf.getViewport();
    const w = el.clientWidth / zoom, h = el.clientHeight / zoom;
    const vx = -x / zoom - w * 0.5, vy = -y / zoom - h * 0.5, vw = w * 2, vh = h * 2;   // half a screen of margin
    const next = new Set<string>();
    for (const b of boxes.values()) if (b.x < vx + vw && b.x + b.w > vx && b.y < vy + vh && b.y + b.h > vy) next.add(b.key);
    setVisibleRegions((cur) => (cur && cur.size === next.size && [...next].every((k) => cur.has(k)) ? cur : next));
  }, [rf]);

  const built = useMemo(() => {
    if (!project || !scene) return { nodes: [] as MapNode[], edges: [] as MapEdge[] };
    const t0 = performance.now();
    const r = builder.current.build({
      project, vars, pos, selection: selSet, level: null, expanded, scene, withRegions: true,
      regionVisible: visibleRegions ? (k) => visibleRegions.has(k) : undefined, bundle, params: paramView,
    });
    perf.record("build", performance.now() - t0, r.nodes.length + r.edges.length);
    return r;
  }, [project, vars, pos, scene, selSet, expanded, visibleRegions, bundle, paramView]);

  const [nodes, setNodes] = useState<MapNode[]>([]);
  const lastBuilt = useRef(new Map<string, MapNode>());   // the builder's nodes last time (it reuses unchanged ones)
  const [edges, setEdges] = useState<MapEdge[]>([]);
  useEffect(() => {
    const keep = draggingIds.current;
    // (a rebuilt node keeps the size React Flow measured: on a slow machine a rebuild came after the
    // first measuring, and the nodes stayed hidden)
    const before = lastBuilt.current;
    lastBuilt.current = new Map(built.nodes.map((n) => [n.id, n]));
    setNodes((prev) => mergeBuilt(prev, built.nodes, before, keep));
    setEdges(built.edges);
  }, [built]);

  useEffect(() => { updateVisibleRegions(); }, [project, updateVisibleRegions]);

  // fit the view once per loaded project; a project still being laid out (no positions yet) is fitted
  // again when its placement lands, unless the user moved the map meanwhile
  const fitted = useRef<Project | null>(null);
  const refitAfterPlacing = useRef(false);
  const viewTouched = useRef(false);
  // fit to every node: first draw all regions (only those near the old view are drawn), then fit once
  // they are measured (nodes just placed aren't yet); fitting right away fitted part of the model
  // (a camera request meanwhile, from a story, a search or a lens, wins)
  const cameraSeq = useRef(0);
  const fitAll = useCallback(() => {
    const seq = cameraSeq.current;
    setVisibleRegions(null);
    const touched = viewTouched.current;
    // a small model is shown with its variables, never as a lone card (it may then stick out a little)
    const fit = () => rf.fitView({ padding: FIT_PADDING, duration: 0, maxZoom: 1.1 }).then(async () => {
      const p = useProject.getState().project;
      const v = rf.getViewport();
      const { width, height } = storeApi.viewportStore.getState();
      const w = atLeastZoom(v, p && sceneRef.current ? openZoomFloor(p, sceneRef.current.hier.modules.length > 0, FULL_ZOOM) : null, width, height);
      if (w !== v) await rf.setViewport(w, { duration: 0 });
      updateVisibleRegions();
      return rf.getViewport();
    });
    const same = (a: { x: number; y: number; zoom: number }, b: { x: number; y: number; zoom: number }) =>
      a.x === b.x && a.y === b.y && a.zoom === b.zoom;
    requestAnimationFrame(() => setTimeout(() => {
      if (seq !== cameraSeq.current) return;
      void fit().then((after) => {
        // again once regions have taken the size of what was just placed in them, unless anything moved
        // the map meanwhile (the user, a double-click zoom, a camera request)
        setTimeout(() => {
          if (seq === cameraSeq.current && viewTouched.current === touched && same(rf.getViewport(), after)) void fit();
        }, 250);
      });
    }, 30));
  }, [rf, storeApi, updateVisibleRegions]);
  useEffect(() => {
    if (!project) return;
    const f = fitted.current;
    if (f && f.name === project.name && f.path === project.path && project.version >= f.version) return;
    // a new, empty model has nothing to fit: the view must not jump onto the first symbol drawn in it
    if (!project.doc.variables.length) { fitted.current = project; viewTouched.current = false; return; }
    if (!nodes.length) return;
    fitted.current = project;
    viewTouched.current = false;
    refitAfterPlacing.current = unplaced(project, useCanvas.getState().placed).length > 0;
    fitAll();
  }, [project, nodes.length, fitAll]);

  // Auto layout; a laid-out region is often larger: when the model then sticks out of the view, fit it
  const layoutAndFit = useCallback((scope: LayoutScope) => {
    setHint(null);                    // an earlier "Moved n symbols apart" no longer describes the map
    void autoLayoutSaying(scope, builder.current, say)
      .then((n) => { if (n) setTimeout(() => { if (!inView.current) fitAll(); }, 100); });
  }, [fitAll, say]);

  // ---- auto-placement of variables with no position -------------------------------
  const placing = useRef(false);
  useEffect(() => {
    if (!project || placing.current) return;
    const todo = unplaced(project, placed);
    if (!todo.length) return;
    placing.current = true;
    (async () => {
      const t0 = performance.now();
      const plan = await planPlacement(project, vars, placed);
      perf.record("autolayout", performance.now() - t0, todo.length);
      const local: Record<string, Point> = { ...useCanvas.getState().placed };
      for (const [id, q] of Object.entries(plan.nodes)) local[id] = q;
      for (const [k, q] of Object.entries(plan.clouds)) local["cloud:" + k] = q;
      useCanvas.getState().setPlaced(local);
      placing.current = false;
      if (refitAfterPlacing.current) {
        refitAfterPlacing.current = false;
        if (!viewTouched.current) setTimeout(fitAll, 60);   // once the placed nodes are drawn and measured
      }
      // persist once: the visible client writes, after a random delay so two tabs don't both write
      if (document.visibilityState !== "visible") return;
      await new Promise((r) => setTimeout(r, 80 + Math.random() * 500));
      const cur = useProject.getState().project;
      if (!cur) return;
      const nodesSet: Record<string, { x: number; y: number; region?: string }> = {};
      for (const [id, q] of Object.entries(plan.nodes)) {
        if (!cur.layout.nodes[id] && cur.doc.variables.some((v) => v.id === id)) {
          nodesSet[id] = plan.nodeRegions[id] ? { ...q, region: plan.nodeRegions[id] } : q;
        }
      }
      if (!Object.keys(nodesSet).length) return;
      const clouds: Record<string, Point> = {};
      for (const [k, q] of Object.entries(plan.clouds)) if (!cur.layout.clouds[k]) clouds[k] = q;
      const regions: Record<string, { x: number; y: number; w: number; h: number; title: string }> = {};
      for (const [k, r] of Object.entries(plan.regions)) if (!cur.layout.regions[k]) regions[k] = r;
      await useProject.getState().send([{ op: "layout", auto: true, set: { nodes: nodesSet, clouds, regions } }]);
      dropPlaced([...Object.keys(nodesSet), ...Object.keys(clouds).map((k) => "cloud:" + k)]);
    })().catch((e) => { placing.current = false; useProject.getState().setError(String(e)); });
  }, [project, vars, placed, fitAll]);

  // ---- an import's diagram: remove its overlaps once, when every variable has a position ----------
  const tidyAfterImport = useCanvas((s) => s.tidyAfterImport);
  useEffect(() => {
    if (!tidyAfterImport || !project || unplaced(project, placed).length) return;
    useCanvas.getState().setTidyAfterImport(false);
    // moving symbols apart makes the diagram larger: fit it again, so the whole import shows
    // (after a moment: the moved symbols are drawn and measured first)
    void tidyOverlapsSaying({ all: true }, say, true).then((moved) => { if (moved) setTimeout(fitAll, 120); });
  }, [tidyAfterImport, project, placed, say, fitAll]);

  // ---- module regions the layout lacks (a component got a group): create them, once ----------
  const modulesBusy = useRef(false);
  useEffect(() => {
    if (!project || modulesBusy.current || unplaced(project, placed).length) return;
    if (!project.doc.components.some((c) => c.group) ) return;
    const set = planModules(project, vars, placed);
    if (!set || document.visibilityState !== "visible") return;
    modulesBusy.current = true;
    setTimeout(async () => {
      try {
        const cur = useProject.getState().project;
        if (!cur) return;
        const again = planModules(cur, useProject.getState().vars, useCanvas.getState().placed);
        if (again) await useProject.getState().send([{ op: "layout", auto: true, set: again }]);
      } finally { modulesBusy.current = false; }
    }, 80 + Math.random() * 400);
  }, [project, vars, placed]);

  // ---- React Flow change handling --------------------------------------------------
  const onNodesChange = useCallback((changes: NodeChangeset<MapNode>) => {
    if (import.meta.env.DEV) for (const c of changes) perf.record("change:" + c.type, 0);
    setNodes((ns) => {
      const before = new Map(ns.map((n) => [n.id, n]));
      let next = applyNodeChanges(changes, ns);
      // dragging a region drags everything inside it (members, submodules, their members)
      const shifts = new Map<string, Point>();
      for (const n of next) {
        if (n.type !== "region" || !n.dragging) continue;
        const b = before.get(n.id);
        if (!b) continue;
        const dx = n.position.x - b.position.x, dy = n.position.y - b.position.y;
        if (dx || dy) shifts.set(n.data.key, { x: dx, y: dy });
      }
      if (shifts.size) {
        const sc = builder.current.scene;
        const owner = new Map<string, Point>();
        for (const [k, d] of shifts) {
          owner.set(k, d);
          if (sc) for (const x of descendants(sc.hier, k)) owner.set(x, d);
        }
        const rov = sc?.regionOfVar;
        next = next.map((n) => {
          if (n.dragging) return n;
          const o = n.type === "region" ? n.data.key : rov?.get(n.type === "cloud" ? n.data.flow : n.id) ?? "";
          const d = owner.get(o);
          return d ? { ...n, position: { x: n.position.x + d.x, y: n.position.y + d.y } } as MapNode : n;
        });
      }
      // Alt held: a dragged valve slides along the pipe it had when the drag started
      if (altDown.current && slideRoutes.current.size) {
        next = next.map((n) => {
          const route = n.type === "flow" && n.dragging ? slideRoutes.current.get(n.id) : undefined;
          if (!route) return n;
          slid.current.set(n.id, route);
          const q = nearestOnPolyline(route, n.position);
          return q.x === n.position.x && q.y === n.position.y ? n : { ...n, position: q };
        });
      }
      builder.current.adopt(next);
      return next;
    });
  }, []);

  const onEdgesChange = useCallback((changes: EdgeChangeset<MapEdge>) => {
    setEdges((es) => changes.applyTo(es));
  }, []);

  // selected things that aren't drawn right now: off screen (only what is near the view is drawn) or
  // inside a card when zoomed out. React Flow forgets their selection when they go; the map doesn't.
  const hiddenSelection = useCallback(() => {
    const drawn = new Set(storeApi.nodesStore.getState().nodes.map((n) => n.id));
    const { selection, vars } = useProject.getState();
    return selection.filter((id) => !drawn.has(id) && (vars.has(id) || id.startsWith("region:")));
  }, [storeApi]);
  const onSelectionChange = useCallback(({ nodes: sel, edges: selEdges }: OnSelectionChangeParams<MapNode, MapEdge>) => {
    const hidden = hiddenSelection();
    const next = selectionFromFlow(sel, selEdges, useProject.getState().selection.filter((id) => !hidden.includes(id)), true);
    if (next) useProject.getState().select([...hidden, ...next.filter((id) => !hidden.includes(id))]);
  }, [hiddenSelection]);

  const regionDrag = useRef(new Map<string, Point>());
  // Alt-drag on a valve slides it along its pipe: the routes at drag start, and which flows slid
  const slideRoutes = useRef(new Map<string, Point[]>());
  const slid = useRef(new Map<string, Point[]>());
  const altDown = useRef(false);
  // touch has no Alt: "Slide along its pipe" in a valve's menu arms the next drag of that valve
  const slideArmed = useRef<string | null>(null);
  const onNodeDrag = useCallback((e: MouseEvent | TouchEvent, n: MapNode) => {
    altDown.current = ("altKey" in e && e.altKey) || slideArmed.current === n.id;
  }, []);
  const onNodeDragStart = useCallback((_e: unknown, _n: MapNode, dragged: MapNode[]) => {
    draggingIds.current = new Set(dragged.map((n) => n.id));
    regionDrag.current = new Map();
    slid.current = new Map();
    slideRoutes.current = new Map();
    {
      const sc0 = builder.current.scene;
      const proj = useProject.getState().project;
      for (const n of dragged) {
        if (n.type !== "flow" || !sc0 || !proj) continue;
        const e = sc0.ends.get(n.id);
        if (!e) continue;
        const rect = (id: string) => {
          const m = storeApi.nodesStore.getState().nodeLookup.get(id);
          if (!m) return null;
          const w = m.measured.width ?? 0, h = m.measured.height ?? 0;
          return { x: m.position.x, y: m.position.y, w, h };   // positions are centres (node origin 0.5)
        };
        const sr = rect(e.source ?? `cloud:${n.id}:source`), tr = rect(e.sink ?? `cloud:${n.id}:sink`);
        if (sr && tr) slideRoutes.current.set(n.id, pipeRoute(sr, n.position, tr, proj.layout.flows[n.id]?.points));
      }
    }
    const sc = builder.current.scene;
    const rov = sc?.regionOfVar;
    for (const n of dragged) if (n.type === "region") {
      regionDrag.current.set(n.data.key, { ...n.position });
      const inside = new Set([n.data.key, ...(sc ? descendants(sc.hier, n.data.key) : [])]);
      for (const m of storeApi.nodesStore.getState().nodes) {
        const o = m.type === "region" ? m.data.key : rov?.get(m.type === "cloud" ? m.data.flow : m.id) ?? "";
        if (inside.has(o)) draggingIds.current.add(m.id);
      }
    }
  }, [storeApi]);

  const onNodeDragStop = useCallback(() => {
    if (slideArmed.current) { slideArmed.current = null; setHint(null); }
    const p = useProject.getState().project;
    const moved = draggingIds.current;
    draggingIds.current = new Set();
    if (!p || !moved.size) return;
    commitMoves(p, moved, storeApi.nodesStore.getState().nodes, builder.current, rf, regionDrag.current, slid.current);
    regionDrag.current = new Map();
  }, [storeApi, rf]);

  // ---- tools: click to add, drag for flows/links/regions ---------------------------
  const flowPos = useCallback((e: { clientX: number; clientY: number }) => rf.screenToFlowPosition({ x: e.clientX, y: e.clientY }), [rf]);

  const touch = useTouchGestures({
    root: wrapper,
    getViewport: () => rf.getViewport(),
    setViewport: (vp) => { void rf.setViewport(vp); },
    minZoom: MIN_ZOOM, maxZoom: MAX_ZOOM,
    nativePan: () => useTool.getState().tool === "select" && !cancelDraw.current,
    longPress: () => useTool.getState().tool === "select",
    onPinchStart: () => cancelDraw.current?.(),
    onLongPress: (hit) => {
      swallowClickAfterLift(hit.pointerId);
      if (hit.nodeId) openMenu(hit.nodeId, hit.client);
      else startBox(hit);
    },
  });

  const onPaneClick = useCallback((e: React.MouseEvent) => {
    const kind = VAR_TOOLS[useTool.getState().tool];
    const p = useProject.getState().project;
    // a click on empty space clears the selection, also the part of it that isn't drawn now
    if (!kind && useTool.getState().tool === "select" && hiddenSelection().length) useProject.getState().select([]);
    if (!kind || !p || touch.justPinched()) return;
    const at = flowPos(e);
    addVariableAt(p, kind, at, builder.current);
    if (!e.shiftKey) useTool.getState().setTool("select");
  }, [flowPos, touch, hiddenSelection]);

  const nodeUnder = (e: { clientX: number; clientY: number }): MapNode | undefined => {
    const el = document.elementFromPoint(e.clientX, e.clientY)?.closest(".react-flow__node");
    const id = el?.getAttribute("data-id");
    return id ? storeApi.nodesStore.getState().nodes.find((n) => n.id === id) : undefined;
  };

  const onPointerDown = (e: React.PointerEvent) => {
    const t = useTool.getState().tool;
    if (e.button !== 0 || !e.isPrimary || (t !== "flow" && t !== "link" && t !== "region")) return;
    if ((e.target as Element).closest(".react-flow__controls, .react-flow__minimap, .sf-search")) return;
    const n = nodeUnder(e);
    const at = flowPos(e);
    if (t === "link" && (!n || n.type === "region" || n.type === "cloud")) return;
    const from = t === "region" ? null : n && n.type !== "region" ? n.id : null;
    e.preventDefault();
    e.stopPropagation();
    const st: DragState = { kind: t, from, start: at, end: at };
    setDrag(st);
    const move = (ev: PointerEvent) => { if (ev.pointerId === e.pointerId) setDrag((d) => (d ? { ...d, end: flowPos(ev) } : d)); };
    const stop = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", stop);
      cancelDraw.current = null;
      setDrag(null);
    };
    const up = (ev: PointerEvent) => {
      if (ev.pointerId !== e.pointerId) return;
      stop();
      const end = flowPos(ev);
      const target = nodeUnder(ev);
      const p = useProject.getState().project;
      if (!p) return;
      if (t === "flow") finishFlow(p, st.from, st.start, target, end, builder.current);
      else if (t === "link") {
        if (target && target.type !== "region" && target.type !== "cloud" && target.id !== st.from && st.from) {
          useProject.getState().select([target.id]);
          requestInsertRef(target.id, st.from);
        }
      } else if (t === "region") finishRegion(p, st.start, end);
      if (!ev.shiftKey) useTool.getState().setTool("select");
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", stop);       // the browser took the touch, or a pinch began
    cancelDraw.current = stop;
  };

  // a click on a variable shows the inspector, even when the variable was already selected
  // (a new selection does that through the side panel; re-clicking one from the Problems tab didn't)
  const onNodeClick = useCallback((_e: React.MouseEvent, n: MapNode) => {
    if (useProject.getState().vars.has(n.id)) window.dispatchEvent(new CustomEvent("pysdstudio:show-panel", { detail: { tab: "inspector" } }));
  }, []);
  const onNodeDoubleClick = useCallback((_e: React.MouseEvent, n: MapNode) => {
    if (n.type === "region") {
      if (n.data.collapsed) rf.fitBounds({ x: n.position.x, y: n.position.y, width: n.width ?? 400, height: n.height ?? 300 }, { padding: "4%", duration: 500 });
      return;
    }
    if (n.type === "cloud") return;
    useCanvas.getState().setEditing(editKey(n.id));
  }, [rf]);

  // ---- touch: pinch in every tool, long-press menus, long-press + drag = selection box ---------

  const openMenu = useCallback((nodeId: string, client: Pt) => {
    const el = wrapper.current;
    const n = storeApi.nodesStore.getState().nodes.find((x) => x.id === nodeId);
    if (!el || !n || n.type === "cloud") return;
    const r = el.getBoundingClientRect();
    const at = { x: client.x - r.left + 8, y: client.y - r.top + 8 };
    const snapshot = useProject.getState().selection;
    const items: MenuItem[] = [];
    let title = nodeId;
    if (n.type === "region") {
      title = n.data.title;
      items.push({ label: "Select region", onSelect: () => useProject.getState().select([nodeId]) });
      items.push({ label: "Zoom to it", onSelect: () => rf.fitBounds({ x: n.position.x, y: n.position.y, width: n.width ?? 400, height: n.height ?? 300 }, { padding: "4%", duration: 500 }) });
      items.push({ label: "Auto layout", hint: "Lay out the region again: stocks and flows in rows, the other variables around them", onSelect: () => {
        useProject.getState().select([nodeId]);
        layoutAndFit({ region: n.data.key });
      } });
      items.push({ label: "Tidy overlaps", hint: "Move overlapping variables apart, as little as possible", onSelect: () => {
        useProject.getState().select([nodeId]);
        void tidyOverlapsSaying({ region: n.data.key }, say);
      } });
      items.push({ label: "Copy region", hint: "The region and everything in it", onSelect: () => void copySelection([nodeId]) });
      items.push({ label: "Duplicate region", onSelect: () => void duplicateSelection([nodeId]) });
      items.push({ label: "Paste here", onSelect: () => void pasteClipboard(rf.screenToFlowPosition({ x: client.x, y: client.y })) });
    } else {
      const v = useProject.getState().vars.get(nodeId);
      if (!v) return;
      title = v.name.replace(/_/g, " ");
      const inSel = snapshot.includes(nodeId);
      items.push({ label: "Rename", onSelect: () => { useProject.getState().select([nodeId]); useCanvas.getState().setEditing(editKey(nodeId)); } });
      if (inSel && snapshot.length > 1) items.push({ label: "Remove from selection", onSelect: () => useProject.getState().select(toggleInSelection(snapshot, nodeId)) });
      else if (!inSel) items.push({ label: snapshot.length ? "Add to selection" : "Select", onSelect: () => useProject.getState().select(toggleInSelection(snapshot, nodeId)) });
      if (v.kind === "flow") items.push({
        label: "Slide along its pipe", hint: "Then drag the valve: it stays on its pipe (Alt+drag with a mouse)",
        onSelect: () => { useProject.getState().select([nodeId]); slideArmed.current = nodeId; setHint("Drag the valve: it slides along its pipe"); },
      });
      const many = inSel && snapshot.length > 1;
      // copy, cut, duplicate: the selection when the node is in it, else the node alone
      const which = many ? snapshot : [nodeId];
      const sel = () => { if (!many) useProject.getState().select([nodeId]); };
      const n2 = many ? ` ${snapshot.length} selected` : "";
      items.push({ label: `Copy${n2}`, onSelect: () => { sel(); void copySelection(which); } });
      items.push({ label: `Cut${n2}`, onSelect: () => void cutSelection(which) });
      items.push({ label: `Duplicate${n2}`, onSelect: () => void duplicateSelection(which) });
      items.push({ label: many ? `Delete ${snapshot.length} selected` : "Delete", danger: true,
        onSelect: () => { const ops = deleteOps(many ? snapshot : [nodeId]); if (ops.length) useProject.getState().send(ops); } });
    }
    setMenu({ at, title, items });
  }, [storeApi, rf, layoutAndFit]);

  const startBox = (hit: LongPressHit) => {
    const start = flowPos({ clientX: hit.client.x, clientY: hit.client.y });
    touch.blockPan(true);
    setDrag({ kind: "box", from: null, start, end: start });
    setHint("Drag to draw a selection box");
    const move = (ev: PointerEvent) => { if (ev.pointerId === hit.pointerId) setDrag((d) => (d ? { ...d, end: flowPos(ev) } : d)); };
    const stop = () => {
      window.removeEventListener("pointermove", move, true);
      window.removeEventListener("pointerup", up, true);
      window.removeEventListener("pointercancel", stop, true);
      touch.blockPan(false);
      cancelDraw.current = null;
      setDrag(null);
      setHint(null);
    };
    const up = (ev: PointerEvent) => {
      if (ev.pointerId !== hit.pointerId) return;
      stop();
      const ids = nodesInBox(storeApi.nodesStore.getState().nodes, start, flowPos(ev));
      useProject.getState().select(boxSelection(useProject.getState().selection, ids, false));
    };
    window.addEventListener("pointermove", move, true);
    window.addEventListener("pointerup", up, true);
    window.addEventListener("pointercancel", stop, true);
    cancelDraw.current = stop;
  };

  const onNodeContextMenu = useCallback((e: React.MouseEvent, n: MapNode) => {
    e.preventDefault();
    if (performance.now() - touch.lastTouch() < 1500) return;   // the browser's long-press: ours opened it
    openMenu(n.id, { x: e.clientX, y: e.clientY });
  }, [openMenu, touch]);

  // fly to a variable (search, lenses)
  const flyTo = useCanvas((s) => s.flyTo);
  useEffect(() => {
    if (!flyTo || !project) return;
    const q = placed[flyTo.id] ?? project.layout.nodes[flyTo.id];
    if (!q) return;
    cameraSeq.current++;
    rf.setCenter(q.x, q.y, { zoom: Math.max(rf.getZoom(), 1.1), duration: 500 });
  }, [flyTo]); // eslint-disable-line react-hooks/exhaustive-deps

  // camera requests (stories)
  const camera = useCanvas((s) => s.camera);
  useEffect(() => {
    if (!camera) return;
    cameraSeq.current++;
    rf.setViewport({ x: camera.x, y: camera.y, zoom: camera.zoom }, { duration: 700 });
  }, [camera, rf]);
  const onMoveEnd = useCallback((e: unknown, vp: { x: number; y: number; zoom: number }) => {
    if (e) viewTouched.current = true;          // the user's own pan or zoom (a fit or a fly has no event)
    useCanvas.setState({ viewport: { x: vp.x, y: vp.y, zoom: vp.zoom } });
    updateVisibleRegions();
  }, [updateVisibleRegions]);

  useCanvasKeys(builder);

  // copy and paste: where a paste goes (the pointer over the map, else the centre of the view) and
  // the component there
  const pointer = useRef<Pt | null>(null);
  useEffect(() => registerMap({
    anchor: (where) => {
      const el = wrapper.current;
      if (!el) return null;
      const r = el.getBoundingClientRect();
      const q = pointer.current;
      const inside = where === "pointer" && q && q.x >= r.left && q.x <= r.right && q.y >= r.top && q.y <= r.bottom;
      const c = inside ? q : { x: r.left + r.width / 2, y: r.top + r.height / 2 };
      return rf.screenToFlowPosition(c);
    },
    target: (at) => {
      const p = useProject.getState().project;
      const sc = builder.current.scene;
      if (!p) return {};
      const { component, region } = componentAt(p, sc?.regionBoxes.values() ?? [], at, sc?.regionOfVar ?? new Map());
      return { ...(component ? { component: component.id } : {}), ...(region ? { region } : {}) };
    },
  }), [rf]);
  const onPointerMove = (e: React.PointerEvent) => { pointer.current = { x: e.clientX, y: e.clientY }; };
  const onPointerLeave = () => { pointer.current = null; };

  // right-click on the empty map: paste there
  const onPaneContextMenu = useCallback((e: React.MouseEvent | MouseEvent) => {
    e.preventDefault();
    const el = wrapper.current;
    if (!el || performance.now() - touch.lastTouch() < 1500) return;
    const r = el.getBoundingClientRect();
    const at = rf.screenToFlowPosition({ x: e.clientX, y: e.clientY });
    const items: MenuItem[] = [{ label: "Paste here", onSelect: () => void pasteClipboard(at) }];
    if (useProject.getState().selection.length) items.push({ label: "Duplicate selection", onSelect: () => void duplicateSelection() });
    setMenu({ at: { x: e.clientX - r.left + 8, y: e.clientY - r.top + 8 }, title: "Map", items });
  }, [rf, touch]);

  // keep the inverse zoom in a CSS variable: collapsed cards scale their text with it
  const onMove = useCallback((_: unknown, vp: { zoom: number }) => {
    if (!DEBUG.has("noinv")) wrapper.current?.style.setProperty("--inv-zoom", String(1 / vp.zoom));
    perf.frame();
    updateVisibleRegions();
  }, [updateVisibleRegions]);

  // the Auto layout button: a menu of what it can lay out (whole map, the selected region, the selection)
  const autoMenu = (e: React.MouseEvent<HTMLButtonElement>) => {
    const el = wrapper.current;
    if (!el) return;
    const s = useProject.getState();
    const r = el.getBoundingClientRect(), b = e.currentTarget.getBoundingClientRect();
    const scope = layoutScopeOf(s.selection, s.vars);
    const items: MenuItem[] = [{ label: "Whole map", hint: "Every region laid out again, regions and modules arranged by their links", onSelect: () => layoutAndFit({ all: true }) }];
    const regions = regionCount(builder.current);
    if (regions > 1) items.push({ label: "Module overview", hint: "Only the regions and modules arranged by their links; what is inside each moves with it", onSelect: () => layoutAndFit({ overview: true }) });
    if (scope && "region" in scope) items.push({ label: `Region: ${regionTitle(s.project!, scope.region)}`, onSelect: () => layoutAndFit(scope) });
    if (scope && "ids" in scope) items.push({ label: `Selection (${scope.ids.length} variables)`, onSelect: () => layoutAndFit(scope) });
    setMenu({ at: { x: b.left - r.left, y: b.top - r.top - 8 }, title: "Auto layout", items });
  };
  const paramMenu = (e: React.MouseEvent<HTMLButtonElement>) => {
    const el = wrapper.current;
    if (!el) return;
    const r = el.getBoundingClientRect(), b = e.currentTarget.getBoundingClientRect();
    const set = useCanvas.getState().setParams;
    const s = useProject.getState();
    const ids = builder.current.scene ? tuckScope(s.selection, s.vars, builder.current.scene.regionOfVar) : undefined;
    const tuck = () => {
      const st = useProject.getState();
      if (!st.project) return;
      const nodesSet = tuckParameters(st.project, st.vars, pos, ids);
      const n = Object.keys(nodesSet).length;
      if (!n) { say("No parameter to tuck: each one needs a variable in its own region that uses it"); return; }
      void st.send([{ op: "layout", set: { nodes: nodesSet } }])
        .then(() => say(`Tucked ${n} parameter${n === 1 ? "" : "s"} beside the variables that use them (Ctrl+Z undoes)`));
    };
    const items: MenuItem[] = [
      { label: "Show", checked: paramView === "shown", onSelect: () => set("shown") },
      { label: "Fade", hint: "Parameters and their arrows drawn faintly", checked: paramView === "faded", onSelect: () => set("faded") },
      { label: "Hide", hint: "Parameters and their arrows not drawn (a selected one still is); the inspector lists the ones a variable uses", checked: paramView === "hidden", onSelect: () => set("hidden") },
      { label: ids === undefined ? "Tuck all beside their users" : `Tuck ${ids.length} beside their users`,
        hint: "Move each parameter close beside the variable that uses it (Ctrl+Z undoes)", onSelect: tuck },
    ];
    setMenu({ at: { x: b.left - r.left, y: b.top - r.top - 8 }, title: "Parameters", items });
  };
  const tidyApart = () => {
    const s = useProject.getState();
    const scope = scopeOf(s.selection, s.vars);
    if (!scope) { s.setError("Tidy overlaps: select a region (click its title) or some variables"); return; }
    void tidyOverlapsSaying(scope, say);
  };

  const selectMode = tool === "select";
  return (
    <div
      ref={wrapper}
      className={`sf-map tool-${tool}${detail ? " zoom-detail" : ""}${motion ? "" : " no-motion"}`}
      onPointerDownCapture={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerLeave={onPointerLeave}
      style={{ ["--inv-zoom" as string]: 1 }}
    >
      <ReactFlow<MapNode, MapEdge>
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        onSelectionChange={onSelectionChange}
        onNodeDragStart={onNodeDragStart}
        onNodeDrag={onNodeDrag}
        onNodeDragStop={onNodeDragStop}
        onPaneClick={onPaneClick}
        onNodeClick={onNodeClick}
        onNodeDoubleClick={onNodeDoubleClick}
        onNodeContextMenu={onNodeContextMenu}
        onPaneContextMenu={onPaneContextMenu}
        onMove={onMove}
        onMoveEnd={onMoveEnd}
        nodeOrigin={[0.5, 0.5]}
        minZoom={MIN_ZOOM}
        maxZoom={MAX_ZOOM}
        onlyRenderVisibleElements={!DEBUG.has("allvisible")}
        nodesDraggable={selectMode}
        nodesConnectable={false}
        elementsSelectable
        panOnDrag={selectMode}
        selectionKeyCode="Shift"
        multiSelectionKeyCode={["Meta", "Control"]}
        deleteKeyCode={null}
        zoomOnDoubleClick={false}
        elevateNodesOnSelect={false}
        elevateEdgesOnSelect={false}
        proOptions={{ hideAttribution: true }}
      >
        {!DEBUG.has("nobg") && <Background gap={24} size={1} />}
        <Controls showInteractive={false} position="bottom-left">
          <ControlButton className={"sf-minimap-toggle" + (minimapOn ? "" : " off")} aria-pressed={minimapOn}
            onClick={() => useCanvas.getState().setMinimap(!minimapOn)}
            title={!minimapOn ? "Show the overview map" : allInView
              ? "Overview map on: it shows when the model is larger than the view (click to turn it off)"
              : "Hide the overview map"}>
            <MinimapIcon />
          </ControlButton>
        </Controls>
        {minimapOn && !allInView && !DEBUG.has("nominimap") && <MiniMap pannable zoomable position="bottom-right" nodeComponent={MiniNode}
          nodeClassName={miniClass} nodeBorderRadius={2} />}
        {drag && <DragPreview drag={drag} />}
      </ReactFlow>
      <div className="sf-map-actions">
        <button className={"sf-motion" + (motion ? "" : " off")} onClick={() => useCanvas.getState().setMotion(!motion)}
          title={motion ? "Flows are animated: click to stop" : "Animate the flows"} aria-pressed={motion}>≋</button>
        <button onClick={autoMenu} aria-haspopup="menu" title="Lay out the whole map, the selected region or the selection again (Ctrl+Z undoes)">Auto layout</button>
        <button className={"sf-params-btn" + (paramView === "shown" ? "" : " " + paramView)} onClick={paramMenu} aria-haspopup="menu"
          title="Show, fade or hide the parameters, or tuck them beside the variables that use them">Parameters{paramView === "shown" ? "" : paramView === "faded" ? " (faded)" : " (hidden)"}</button>
        <button onClick={tidyApart} title="Move the overlapping variables of the selection, or of the selected region, apart: as little as possible, keeping the layout">Tidy overlaps</button>
      </div>
      {runData && runData.time.length > 1 && !collapsed && <TimeBar time={runData.time} />}
      <Navigator builder={builder} version={built} />
      <SearchBox />
      {menu && <NodeMenu menu={menu} onClose={closeMenu} />}
      {hint && <div className="sf-map-hint" role="status">{hint}</div>}
      <NotationDefs />
    </div>
  );
}

/** The overview map's switch: a frame with a smaller frame in its corner. */
function MinimapIcon() {
  return (
    <svg viewBox="0 0 16 16" aria-hidden>
      <rect x="1.5" y="2.5" width="13" height="11" rx="1.5" fill="none" stroke="currentColor" strokeWidth="1.5" />
      <rect x="8" y="8" width="5" height="4" rx="0.5" />
    </svg>
  );
}

/** The time cursor: which moment of the active run the tanks and ribbons show. */
function TimeBar({ time }: { time: number[] }) {
  const idx = useCanvas((s) => s.timeIndex);
  const unit = useProject((s) => s.project?.doc.time.unit ?? "");
  const i = idx === null ? time.length - 1 : Math.min(idx, time.length - 1);
  return (
    <div className="sf-timebar" title="The moment of the run shown in the tanks and ribbons">
      <span>t</span>
      <input type="range" min={0} max={time.length - 1} value={i} aria-label="time"
        onChange={(e) => { const k = Number(e.target.value); useCanvas.getState().setTimeIndex(k === time.length - 1 ? null : k); }} />
      <b>{fmt(time[i])} {unit}</b>
    </div>
  );
}

function DragPreview({ drag }: { drag: DragState }) {
  const { getViewport } = useReactFlow();
  const vp = getViewport();
  const s = { x: drag.start.x * vp.zoom + vp.x, y: drag.start.y * vp.zoom + vp.y };
  const e = { x: drag.end.x * vp.zoom + vp.x, y: drag.end.y * vp.zoom + vp.y };
  return (
    <svg className="sf-drag-preview">
      {drag.kind === "region" || drag.kind === "box" ? (
        <rect className={drag.kind} x={Math.min(s.x, e.x)} y={Math.min(s.y, e.y)} width={Math.abs(e.x - s.x)} height={Math.abs(e.y - s.y)} />
      ) : (
        <line className={drag.kind} x1={s.x} y1={s.y} x2={e.x} y2={e.y} />
      )}
    </svg>
  );
}

/** Shared SVG definitions (patterns, markers) for the notation. */
function NotationDefs() {
  return <svg width="0" height="0" style={{ position: "absolute" }} aria-hidden />;
}

// ---- edits ---------------------------------------------------------------------------

function dropPlaced(ids: string[]) {
  const cur = { ...useCanvas.getState().placed };
  let changed = false;
  for (const id of ids) if (id in cur) { delete cur[id]; changed = true; }
  if (changed) useCanvas.getState().setPlaced(cur);
}

/** How many regions (components and views, not modules) the map draws. */
function regionCount(b: SceneBuilder): number {
  return [...(b.scene?.regionBoxes.keys() ?? [])].filter((k) => !isModule(k)).length;
}

/** Auto layout of `scope` (undoable), then say what happened over the map. */
async function autoLayoutSaying(scope: LayoutScope, b: SceneBuilder, say: (msg: string) => void): Promise<number> {
  const s = useProject.getState();
  if (!s.project || !b.scene) return 0;
  try {
    const n = await autoLayoutScope(s.project, s.vars, scope, b.scene);
    if ("overview" in scope) say(n ? `Arranged ${n} regions by their links (Ctrl+Z puts them back)` : "Nothing to arrange: the model has one region");
    else say(n ? `Laid out ${n} ${n === 1 ? "variable" : "variables"} (Ctrl+Z puts them back)` : "Nothing to lay out here: select a region or at least two variables");
    return n;
  } catch (e) {
    s.setError("Auto layout: " + String(e));
    return 0;
  }
}

/** Tidy overlaps in `scope`, then say what happened over the map. Resolves to how many symbols moved. */
async function tidyOverlapsSaying(scope: OverlapScope, say: (msg: string) => void, afterImport = false): Promise<number> {
  const s = useProject.getState();
  if (!s.project) return 0;
  try {
    const r = await tidyOverlaps(s.project, s.vars, scope);
    const n = `${r.moved} ${r.moved === 1 ? "symbol" : "symbols"}`;
    if (r.moved) say(afterImport ? `The imported diagram had overlaps: moved ${n} apart (Ctrl+Z puts them back)` : `Moved ${n} apart`);
    else if (!afterImport) say("No overlaps here");
    return r.moved;
  } catch (e) {
    s.setError("Tidy overlaps: " + String(e));
    return 0;
  }
}

function addVariableAt(p: Project, kind: VarKind, at: Point, b: SceneBuilder) {
  const sc = b.scene;
  const { component, region } = componentAt(p, sc?.regionBoxes.values() ?? [], at, sc?.regionOfVar ?? new Map());
  if (!component) { useProject.getState().setError("The model has no component to add to"); return; }
  const vars = useProject.getState().vars;
  const name = autoName(kind, component, vars);
  const v = newVariable(kind, name, component, p.doc.inputs);
  const ops: Op[] = [{ op: "addVariable", variable: v, layout: { x: Math.round(at.x), y: Math.round(at.y), ...(region ? { region } : {}) } }];
  useCanvas.getState().setEditing(editKey(v.id));
  useProject.getState().send(ops).then(() => useProject.getState().select([v.id]));
}

function finishFlow(p: Project, from: string | null, start: Point, target: MapNode | undefined, end: Point, b: SceneBuilder) {
  const vars = useProject.getState().vars;
  const src = from && vars.get(from)?.kind === "stock" ? from : null;
  const dst = target && target.type === "stock" ? target.id : null;
  if (src && dst && src === dst) return;
  if (Math.hypot(end.x - start.x, end.y - start.y) < 20 && !(src && dst)) return;
  const L = p.layout;
  const a = src ? L.nodes[src] ?? start : start;
  const z = dst ? L.nodes[dst] ?? end : end;
  const level = Math.abs(a.y - z.y) < 60;
  // valve in the middle of the gap between the two ends' boxes
  const half = (id: string | null) => (id && vars.get(id) ? nodeSize(vars.get(id)!, L.nodes[id]).w / 2 : 17);
  const dir = Math.sign(z.x - a.x) || 1;
  const ax = a.x + dir * half(src), zx = z.x - dir * half(dst);
  const gapX = (ax + zx) / 2;
  // off level: halfway between the ends' box edges facing each other
  const rectOf2 = (id: string | null, p: Point) => (id && vars.get(id) ? { ...p, ...nodeSize(vars.get(id)!, L.nodes[id]) } : null);
  const ra = rectOf2(src, a), rz = rectOf2(dst, z);
  const ea = ra ? clipToRect(ra, z) : a, ez = rz ? clipToRect(rz, a) : z;
  const valve = { x: Math.round(level ? gapX : (ea.x + ez.x) / 2), y: Math.round(level ? a.y : (ea.y + ez.y) / 2) };
  const sc = b.scene;
  const { component, region } = componentAt(p, sc?.regionBoxes.values() ?? [], valve, sc?.regionOfVar ?? new Map());
  if (!component) return;
  const name = autoName("flow", component, vars);
  const v = newVariable("flow", name, component);
  const ops: Op[] = [{ op: "addVariable", variable: v, layout: { ...valve, ...(region ? { region } : {}) } }];
  if (src) ops.push({ op: "connectFlow", stock: src, flow: v.id, direction: "out" });
  if (dst) ops.push({ op: "connectFlow", stock: dst, flow: v.id, direction: "in" });
  const clouds: Record<string, Point> = {};
  if (!src) clouds[cloudKey(v.id, "source")] = { x: Math.round(start.x), y: Math.round(level ? valve.y : start.y) };
  if (!dst) clouds[cloudKey(v.id, "sink")] = { x: Math.round(end.x), y: Math.round(level ? valve.y : end.y) };
  if (Object.keys(clouds).length) ops.push({ op: "layout", set: { clouds } });
  useCanvas.getState().setEditing(editKey(v.id));
  useProject.getState().send(ops).then(() => useProject.getState().select([v.id]));
}

function finishRegion(p: Project, a: Point, z: Point) {
  const w = Math.abs(z.x - a.x), h = Math.abs(z.y - a.y);
  if (w < 60 || h < 40) return;
  let i = 1;
  while (p.doc.components.some((c) => c.id === `component_${i}`)) i++;
  const id = `component_${i}`;
  const title = `Region ${i}`;
  useProject.getState().send([{
    op: "addComponent", component: { id, name: null, title, metadata: {} },
    region: { x: Math.round(Math.min(a.x, z.x)), y: Math.round(Math.min(a.y, z.y)), w: Math.round(w), h: Math.round(h), title },
  }]);
}

/** After a drag: persist positions, pipe routes, region boxes and region membership in one batch. */
function commitMoves(p: Project, moved: Set<string>, rfNodes: MapNode[], b: SceneBuilder, _rf: ReturnType<typeof useReactFlow<MapNode, MapEdge>>,
  regionDrag: Map<string, Point> = new Map(), slid: Map<string, Point[]> = new Map()) {
  const L = p.layout;
  const byId = new Map(rfNodes.map((n) => [n.id, n]));
  const nodesSet: Record<string, NonNullable<Project["layout"]["nodes"][string]>> = {};
  const clouds: Record<string, Point> = {};
  const regions: Record<string, Project["layout"]["regions"][string]> = {};
  const flows: Record<string, { points: Point[] } | null> = {};
  const moveTo = new Map<string, string[]>();
  const sc = b.scene;
  const placedBefore: Record<string, Point> = { ...useCanvas.getState().placed };
  const placedNow: Record<string, Point> = { ...placedBefore };
  const draggedRegions = new Set<string>();
  const newRegionOf = new Map<string, string>();

  // a dragged region moves everything inside it by the same amount, drawn or not (cards hide contents)
  const done = new Set<string>();
  const shiftedFlows = new Set<string>();
  if (sc) for (const [key, start] of regionDrag) {
    const n = byId.get(regionNodeId(key));
    if (!n) continue;
    const dx = Math.round(n.position.x - start.x), dy = Math.round(n.position.y - start.y);
    const inside = new Set([key, ...descendants(sc.hier, key)]);
    for (const k of inside) draggedRegions.add(k);
    if (!dx && !dy) continue;
    for (const [vid, r] of sc.regionOfVar) {
      if (!inside.has(r)) continue;
      const q0 = placedNow[vid] ?? L.nodes[vid];
      if (q0) {
        nodesSet[vid] = { ...(L.nodes[vid] ?? {}), x: q0.x + dx, y: q0.y + dy };
        placedNow[vid] = { x: q0.x + dx, y: q0.y + dy };
      }
      done.add(vid);
      for (const end of ["source", "sink"] as const) {
        const ck = cloudKey(vid, end), c = L.clouds[ck];
        if (c) clouds[ck] = { x: c.x + dx, y: c.y + dy };
        done.add(cloudNodeIdOf(vid, end));
      }
      const fl = L.flows[vid];
      if (fl) flows[vid] = { points: fl.points.map((q) => ({ x: q.x + dx, y: q.y + dy })) };
      shiftedFlows.add(vid);
    }
    for (const k of inside) {
      const old = L.regions[k];
      if (k === key) {
        regions[k] = { ...(old ?? { title: n.type === "region" ? n.data.title : k }), x: Math.round(n.position.x), y: Math.round(n.position.y),
          w: Math.round(n.width ?? old?.w ?? 300), h: Math.round(n.height ?? old?.h ?? 200) };
      } else if (old) regions[k] = { ...old, x: old.x + dx, y: old.y + dy };
      done.add(regionNodeId(k));
    }
  }

  for (const id of moved) {
    if (done.has(id)) continue;
    const n = byId.get(id);
    if (!n) continue;
    const q = { x: Math.round(n.position.x), y: Math.round(n.position.y) };
    if (n.type === "region") {
      const key = n.data.key;
      draggedRegions.add(key);
      const old = L.regions[key];
      regions[key] = { ...(old ?? { title: n.data.title }), x: q.x, y: q.y, w: Math.round(n.width ?? old?.w ?? 300), h: Math.round(n.height ?? old?.h ?? 200) };
    } else if (n.type === "cloud") {
      clouds[id.slice(6)] = q;
      placedNow[id] = q;
    } else {
      nodesSet[id] = { ...(L.nodes[id] ?? {}), x: q.x, y: q.y };
      placedNow[id] = q;
    }
  }
  // region membership: a variable dropped into another region (not when a whole region moved)
  if (sc) for (const id of moved) {
    const n = byId.get(id);
    if (!n || n.type === "region" || n.type === "cloud") continue;
    const cur = sc.regionOfVar.get(id);
    if (cur && draggedRegions.has(cur)) continue;
    const others = [...sc.regionBoxes.values()].filter((x) => x.key !== cur && !isModule(x.key));
    const r = innermostRegion(others, n.position);
    if (!r) continue;
    const curBox = cur ? sc.regionBoxes.get(cur) : undefined;
    if (curBox && innermostRegion([curBox, r], n.position) === curBox) continue;
    newRegionOf.set(id, r.key);
    const isComp = p.doc.components.some((c) => c.id === r.key);
    const v = p.doc.variables.find((x) => x.id === id);
    if (isComp) {
      if (v && v.component !== r.key) moveTo.set(r.key, [...(moveTo.get(r.key) ?? []), id]);
      const nl = { ...nodesSet[id] };
      delete nl.region;
      nodesSet[id] = nl;
    } else nodesSet[id] = { ...nodesSet[id], region: r.key };
  }
  // pipe routes of the flows touching anything that moved
  const touched = new Set<string>();
  if (sc) for (const [f, e] of sc.ends) {
    if (moved.has(f) || (e.source && moved.has(e.source)) || (e.sink && moved.has(e.sink)) ||
      moved.has(`cloud:${f}:source`) || moved.has(`cloud:${f}:sink`)) touched.add(f);
  }
  // Routes are computed from the final positions (React Flow's internal nodes may lag a frame behind)
  // and the measured sizes. The valve always lies on its pipe:
  //  - everything of the flow moved together (multi-select): the saved route is translated, shape kept
  //  - the valve slid along its pipe (Alt-drag): the route it slid on is kept
  //  - otherwise a fresh orthogonal route through the valve, avoiding nearby nodes when it cheaply can
  const before = (id: string): Point | undefined => id.startsWith("cloud:")
    ? placedBefore[id] ?? L.clouds[id.slice(6)] ?? sc?.cloudPos.get(id)
    : placedBefore[id] ?? L.nodes[id];
  const after = (id: string): Point | undefined => id.startsWith("cloud:")
    ? clouds[id.slice(6)] ?? before(id)
    : (nodesSet[id] ? { x: nodesSet[id].x, y: nodesSet[id].y } : undefined) ?? before(id);
  const sizeOf = (id: string): { w: number; h: number } => {
    const n = byId.get(id);
    if (n?.measured?.width && n.measured.height) return { w: n.measured.width, h: n.measured.height };
    if (id.startsWith("cloud:")) return CLOUD;
    const v = p.doc.variables.find((x) => x.id === id);
    return v ? nodeSize(v, L.nodes[id]) : { w: 40, h: 28 };
  };
  const rectAt = (id: string, q: Point): Rect => ({ ...q, ...sizeOf(id) });
  // the region's nodes but these, at their final positions (obstacles for routes and dropped valves)
  const othersIn = (region: string | undefined, skip: string[]): Rect[] => {
    const out: Rect[] = [];
    if (sc) for (const [vid, r] of sc.regionOfVar) {
      if (r !== region || skip.includes(vid)) continue;
      const q = after(vid);
      if (q) out.push(rectAt(vid, q));
    }
    return out;
  };
  // a valve dropped onto a node (even one of its own ends) moves just clear of it: else its pipe would cross it
  if (sc) for (const f of touched) {
    if (!moved.has(f) || shiftedFlows.has(f) || slid.has(f) || !nodesSet[f]) continue;
    const e = sc.ends.get(f)!;
    const ends = [e.source ?? `cloud:${f}:source`, e.sink ?? `cloud:${f}:sink`];
    if (ends.some((id) => moved.has(id))) continue;          // moved with its ends: the pipe keeps its shape
    const obstacles = othersIn(sc.regionOfVar.get(f), [f]);
    for (const id of ends) if (id.startsWith("cloud:")) { const q = after(id); if (q) obstacles.push(rectAt(id, q)); }
    const v = after(f)!;
    const q = clearOf(rectAt(f, v), obstacles);
    if (q.x !== v.x || q.y !== v.y) {
      nodesSet[f] = { ...nodesSet[f], x: Math.round(q.x), y: Math.round(q.y) };
      placedNow[f] = { x: Math.round(q.x), y: Math.round(q.y) };
    }
  }
  // where pipes meet a node: a new route enters elsewhere on the same side rather than share their stub
  const entriesOn = (node: string, except: string): Point[] => {
    const out: Point[] = [];
    if (sc) for (const [g, e] of sc.ends) {
      if (g === except || (e.source !== node && e.sink !== node)) continue;
      const pts = flows[g] === undefined ? L.flows[g]?.points : flows[g]?.points;
      if (pts && pts.length >= 2) out.push(e.source === node ? pts[0] : pts[pts.length - 1]);
    }
    return out;
  };
  for (const f of touched) {
    if (shiftedFlows.has(f)) continue;
    const e = sc!.ends.get(f)!;
    const sid = e.source ?? `cloud:${f}:source`, tid = e.sink ?? `cloud:${f}:sink`;
    const s0 = before(sid), t0 = before(tid), v0 = before(f);
    const s1 = after(sid), t1 = after(tid), v1 = after(f);
    if (!s1 || !t1 || !v1) { if (L.flows[f]) flows[f] = null; continue; }
    const saved = L.flows[f]?.points;
    const d = (a?: Point, b?: Point) => (a && b ? { x: b.x - a.x, y: b.y - a.y } : null);
    const ds = d(s0, s1), dt = d(t0, t1), dv = d(v0, v1);
    const same = ds && dt && dv && ds.x === dv.x && ds.y === dv.y && dt.x === dv.x && dt.y === dv.y;
    let route: Point[];
    if (same && saved && saved.length >= 2) {
      route = saved.map((q) => ({ x: q.x + dv!.x, y: q.y + dv!.y }));
    } else if (slid.has(f) && !moved.has(sid) && !moved.has(tid)) {
      route = slid.get(f)!;
    } else {
      const obstacles = othersIn(sc!.regionOfVar.get(f), [f, sid, tid]);
      const taken = [...(e.source ? entriesOn(e.source, f) : []), ...(e.sink ? entriesOn(e.sink, f) : [])];
      route = freshRoute(rectAt(sid, s1), rectAt(f, v1), rectAt(tid, t1), obstacles, taken);
    }
    flows[f] = { points: route.map((q) => ({ x: Math.round(q.x), y: Math.round(q.y) })) };
  }
  // grow regions that their members now overflow
  if (sc) {
    for (const id of moved) {
      const key = newRegionOf.get(id) ?? sc.regionOfVar.get(id);
      if (!key || draggedRegions.has(key) || !L.regions[key]) continue;
      const n = byId.get(id);
      if (!n || n.type === "region") continue;
      const box = { ...(regions[key] ?? L.regions[key]) };
      const w = (n.measured?.width ?? 60) / 2 + 28, h = (n.measured?.height ?? 24) / 2 + 28;
      const x0 = Math.min(box.x, n.position.x - w), y0 = Math.min(box.y, n.position.y - h - 30);
      const x1 = Math.max(box.x + box.w, n.position.x + w), y1 = Math.max(box.y + box.h, n.position.y + h);
      if (x0 !== box.x || y0 !== box.y || x1 !== box.x + box.w || y1 !== box.y + box.h) {
        regions[key] = { ...box, x: Math.round(x0), y: Math.round(y0), w: Math.round(x1 - x0), h: Math.round(y1 - y0) };
      }
    }
  }
  useCanvas.getState().setPlaced(placedNow);
  const ops: Op[] = [{ op: "layout", set: { nodes: nodesSet, clouds, regions, flows } }];
  for (const [comp, ids] of moveTo) ops.push({ op: "moveToComponent", ids, component: comp });
  useProject.getState().send(ops).finally(() => dropPlaced([...moved]));
}

