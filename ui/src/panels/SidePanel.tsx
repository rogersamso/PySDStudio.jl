// The side panel: inspector and the model-level editors, in tabs; resizable by its left edge.
import { useEffect, useRef } from "react";
import { useUi, type SideTab } from "../shell/ui";
import { useProject, useReadOnly } from "../store/project";
import { isMtk } from "../doc/types";
import { Inspector } from "./Inspector";
import { ModelTab } from "./ModelTab";
import { DimensionsTab } from "./DimensionsTab";
import { InputsTab, UnitsTab } from "./InputsUnitsTabs";
import { ComponentsTab } from "./ComponentsTab";
import { CodeTab } from "./CodeTab";
import { DiagnosticsTab } from "./DiagnosticsTab";
import { installInsertRefListener } from "../editor/insertRef";
import { countDiagnostics } from "./lib/util";
import { useReadOnlyFields } from "./readOnlyFields";

const TABS: { id: SideTab; label: string }[] = [
  { id: "inspector", label: "Inspector" }, { id: "model", label: "Model" }, { id: "dimensions", label: "Dims" },
  { id: "inputs", label: "Inputs" }, { id: "units", label: "Units" }, { id: "components", label: "Comps" },
  { id: "code", label: "Code" }, { id: "diagnostics", label: "Problems" },
];

export function SidePanel() {
  const tab = useUi((s) => s.sideTab);
  const setTab = useUi((s) => s.setSideTab);
  const selection = useProject((s) => s.selection);
  const vars = useProject((s) => s.vars);
  const check = useUi((s) => s.check);
  const { errors } = countDiagnostics(vars.values(), check?.global);
  const prevSel = useRef(selection);
  const readOnly = useReadOnly();
  // a ModelingToolkit model: its dimensions, inputs and units are its code's, not changed here
  const mtk = useProject((s) => isMtk(s.project));
  const mtkFixed = mtk && (tab === "dimensions" || tab === "inputs" || tab === "units");
  const body = useRef<HTMLDivElement>(null);
  useReadOnlyFields(body, readOnly || mtkFixed);

  useEffect(() => installInsertRefListener(), []);
  useEffect(() => {
    const on = (e: Event) => setTab(((e as CustomEvent).detail?.tab ?? "inspector") as SideTab);
    window.addEventListener("pysdstudio:show-panel", on);
    return () => window.removeEventListener("pysdstudio:show-panel", on);
  }, [setTab]);
  // selecting something on the map shows the inspector
  useEffect(() => {
    if (selection.length && selection !== prevSel.current && selection.some((id) => vars.has(id))) setTab("inspector");
    prevSel.current = selection;
  }, [selection, vars, setTab]);

  const startResize = (e: React.PointerEvent) => {
    const startX = e.clientX;
    const startW = (e.currentTarget.parentElement as HTMLElement).getBoundingClientRect().width;
    const move = (m: PointerEvent) => {
      const w = Math.max(280, Math.min(window.innerWidth * 0.7, startW + startX - m.clientX));
      document.documentElement.style.setProperty("--side-w", `${w}px`);
    };
    const up = () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); localStorage.setItem("pysdstudio-side-w", document.documentElement.style.getPropertyValue("--side-w")); };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    e.preventDefault();
  };
  useEffect(() => {
    const w = localStorage.getItem("pysdstudio-side-w");
    if (w) document.documentElement.style.setProperty("--side-w", w);
  }, []);

  return (
    <div className="side-panel">
      <div className="side-resize" onPointerDown={startResize} title="Drag to resize" />
      <div className="side-tabs" role="tablist">
        {TABS.map((t) => (
          <button key={t.id} role="tab" aria-selected={tab === t.id} className={"side-tab" + (tab === t.id ? " active" : "")} onClick={() => setTab(t.id)}>
            {t.label}{t.id === "diagnostics" && errors > 0 && <span className="count err">{errors}</span>}
          </button>
        ))}
      </div>
      <div className="side-body" role="tabpanel" ref={body}>
        {readOnly && <div className="ro-note muted" role="note">Read-only: a Python PySD model. Expressions are Python, as PySD wrote them.</div>}
        {mtkFixed && <div className="ro-note muted" role="note">A ModelingToolkit model: change its {tab === "dimensions" ? "dimensions" : tab} in its code.</div>}
        {tab === "inspector" && <Inspector />}
        {tab === "model" && <ModelTab />}
        {tab === "dimensions" && <DimensionsTab />}
        {tab === "inputs" && <InputsTab />}
        {tab === "units" && <UnitsTab />}
        {tab === "components" && <ComponentsTab />}
        {tab === "code" && <CodeTab />}
        {tab === "diagnostics" && <DiagnosticsTab />}
      </div>
    </div>
  );
}
