// The tree navigator: modules → submodules → components, with counts. Click flies to one,
// double-click zooms to fit it.
import { useMemo, useState, type RefObject } from "react";
import { useReactFlow } from "@xyflow/react";
import { useProject } from "../store/project";
import type { SceneBuilder } from "./build";
import { isModule } from "./hierarchy";
import { regionNodeId, regionTitle } from "./model";

interface TreeNode { key: string; title: string; children: TreeNode[]; vars: number; components: number }

export function Navigator({ builder, version }: { builder: RefObject<SceneBuilder>; version: unknown }) {
  const project = useProject((s) => s.project);
  const selection = useProject((s) => s.selection);
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [folded, setFolded] = useState<Set<string>>(new Set());
  const rf = useReactFlow();

  const tree = useMemo(() => {
    const sc = builder.current?.scene;
    if (!project || !sc) return [];
    const h = sc.hier;
    const varCount = new Map<string, number>();
    for (const r of sc.regionOfVar.values()) varCount.set(r, (varCount.get(r) ?? 0) + 1);
    const make = (key: string): TreeNode => {
      const kids = (h.children.get(key) ?? []).map(make)
        .sort((a, b) => (isModule(a.key) === isModule(b.key) ? a.title.localeCompare(b.title) : isModule(a.key) ? -1 : 1));
      return {
        key, title: regionTitle(project, key), children: kids,
        vars: (varCount.get(key) ?? 0) + kids.reduce((a, k) => a + k.vars, 0),
        components: isModule(key) ? kids.reduce((a, k) => a + (isModule(k.key) ? k.components : 1), 0) : 0,
      };
    };
    const roots = [...h.modules, ...h.leaves].filter((k) => !h.parent.get(k)).map(make);
    return roots.sort((a, b) => (isModule(a.key) === isModule(b.key) ? a.title.localeCompare(b.title) : isModule(a.key) ? -1 : 1));
  }, [project, builder, version]);

  if (!project || tree.length < 2 && !tree.some((t) => t.children.length)) return null;
  if (!open) {
    return <button className="sf-nav-toggle sf-btn" onClick={() => setOpen(true)} title="Modules and components">☰ Modules</button>;
  }
  const box = (key: string) => builder.current?.scene?.regionBoxes.get(key);
  const fly = (key: string) => {
    const b = box(key);
    if (!b) return;
    useProject.getState().select([regionNodeId(key)]);
    rf.setCenter(b.x + b.w / 2, b.y + b.h / 2, { zoom: rf.getZoom(), duration: 500 });
  };
  const fit = (key: string) => {
    const b = box(key);
    if (b) rf.fitBounds({ x: b.x, y: b.y, width: b.w, height: b.h }, { padding: 0.08, duration: 600 });
  };
  const s = q.trim().toLowerCase();
  const matches = (n: TreeNode): boolean => !s || n.title.toLowerCase().includes(s) || n.key.toLowerCase().includes(s) || n.children.some(matches);
  const row = (n: TreeNode, depth: number) => {
    if (!matches(n)) return null;
    const isFolded = folded.has(n.key) && !s;
    const sel = selection.includes(regionNodeId(n.key));
    return (
      <li key={n.key}>
        <div className={"sf-nav-row" + (sel ? " active" : "") + (isModule(n.key) ? " module" : "")} style={{ paddingLeft: 6 + depth * 14 }}
          onClick={() => fly(n.key)} onDoubleClick={() => fit(n.key)} title="Click: fly to it · double-click: zoom to fit">
          {n.children.length ? (
            <button className="sf-nav-fold" onClick={(e) => { e.stopPropagation(); const f = new Set(folded); if (f.has(n.key)) f.delete(n.key); else f.add(n.key); setFolded(f); }}>
              {isFolded ? "▸" : "▾"}
            </button>
          ) : <span className="sf-nav-fold" />}
          <span className="sf-nav-title">{n.title}</span>
          <span className="sf-nav-count">{isModule(n.key) ? `${n.components} · ` : ""}{n.vars}</span>
        </div>
        {!isFolded && n.children.length > 0 && <ul>{n.children.map((c) => row(c, depth + 1))}</ul>}
      </li>
    );
  };
  return (
    <aside className="sf-nav" aria-label="Modules and components">
      <header>
        <span>Modules</span>
        <button className="sf-icon-btn" onClick={() => setOpen(false)} title="Close">×</button>
      </header>
      <input className="sf-nav-search" placeholder="Filter…" value={q} onChange={(e) => setQ(e.target.value)} />
      <div className="sf-nav-legend sf-muted">components · variables</div>
      <ul className="sf-nav-tree">{tree.map((n) => row(n, 0))}</ul>
    </aside>
  );
}
