// The one map: regions with semantic zoom, the stock-and-flow notation, editing with tools.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Background, Controls, MiniMap, ReactFlow, ReactFlowProvider, useReactFlow, useReactFlowStoreApi, useViewportStore,
  type NodeChangeset, type EdgeChangeset, type OnSelectionChangeParams,
} from "@xyflow/react";
import "@xyflow/react/dist/base.css";
import "./canvas.css";
import type { Op, Point, Project, VarKind } from "../doc/types";
import { useProject } from "../store/project";
import { useTool, type Tool } from "./tools";
import { editKey, useCanvas } from "./state";
import { nodeTypes, type MapNode } from "./nodes";
import { edgeTypes, rectOf, type MapEdge } from "./edges";
import { SceneBuilder, type RegionBox } from "./build";
import { autoName, cloudKey, newVariable } from "./model";
import { clipToRect, nodeSize, pipeRoute } from "./geometry";
import { planPlacement, unplaced } from "./autolayout";
import { SearchBox } from "./SearchBox";
import { useCanvasKeys } from "./keys";
import { tidyUp } from "./tidy";
import { perf } from "./perf";
import { fmt, useRunViewSync } from "./runView";
import { applyNodeChanges } from "./rfchanges";
import { requestInsertRef } from "./events";

const DEBUG = new URLSearchParams(typeof location !== "undefined" ? location.search : "");

/** Below this zoom, regions collapse to cards. */
export const COLLAPSE_ZOOM = 0.45;
/** From this zoom on, parameters show their value after the name. */
export const DETAIL_ZOOM = 0.9;

const VAR_TOOLS: Partial<Record<Tool, VarKind>> = { stock: "stock", auxiliary: "auxiliary", parameter: "parameter", lookup: "lookup" };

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
  const r = innermostRegion(boxes, at);
  const comps = p.doc.components;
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
  kind: "flow" | "link" | "region";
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
  const collapsed = useViewportStore((s) => s.transform[2] < COLLAPSE_ZOOM);
  const detail = useViewportStore((s) => s.transform[2] >= DETAIL_ZOOM);
  const motion = useCanvas((s) => s.motion);
  const runData = useRunViewSync();
  const rf = useReactFlow<MapNode, MapEdge>();
  const storeApi = useReactFlowStoreApi<MapNode, MapEdge>();
  const builder = useRef(new SceneBuilder());
  const wrapper = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<DragState | null>(null);
  const draggingIds = useRef<Set<string>>(new Set());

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
    if (!project) return { nodes: [] as MapNode[], edges: [] as MapEdge[] };
    const t0 = performance.now();
    const L = project.layout;
    const pos = (id: string): Point | undefined => {
      if (id.startsWith("cloud:")) return placed[id] ?? L.clouds[id.slice(6)];
      return placed[id] ?? L.nodes[id];
    };
    const r = builder.current.build({
      project, vars, pos, selection: selSet, collapsed, withRegions: true,
      regionVisible: visibleRegions ? (k) => visibleRegions.has(k) : undefined,
    });
    perf.record("build", performance.now() - t0, r.nodes.length + r.edges.length);
    return r;
  }, [project, vars, placed, selSet, collapsed, visibleRegions]);

  const [nodes, setNodes] = useState<MapNode[]>([]);
  const [edges, setEdges] = useState<MapEdge[]>([]);
  useEffect(() => {
    const keep = draggingIds.current;
    if (!keep.size) { setNodes(built.nodes); }
    else setNodes((prev) => {
      const old = new Map(prev.map((n) => [n.id, n]));
      return built.nodes.map((n) => (keep.has(n.id) && old.get(n.id) ? old.get(n.id)! : n));
    });
    setEdges(built.edges);
  }, [built]);

  useEffect(() => { updateVisibleRegions(); }, [project, updateVisibleRegions]);

  // fit the view once per loaded project
  const fitted = useRef<Project | null>(null);
  useEffect(() => {
    if (!project || !nodes.length) return;
    const f = fitted.current;
    if (f && f.name === project.name && f.path === project.path && project.version >= f.version) return;
    fitted.current = project;
    requestAnimationFrame(() => rf.fitView({ padding: 0.12, duration: 0, maxZoom: 1.1 }).then(updateVisibleRegions));
  }, [project, nodes.length, rf, updateVisibleRegions]);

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
      await useProject.getState().send([{ op: "layout", set: { nodes: nodesSet, clouds, regions } }]);
      dropPlaced([...Object.keys(nodesSet), ...Object.keys(clouds).map((k) => "cloud:" + k)]);
    })().catch((e) => { placing.current = false; useProject.getState().setError(String(e)); });
  }, [project, vars, placed]);

  // ---- React Flow change handling --------------------------------------------------
  const onNodesChange = useCallback((changes: NodeChangeset<MapNode>) => {
    if (import.meta.env.DEV) for (const c of changes) perf.record("change:" + c.type, 0);
    setNodes((ns) => {
      const before = new Map(ns.map((n) => [n.id, n]));
      let next = applyNodeChanges(changes, ns);
      // dragging a region drags its members
      const shifts = new Map<string, Point>();
      for (const n of next) {
        if (n.type !== "region" || !n.dragging) continue;
        const b = before.get(n.id);
        if (!b) continue;
        const dx = n.position.x - b.position.x, dy = n.position.y - b.position.y;
        if (dx || dy) shifts.set(n.data.key, { x: dx, y: dy });
      }
      if (shifts.size) {
        const rov = builder.current.scene?.regionOfVar;
        next = next.map((n) => {
          if (n.type === "region") return n;
          const vid = n.type === "cloud" ? n.data.flow : n.id;
          const s = shifts.get(rov?.get(vid) ?? "");
          return s ? { ...n, position: { x: n.position.x + s.x, y: n.position.y + s.y } } : n;
        });
      }
      builder.current.adopt(next);
      return next;
    });
  }, []);

  const onEdgesChange = useCallback((changes: EdgeChangeset<MapEdge>) => {
    setEdges((es) => changes.applyTo(es));
  }, []);

  const onSelectionChange = useCallback(({ nodes: sel, edges: selEdges }: OnSelectionChangeParams<MapNode, MapEdge>) => {
    const ids = sel.filter((n) => n.type !== "cloud").map((n) => n.id);
    for (const e of selEdges) if (e.type === "pipe") ids.push(e.data!.flow);
    const cur = useProject.getState().selection;
    const uniq = [...new Set(ids)];
    if (uniq.length === cur.length && uniq.every((x, i) => x === cur[i])) return;
    if (!uniq.length && selEdges.length) return; // a link edge selected: keep the variable selection
    useProject.getState().select(uniq);
  }, []);

  const onNodeDragStart = useCallback((_e: unknown, _n: MapNode, dragged: MapNode[]) => {
    draggingIds.current = new Set(dragged.map((n) => n.id));
    const rov = builder.current.scene?.regionOfVar;
    for (const n of dragged) if (n.type === "region") {
      for (const [id, r] of rov ?? []) if (r === n.data.key) draggingIds.current.add(id);
      for (const m of storeApi.nodesStore.getState().nodes) if (m.type === "cloud" && rov?.get(m.data.flow) === n.data.key) draggingIds.current.add(m.id);
    }
  }, [storeApi]);

  const onNodeDragStop = useCallback(() => {
    const p = useProject.getState().project;
    const moved = draggingIds.current;
    draggingIds.current = new Set();
    if (!p || !moved.size) return;
    commitMoves(p, moved, storeApi.nodesStore.getState().nodes, builder.current, rf);
  }, [storeApi, rf]);

  // ---- tools: click to add, drag for flows/links/regions ---------------------------
  const flowPos = useCallback((e: { clientX: number; clientY: number }) => rf.screenToFlowPosition({ x: e.clientX, y: e.clientY }), [rf]);

  const onPaneClick = useCallback((e: React.MouseEvent) => {
    const kind = VAR_TOOLS[useTool.getState().tool];
    const p = useProject.getState().project;
    if (!kind || !p) return;
    const at = flowPos(e);
    addVariableAt(p, kind, at, builder.current);
    if (!e.shiftKey) useTool.getState().setTool("select");
  }, [flowPos]);

  const nodeUnder = (e: { clientX: number; clientY: number }): MapNode | undefined => {
    const el = document.elementFromPoint(e.clientX, e.clientY)?.closest(".react-flow__node");
    const id = el?.getAttribute("data-id");
    return id ? storeApi.nodesStore.getState().nodes.find((n) => n.id === id) : undefined;
  };

  const onPointerDown = (e: React.PointerEvent) => {
    const t = useTool.getState().tool;
    if (e.button !== 0 || (t !== "flow" && t !== "link" && t !== "region")) return;
    if ((e.target as Element).closest(".react-flow__controls, .react-flow__minimap, .sf-search")) return;
    const n = nodeUnder(e);
    const at = flowPos(e);
    if (t === "link" && (!n || n.type === "region" || n.type === "cloud")) return;
    const from = t === "region" ? null : n && n.type !== "region" ? n.id : null;
    e.preventDefault();
    e.stopPropagation();
    const st: DragState = { kind: t, from, start: at, end: at };
    setDrag(st);
    const move = (ev: PointerEvent) => setDrag((d) => (d ? { ...d, end: flowPos(ev) } : d));
    const up = (ev: PointerEvent) => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      setDrag(null);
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
  };

  const onNodeDoubleClick = useCallback((_e: React.MouseEvent, n: MapNode) => {
    if (n.type === "region") {
      if (n.data.collapsed) rf.fitBounds({ x: n.position.x, y: n.position.y, width: n.width ?? 400, height: n.height ?? 300 }, { padding: 0.08, duration: 500 });
      return;
    }
    if (n.type === "cloud") return;
    useCanvas.getState().setEditing(editKey(n.id));
  }, [rf]);

  // fly to a variable (search, lenses)
  const flyTo = useCanvas((s) => s.flyTo);
  useEffect(() => {
    if (!flyTo || !project) return;
    const q = placed[flyTo.id] ?? project.layout.nodes[flyTo.id];
    if (!q) return;
    rf.setCenter(q.x, q.y, { zoom: Math.max(rf.getZoom(), 1.1), duration: 500 });
  }, [flyTo]); // eslint-disable-line react-hooks/exhaustive-deps

  // camera requests (stories)
  const camera = useCanvas((s) => s.camera);
  useEffect(() => {
    if (camera) rf.setViewport({ x: camera.x, y: camera.y, zoom: camera.zoom }, { duration: 700 });
  }, [camera, rf]);
  const onMoveEnd = useCallback((_: unknown, vp: { x: number; y: number; zoom: number }) => {
    useCanvas.setState({ viewport: { x: vp.x, y: vp.y, zoom: vp.zoom } });
    updateVisibleRegions();
  }, [updateVisibleRegions]);

  useCanvasKeys(builder);

  // keep the inverse zoom in a CSS variable: collapsed cards scale their text with it
  const onMove = useCallback((_: unknown, vp: { zoom: number }) => {
    if (!DEBUG.has("noinv")) wrapper.current?.style.setProperty("--inv-zoom", String(1 / vp.zoom));
    perf.frame();
    updateVisibleRegions();
  }, [updateVisibleRegions]);

  const tidy = () => {
    const p = useProject.getState().project;
    if (p) tidyUp(p, useProject.getState().vars, useProject.getState().selection, builder.current);
  };

  const selectMode = tool === "select";
  return (
    <div
      ref={wrapper}
      className={`sf-map tool-${tool}${detail ? " zoom-detail" : ""}${motion ? "" : " no-motion"}`}
      onPointerDownCapture={onPointerDown}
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
        onNodeDragStop={onNodeDragStop}
        onPaneClick={onPaneClick}
        onNodeDoubleClick={onNodeDoubleClick}
        onMove={onMove}
        onMoveEnd={onMoveEnd}
        nodeOrigin={[0.5, 0.5]}
        minZoom={0.03}
        maxZoom={4}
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
        proOptions={{ hideAttribution: true }}
      >
        {!DEBUG.has("nobg") && <Background gap={24} size={1} />}
        <Controls showInteractive={false} position="bottom-left" />
        {!DEBUG.has("nominimap") && <MiniMap pannable zoomable position="bottom-right" nodeStrokeWidth={2}
          nodeColor={(n) => (n.type === "region" ? "var(--island)" : n.type === "stock" ? "var(--stock)" : "var(--link)")} />}
        {drag && <DragPreview drag={drag} />}
      </ReactFlow>
      <div className="sf-map-actions">
        <button className={"sf-motion" + (motion ? "" : " off")} onClick={() => useCanvas.getState().setMotion(!motion)}
          title={motion ? "Flows are animated: click to stop" : "Animate the flows"} aria-pressed={motion}>≋</button>
        <button onClick={tidy} title="Lay out the selection, or the selected region, again">Tidy up</button>
        <span className="sf-zoom-hint">{collapsed ? "Zoom in to edit regions" : ""}</span>
      </div>
      {runData && runData.time.length > 1 && !collapsed && <TimeBar time={runData.time} />}
      <SearchBox />
      <NotationDefs />
    </div>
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
      {drag.kind === "region" ? (
        <rect x={Math.min(s.x, e.x)} y={Math.min(s.y, e.y)} width={Math.abs(e.x - s.x)} height={Math.abs(e.y - s.y)} />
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

function addVariableAt(p: Project, kind: VarKind, at: Point, b: SceneBuilder) {
  const sc = b.scene;
  const { component, region } = componentAt(p, sc?.regionBoxes.values() ?? [], at, sc?.regionOfVar ?? new Map());
  if (!component) { useProject.getState().setError("The model has no component to add to"); return; }
  const vars = useProject.getState().vars;
  const name = autoName(kind, component, vars);
  const v = newVariable(kind, name, component);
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
function commitMoves(p: Project, moved: Set<string>, rfNodes: MapNode[], b: SceneBuilder, rf: ReturnType<typeof useReactFlow<MapNode, MapEdge>>) {
  const L = p.layout;
  const byId = new Map(rfNodes.map((n) => [n.id, n]));
  const nodesSet: Record<string, NonNullable<Project["layout"]["nodes"][string]>> = {};
  const clouds: Record<string, Point> = {};
  const regions: Record<string, Project["layout"]["regions"][string]> = {};
  const flows: Record<string, { points: Point[] } | null> = {};
  const moveTo = new Map<string, string[]>();
  const sc = b.scene;
  const placedNow: Record<string, Point> = { ...useCanvas.getState().placed };
  const draggedRegions = new Set<string>();
  const newRegionOf = new Map<string, string>();

  for (const id of moved) {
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
    const others = [...sc.regionBoxes.values()].filter((x) => x.key !== cur);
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
  for (const f of touched) {
    const e = sc!.ends.get(f)!;
    const s = rectOf(rf.getInternalNode(e.source ?? `cloud:${f}:source`));
    const t = rectOf(rf.getInternalNode(e.sink ?? `cloud:${f}:sink`));
    const v = rectOf(rf.getInternalNode(f));
    if (s && t && v) {
      flows[f] = { points: pipeRoute(s, v, t).map((q) => ({ x: Math.round(q.x), y: Math.round(q.y) })) };
    } else if (L.flows[f]) flows[f] = null;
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

