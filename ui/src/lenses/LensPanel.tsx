// Lenses: a floating window over the map showing a query's subgraph with its own layout.
// Same nodes and edges as the map, editable through the same operations; positions stay local.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Background, ReactFlow, ReactFlowProvider, useReactFlow,
  type EdgeChangeset, type NodeChangeset, type OnSelectionChangeParams,
} from "@xyflow/react";
import "@xyflow/react/dist/base.css";
import "../canvas/canvas.css";
import "./lens.css";
import type { Lens, LensQuery, Point, Project, VarKind } from "../doc/types";
import { useProject } from "../store/project";
import { nodeTypes, type MapNode } from "../canvas/nodes";
import { edgeTypes, type MapEdge } from "../canvas/edges";
import { SceneBuilder } from "../canvas/build";
import { lensLayout } from "../canvas/lensLayout";
import { regionOf, regionKeys, regionTitle } from "../canvas/model";
import { buildHierarchy } from "../canvas/hierarchy";
import { applyNodeChanges } from "../canvas/rfchanges";
import { editKey, useCanvas } from "../canvas/state";
import { useTool } from "../canvas/tools";
import { requestInsertRef } from "../canvas/events";
import { selectionFromFlow } from "../canvas/selection";
import { swallowClickAfterLift, useTouchGestures } from "../canvas/useTouch";
import { toggleInSelection, type Pt } from "../canvas/touch";
import { NodeMenu, type MenuItem, type MenuState } from "../canvas/NodeMenu";
import { buildGraph, lensMembers, loopPolarity, loopsThrough, OTHER_LOOPS, type Graph } from "./graph";
import { describeQuery, useLens } from "./useLens";
import { Presenter, StoriesSection } from "./Stories";
import { LoopMark } from "./LoopMark";

const KINDS: VarKind[] = ["stock", "flow", "auxiliary", "parameter", "lookup", "data", "initial"];

export function LensPanel() {
  const open = useLens((s) => s.open);
  const project = useProject((s) => s.project);
  if (!project) return null;
  return (
    <>
      {open ? <LensWindow project={project} /> : (
        <button className="sf-lens-toggle sf-btn" onClick={() => useLens.getState().setOpen(true)} title="Lenses: views of part of the model">
          Lenses{project.layout.lenses.length ? ` (${project.layout.lenses.length})` : ""}
        </button>
      )}
      <Presenter project={project} />
    </>
  );
}

function LensWindow({ project }: { project: Project }) {
  const query = useLens((s) => s.query);
  const savedId = useLens((s) => s.savedId);
  const vars = useProject((s) => s.vars);
  const graph = useMemo(() => buildGraph(vars.values()), [vars]);
  return (
    <div className="sf-lens-window" role="dialog" aria-label="Lens">
      <header className="sf-lens-head">
        <span className="sf-lens-title">{query ? (project.layout.lenses.find((l) => l.id === savedId)?.name ?? describeQuery(query)) : "Lenses"}</span>
        {query && <LensHeadActions project={project} query={query} savedId={savedId} />}
        <button className="sf-icon-btn" onClick={() => useLens.getState().setOpen(false)} title="Close">×</button>
      </header>
      <div className="sf-lens-body">
        <LensSidebar project={project} graph={graph} />
        <div className="sf-lens-main">
          {query ? (
            <ReactFlowProvider>
              <LensFlow project={project} graph={graph} query={query} />
            </ReactFlowProvider>
          ) : (
            <div className="sf-lens-empty">Select a variable and ask what drives it, what it affects, or its loops; or filter the model.</div>
          )}
        </div>
      </div>
    </div>
  );
}

function newLensId(lenses: Lens[]): string {
  let i = lenses.length + 1;
  while (lenses.some((l) => l.id === `lens_${i}`)) i++;
  return `lens_${i}`;
}

function LensHeadActions({ project, query, savedId }: { project: Project; query: LensQuery; savedId: string | null }) {
  const lenses = project.layout.lenses;
  const save = () => {
    const name = describeQuery(query);
    const id = newLensId(lenses);
    useProject.getState().send([{ op: "setLenses", lenses: [...lenses, { id, name, query }] }])
      .then(() => useLens.getState().show(query, id));
  };
  const update = () => {
    useProject.getState().send([{ op: "setLenses", lenses: lenses.map((l) => (l.id === savedId ? { ...l, query } : l)) }]);
  };
  const saved = lenses.find((l) => l.id === savedId);
  const changed = saved && JSON.stringify(saved.query) !== JSON.stringify(query);
  return (
    <>
      {query.kind === "neighbourhood" && <HopControls q={query} />}
      {query.kind === "loop" && query.ids.length > 0 && (
        <label className="sf-others" title={`Also draw the other feedback loops through ${query.ids[0]} (the shortest ${OTHER_LOOPS}) round this one`}>
          <input type="checkbox" checked={!!query.others}
            onChange={(e) => useLens.getState().show({ ...query, others: e.target.checked || undefined }, useLens.getState().savedId)} />
          Other loops through {query.ids[0]}
        </label>
      )}
      {!saved && <button className="sf-btn" onClick={save}>Save lens</button>}
      {changed && <button className="sf-btn" onClick={update}>Update “{saved.name}”</button>}
    </>
  );
}

function HopControls({ q }: { q: Extract<LensQuery, { kind: "neighbourhood" }> }) {
  const set = (up: number, down: number) => useLens.getState().show({ ...q, up: Math.max(0, up), down: Math.max(0, down) }, useLens.getState().savedId);
  return (
    <span className="sf-hops" title="Steps upstream (causes) and downstream (effects)">
      ↑<button onClick={() => set(q.up - 1, q.down)}>−</button>{q.up}<button onClick={() => set(q.up + 1, q.down)}>+</button>
      ↓<button onClick={() => set(q.up, q.down - 1)}>−</button>{q.down}<button onClick={() => set(q.up, q.down + 1)}>+</button>
    </span>
  );
}

// ---- sidebar: saved lenses, quick actions, filter -------------------------------------------

function LensSidebar({ project, graph }: { project: Project; graph: Graph }) {
  const selection = useProject((s) => s.selection);
  const vars = useProject((s) => s.vars);
  const sel = selection.find((id) => vars.has(id)) ?? null;
  const [loopsFor, setLoopsFor] = useState<string | null>(null);
  const [pathTo, setPathTo] = useState("");
  const show = useLens((s) => s.show);
  const loops = useMemo(() => (loopsFor && graph.out.has(loopsFor) ? loopsThrough(graph, loopsFor, 60) : []), [graph, loopsFor]);
  const lenses = project.layout.lenses;
  const savedId = useLens((s) => s.savedId);

  return (
    <aside className="sf-lens-side">
      <section>
        <h4>Saved lenses</h4>
        {lenses.length === 0 && <p className="sf-muted">None yet: open one below and save it.</p>}
        <ul className="sf-lens-list">
          {lenses.map((l) => <SavedLens key={l.id} lens={l} lenses={lenses} active={l.id === savedId} />)}
        </ul>
      </section>
      <section>
        <h4>Selected: {sel ? <code>{sel}</code> : <span className="sf-muted">nothing</span>}</h4>
        <div className="sf-quick">
          <button className="sf-btn" disabled={!sel} onClick={() => sel && show({ kind: "neighbourhood", of: sel, up: 2, down: 0 })}>What drives this?</button>
          <button className="sf-btn" disabled={!sel} onClick={() => sel && show({ kind: "neighbourhood", of: sel, up: 0, down: 2 })}>What does this affect?</button>
          <button className="sf-btn" disabled={!sel} onClick={() => setLoopsFor(sel)}>Loops through this</button>
          <form className="sf-path" onSubmit={(e) => { e.preventDefault(); if (sel && vars.has(pathTo)) show({ kind: "path", from: sel, to: pathTo }); }}>
            <input list="sf-var-ids" placeholder="Path to…" value={pathTo} disabled={!sel} onChange={(e) => setPathTo(e.target.value)} />
            <datalist id="sf-var-ids">{[...vars.keys()].slice(0, 3000).map((id) => <option key={id} value={id} />)}</datalist>
            <button className="sf-btn" disabled={!sel || !vars.has(pathTo)}>Go</button>
          </form>
        </div>
        {loopsFor && (
          <div className="sf-loops">
            <div className="sf-muted">{loops.length ? `${loops.length}${loops.length >= 60 ? "+" : ""} loop${loops.length === 1 ? "" : "s"} through ${loopsFor}` : `No feedback loop through ${loopsFor}`}</div>
            <ul>
              {loops.map((l, i) => {
                const pol = loopPolarity(graph, l);
                return (
                  <li key={i} onClick={() => show({ kind: "loop", ids: l })} title={l.join(" → ")}>
                    <span className={`sf-pol sf-pol-${pol === "+" ? "pos" : pol === "-" ? "neg" : "unk"}`}>{pol === "+" ? "R" : pol === "-" ? "B" : "?"}</span>
                    <span>{l.length} vars</span>
                    <span className="sf-muted sf-ellipsis">{l.slice(0, 4).join(" → ")}{l.length > 4 ? " …" : ""}</span>
                  </li>
                );
              })}
            </ul>
          </div>
        )}
      </section>
      <FilterForm project={project} />
      <StoriesSection project={project} />
    </aside>
  );
}

function SavedLens({ lens, lenses, active }: { lens: Lens; lenses: Lens[]; active: boolean }) {
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(lens.name);
  const commit = () => {
    setEditing(false);
    if (name.trim() && name !== lens.name) useProject.getState().send([{ op: "setLenses", lenses: lenses.map((l) => (l.id === lens.id ? { ...l, name: name.trim() } : l)) }]);
  };
  return (
    <li className={active ? "active" : ""}>
      {editing ? (
        <input autoFocus value={name} onChange={(e) => setName(e.target.value)} onBlur={commit}
          onKeyDown={(e) => { if (e.key === "Enter") commit(); if (e.key === "Escape") setEditing(false); }} />
      ) : (
        <span className="sf-lens-name" onClick={() => useLens.getState().show(lens.query, lens.id)} onDoubleClick={() => { setName(lens.name); setEditing(true); }}
          onContextMenu={(e) => { e.preventDefault(); setName(lens.name); setEditing(true); }}
          title={`${describeQuery(lens.query)} — double-click (or long-press) to rename`}>{lens.name}</span>
      )}
      <button className="sf-icon-btn" title="Delete lens" onClick={() => {
        useProject.getState().send([{ op: "setLenses", lenses: lenses.filter((l) => l.id !== lens.id) }]);
        if (useLens.getState().savedId === lens.id) useLens.getState().show(lens.query, null);
      }}>×</button>
    </li>
  );
}

function FilterForm({ project }: { project: Project }) {
  const [kinds, setKinds] = useState<VarKind[]>([]);
  const [comp, setComp] = useState("");
  const [unit, setUnit] = useState("");
  const [text, setText] = useState("");
  const [dim, setDim] = useState("");
  const regions = regionKeys(project);
  const modules = buildHierarchy(project).modules.slice().sort();
  return (
    <section>
      <h4>Filter</h4>
      <form className="sf-filter" onSubmit={(e) => {
        e.preventDefault();
        const q: LensQuery = { kind: "filter" };
        if (kinds.length) q.kinds = kinds;
        if (comp) q.components = [comp];
        if (unit.trim()) q.unit = unit.trim();
        if (text.trim()) q.text = text.trim();
        if (dim) q.dims = [dim];
        useLens.getState().show(q);
      }}>
        <div className="sf-kinds">
          {KINDS.map((k) => (
            <label key={k}><input type="checkbox" checked={kinds.includes(k)} onChange={(e) => setKinds(e.target.checked ? [...kinds, k] : kinds.filter((x) => x !== k))} />{k}</label>
          ))}
        </div>
        <select value={comp} onChange={(e) => setComp(e.target.value)}>
          <option value="">any module / component</option>
          {modules.length > 0 && <optgroup label="Modules">
            {modules.map((m) => <option key={m} value={m}>{"\u00a0\u00a0".repeat(m.split("/").length - 1)}{regionTitle(project, m)}</option>)}
          </optgroup>}
          <optgroup label="Components and views">
            {regions.map((r) => <option key={r} value={r}>{regionTitle(project, r)}</option>)}
          </optgroup>
        </select>
        <select value={dim} onChange={(e) => setDim(e.target.value)}>
          <option value="">any dimensions</option>
          {project.doc.dimensions.map((d) => <option key={d.name} value={d.name}>{d.name}</option>)}
        </select>
        <input placeholder="unit (exact)" value={unit} onChange={(e) => setUnit(e.target.value)} />
        <input placeholder="text in name, title, description" value={text} onChange={(e) => setText(e.target.value)} />
        <button className="sf-btn">Show</button>
      </form>
    </section>
  );
}

// ---- the lens drawing ----------------------------------------------------------------------

function LensFlow({ project, graph, query }: { project: Project; graph: Graph; query: LensQuery }) {
  const vars = useProject((s) => s.vars);
  const selection = useProject((s) => s.selection);
  const rf = useReactFlow<MapNode, MapEdge>();
  const builder = useRef(new SceneBuilder());
  const L = project.layout;
  const groupOf = useMemo(() => {
    const g = new Map(project.doc.components.map((c) => [c.id, c.group]));
    return (v: { component: string }) => g.get(v.component);
  }, [project.doc.components]);
  const members = useMemo(() => lensMembers(graph, vars, query, (v) => regionOf(v, L), groupOf), [graph, vars, query, L, groupOf]);
  // re-layout when the drawn structure changes, not on every edit
  const structure = useMemo(() => {
    const ids = [...members.ids].sort();
    const set = members.ids;
    return ids.map((id) => {
      const v = vars.get(id)!;
      const deps = (v.deps ?? []).filter((d) => set.has(d)).sort().join(",");
      return `${id}:${v.kind}:${deps}:${(v.inflows ?? []).join(",")}:${(v.outflows ?? []).join(",")}`;
    }).join("|");
  }, [members, vars]);
  const [positions, setPositions] = useState<Map<string, Point> | null>(null);
  // a loop lens: the circle (its middle gets the polarity mark) and the bends that keep the arrows on it
  const [circle, setCircle] = useState<{ at: Point; r: number; bends: Record<string, number> } | null>(null);
  const [tooMany, setTooMany] = useState(false);
  const loopKey = members.loop?.join(" ") ?? "";
  useEffect(() => {
    let live = true;
    const ids = [...members.ids];
    if (ids.length > 600) { setTooMany(true); setPositions(new Map()); setCircle(null); return; }
    setTooMany(false);
    lensLayout(ids, useProject.getState().vars, members.focus, members.loop).then((r) => {
      if (!live) return;
      setPositions(r.positions);
      setCircle(r.circle ? { at: { x: r.circle.x, y: r.circle.y }, r: r.circle.r, bends: r.bends ?? {} } : null);
    });
    return () => { live = false; };
  }, [structure, loopKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const polarity = useMemo(() => (query.kind === "loop" ? loopPolarity(graph, query.ids) : null), [graph, query]);

  const focusRegion = useMemo(() => {
    const f = members.focus[0] && vars.get(members.focus[0]);
    return f ? regionOf(f, L) : null;
  }, [members, vars, L]);

  // (a loop's arrows follow its circle: their bends come from the layout, not from the map)
  const lensProject = useMemo(() => ({
    ...project, layout: { ...L, clouds: {}, flows: {}, regions: {}, ...(circle ? { links: Object.fromEntries(Object.entries(circle.bends).map(([k, bend]) => [k, { bend }])) } : {}) },
  }), [project, L, circle]);
  const selSet = useMemo(() => new Set(selection), [selection]);
  const built = useMemo(() => {
    if (!positions) return { nodes: [] as MapNode[], edges: [] as MapEdge[] };
    return builder.current.build({
      project: lensProject, vars, pos: (id) => positions.get(id), selection: selSet, level: null,
      only: members.ids, withRegions: false, editableBends: false, scope: "lens",
      ghost: focusRegion ? (id) => { const v = vars.get(id); return !!v && regionOf(v, L) !== focusRegion; } : undefined,
    });
  }, [positions, lensProject, vars, selSet, members, focusRegion, L]);

  const [nodes, setNodes] = useState<MapNode[]>([]);
  const [edges, setEdges] = useState<MapEdge[]>([]);
  useEffect(() => { setNodes(built.nodes); setEdges(built.edges); }, [built]);
  useEffect(() => {
    if (positions?.size) requestAnimationFrame(() => rf.fitView({ padding: "11%", maxZoom: 1.2 }));
  }, [positions, rf]);

  const onNodesChange = useCallback((changes: NodeChangeset<MapNode>) => {
    setNodes((ns) => { const next = applyNodeChanges(changes, ns); builder.current.adopt(next); return next; });
  }, []);
  const onEdgesChange = useCallback((changes: EdgeChangeset<MapEdge>) => setEdges((es) => changes.applyTo(es)), []);
  // empty events (the lens mounting, its nodes being rebuilt) never clear the selection: a pane click does
  const onSelectionChange = useCallback(({ nodes: sel, edges: selEdges }: OnSelectionChangeParams<MapNode, MapEdge>) => {
    const next = selectionFromFlow(sel, selEdges, useProject.getState().selection, false);
    if (next) useProject.getState().select(next);
  }, []);
  const onPaneClick = useCallback(() => {
    if (useTool.getState().tool === "select" && useProject.getState().selection.length) useProject.getState().select([]);
  }, []);
  // dragging in a lens moves things in the lens only
  const onNodeDragStop = useCallback((_e: unknown, _n: MapNode, dragged: MapNode[]) => {
    setPositions((cur) => {
      const next = new Map(cur ?? []);
      for (const n of dragged) next.set(n.id, { x: n.position.x, y: n.position.y });
      return next;
    });
  }, []);

  // link tool inside a lens: drag from A to B → edit B's equation with A inserted
  const tool = useTool((s) => s.tool);
  const onPointerDown = (e: React.PointerEvent) => {
    if (useTool.getState().tool !== "link" || e.button !== 0 || !e.isPrimary) return;
    const nodeAt = (x: number, y: number) => document.elementFromPoint(x, y)?.closest(".sf-lens-flow .react-flow__node")?.getAttribute("data-id") ?? null;
    const from = nodeAt(e.clientX, e.clientY);
    if (!from || !vars.has(from)) return;
    e.preventDefault(); e.stopPropagation();
    const up = (ev: PointerEvent) => {
      window.removeEventListener("pointerup", up);
      const to = nodeAt(ev.clientX, ev.clientY);
      if (to && to !== from && vars.has(to)) { useProject.getState().select([to]); requestInsertRef(to, from); }
      if (!ev.shiftKey) useTool.getState().setTool("select");
    };
    window.addEventListener("pointerup", up);
  };

  // touch: pinch in every tool, long-press a node for its menu (right-click with a mouse)
  const root = useRef<HTMLDivElement>(null);
  const [menu, setMenu] = useState<MenuState | null>(null);
  const closeMenu = useCallback(() => setMenu(null), []);
  const openMenu = (id: string, client: Pt) => {
    const v = useProject.getState().vars.get(id), el = root.current;
    if (!v || !el) return;
    const r = el.getBoundingClientRect();
    const snapshot = useProject.getState().selection;
    const inSel = snapshot.includes(id);
    const items: MenuItem[] = [
      { label: "Rename", onSelect: () => { useProject.getState().select([id]); useCanvas.getState().setEditing(editKey(id, "lens")); } },
      { label: "Show on map", onSelect: () => { useProject.getState().select([id]); useCanvas.getState().requestFly(id); } },
    ];
    if (inSel && snapshot.length > 1) items.push({ label: "Remove from selection", onSelect: () => useProject.getState().select(toggleInSelection(snapshot, id)) });
    else if (!inSel) items.push({ label: snapshot.length ? "Add to selection" : "Select", onSelect: () => useProject.getState().select(toggleInSelection(snapshot, id)) });
    setMenu({ at: { x: client.x - r.left + 8, y: client.y - r.top + 8 }, title: v.name.replace(/_/g, " "), items });
  };
  const touch = useTouchGestures({
    root,
    getViewport: () => rf.getViewport(),
    setViewport: (vp) => { void rf.setViewport(vp); },
    minZoom: 0.05, maxZoom: 3,
    nativePan: () => useTool.getState().tool === "select",
    longPress: () => useTool.getState().tool === "select",
    onLongPress: (hit) => {
      if (!hit.nodeId) return;
      swallowClickAfterLift(hit.pointerId);
      openMenu(hit.nodeId, hit.client);
    },
  });

  return (
    <div ref={root} className={`sf-lens-flow tool-${tool}`} onPointerDownCapture={onPointerDown}>
      {tooMany && <div className="sf-lens-note">{members.ids.size} variables: too many to draw in a lens. Narrow the filter.</div>}
      {!tooMany && positions && members.ids.size === 0 && <div className="sf-lens-note">Nothing matches.</div>}
      <ReactFlow<MapNode, MapEdge>
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        onSelectionChange={onSelectionChange}
        onPaneClick={onPaneClick}
        onNodeDragStop={onNodeDragStop}
        onNodeDoubleClick={(_e, n) => { if (n.type !== "cloud" && n.type !== "region") useCanvas.getState().setEditing(editKey(n.id, "lens")); }}
        onNodeContextMenu={(e, n) => {
          e.preventDefault();
          if (performance.now() - touch.lastTouch() > 1500 && n.type !== "cloud" && n.type !== "region") openMenu(n.id, { x: e.clientX, y: e.clientY });
        }}
        onPaneContextMenu={(e) => e.preventDefault()}
        nodeOrigin={[0.5, 0.5]}
        minZoom={0.05}
        maxZoom={3}
        nodesDraggable={tool === "select"}
        panOnDrag={tool === "select"}
        nodesConnectable={false}
        deleteKeyCode={null}
        selectionKeyCode="Shift"
        multiSelectionKeyCode={["Meta", "Control"]}
        zoomOnDoubleClick={false}
        elevateNodesOnSelect={false}
        elevateEdgesOnSelect={false}
        proOptions={{ hideAttribution: true }}
      >
        <Background gap={24} size={1} />
        {circle && polarity && <LoopMark at={circle.at} pol={polarity} size={Math.round(Math.max(56, Math.min(150, circle.r * 0.55)))} />}
      </ReactFlow>
      {menu && <NodeMenu menu={menu} onClose={closeMenu} />}
      <div className="sf-lens-foot">
        <span className="sf-muted">{members.ids.size} variables · faded = other regions · positions here don't move the map</span>
        {members.focus[0] && <button className="sf-btn" onClick={() => { useProject.getState().select([members.focus[0]]); useCanvas.getState().requestFly(members.focus[0]); }}>Show on map</button>}
      </div>
    </div>
  );
}
