// The toolbar: project actions, undo/redo, canvas tools, code view toggle (and the run button slot).
import { useEffect } from "react";
import { useProject } from "../store/project";
import { useTool, type Tool } from "../canvas/tools";
import { Icon } from "./icons";
import { useUi } from "./ui";
import { installShortcuts } from "./shortcuts";
import { save, undo, redo, confirmDiscard } from "./actions";
import { FileDialog } from "./FileDialog";
import { CodeView } from "./CodeView";
import type { ComponentType } from "react";
// Run button: owned by the results part (ui/src/results/RunButton.tsx). Loaded with a glob so this
// file builds whether or not that file is there yet; once merged this is a plain static import.
const runButtonModule = Object.values(import.meta.glob<{ RunButton?: ComponentType<{ compact?: boolean }> }>(
  "../results/RunButton.tsx", { eager: true }))[0];
const RunButton = runButtonModule?.RunButton;

const isMac = typeof navigator !== "undefined" && /Mac/.test(navigator.platform);
const MOD = isMac ? "⌘" : "Ctrl+";

const TOOLS: { tool: Tool; label: string; key: string; icon: (p: { size?: number }) => React.ReactElement }[] = [
  { tool: "select", label: "Select", key: "V", icon: Icon.Select },
  { tool: "stock", label: "Stock", key: "S", icon: Icon.Stock },
  { tool: "flow", label: "Flow", key: "F", icon: Icon.Flow },
  { tool: "auxiliary", label: "Auxiliary", key: "A", icon: Icon.Auxiliary },
  { tool: "parameter", label: "Parameter", key: "P", icon: Icon.Parameter },
  { tool: "lookup", label: "Lookup", key: "K", icon: Icon.Lookup },
  { tool: "link", label: "Link", key: "L", icon: Icon.Link },
  { tool: "region", label: "Region (component)", key: "R", icon: Icon.Region },
];

function Btn(props: { title: string; onClick: () => void; children?: React.ReactNode; active?: boolean; disabled?: boolean; label?: string; className?: string }) {
  return (
    <button type="button" className={"tb-btn" + (props.active ? " active" : "") + (props.className ? " " + props.className : "")}
      title={props.title} aria-label={props.title} aria-pressed={props.active} onClick={props.onClick} disabled={props.disabled}>
      {props.children}{props.label && <span className="tb-label">{props.label}</span>}
    </button>
  );
}

export function Toolbar() {
  const project = useProject((s) => s.project);
  const tool = useTool((s) => s.tool);
  const setTool = useTool((s) => s.setTool);
  const codeOpen = useUi((s) => s.codeOpen);
  const toggleCode = useUi((s) => s.toggleCode);
  const setDialog = useUi((s) => s.setDialog);
  const dialog = useUi((s) => s.dialog);

  useEffect(() => installShortcuts(), []);
  useEffect(() => {
    const dirty = project?.dirty;
    document.title = project ? `${dirty ? "● " : ""}${project.name} — PySDStudio` : "PySDStudio";
    const warn = (e: BeforeUnloadEvent) => { if (dirty) e.preventDefault(); };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [project?.name, project?.dirty, project]);

  return (
    <div className="toolbar" role="toolbar" aria-label="Main toolbar">
      <div className="tb-brand" title="PySDStudio: stock-and-flow editor for PySD.jl">
        <svg width="18" height="18" viewBox="0 0 16 16" aria-hidden="true"><rect x="1" y="4" width="6" height="8" rx="1" fill="var(--accent)" /><path d="M7 8h7" stroke="var(--accent)" strokeWidth="2" /><circle cx="12" cy="8" r="2" fill="var(--panel)" stroke="var(--accent)" strokeWidth="1.4" /></svg>
        <span>PySDStudio</span>
      </div>
      <div className="tb-project" title={project?.path ?? "Not saved yet"}>
        {project ? <>{project.name}{project.dirty && <span className="dirty-dot" title="Unsaved changes">●</span>}</> : "—"}
      </div>
      <div className="tb-group">
        <Btn title="New model" onClick={() => confirmDiscard() && setDialog("new")}><Icon.New /></Btn>
        <Btn title="Open… (a project folder or its main .jl)" onClick={() => confirmDiscard() && setDialog("open")}><Icon.Open /></Btn>
        <Btn title="Import Vensim / XMILE…" onClick={() => confirmDiscard() && setDialog("import")}><Icon.Import /></Btn>
        <Btn title={`Save (${MOD}S)`} onClick={() => void save()} disabled={!project} className={project?.dirty ? "attn" : ""}><Icon.Save /></Btn>
        <Btn title="Save as…" onClick={() => setDialog("saveAs")} disabled={!project} label="Save as" />
      </div>
      <div className="tb-group">
        <Btn title={`Undo (${MOD}Z)`} onClick={() => void undo()} disabled={!project}><Icon.Undo /></Btn>
        <Btn title={`Redo (${MOD}Shift+Z / ${MOD}Y)`} onClick={() => void redo()} disabled={!project}><Icon.Redo /></Btn>
      </div>
      <div className="tb-group tb-tools" role="radiogroup" aria-label="Canvas tools">
        {TOOLS.map((t) => (
          <Btn key={t.tool} title={`${t.label} (${t.key})`} active={tool === t.tool} onClick={() => setTool(t.tool)}>
            <t.icon />
          </Btn>
        ))}
      </div>
      <div className="tb-spacer" />
      <div className="tb-group">
        <Btn title="Show the generated DSL code" active={codeOpen} onClick={toggleCode} label="Code"><Icon.Code /></Btn>
      </div>
      <div className="tb-group tb-run">{RunButton && <RunButton />}</div>
      {dialog && <FileDialog mode={dialog} onClose={() => setDialog(null)} />}
      {codeOpen && <CodeView onClose={toggleCode} />}
    </div>
  );
}
