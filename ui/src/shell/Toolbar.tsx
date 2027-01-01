// The toolbar: project actions, undo/redo, canvas tools, code view toggle (and the run button slot).
import { useEffect } from "react";
import { useProject, useReadOnly } from "../store/project";
import { useTool, type Tool } from "../canvas/tools";
import { isMtk, MTK_TOOLS } from "../doc/types";
import { Icon } from "./icons";
import { useUi } from "./ui";
import { installShortcuts } from "./shortcuts";
import { installAutosave, installUnsavedGuard } from "./autosave";
import { fullscreenSupported, toggleFullscreen, useLayout } from "./layout";
import { save, undo, redo, confirmDiscard } from "./actions";
import { FileDialog } from "./FileDialog";
import { TransferDialog } from "./TransferDialog";
import { XmileDialog } from "./XmileDialog";
import { useXmile } from "./xmile";
import { MtkExportDialog } from "./MtkExportDialog";
import { useMtkExport } from "./mtkExport";
import { installDropUpload, useTransfer } from "./transfer";
import { CodeView } from "./CodeView";
import { RunButton } from "../results/RunButton";
import { copySelection, cutSelection, duplicateSelection, pasteClipboard } from "../canvas/copyPaste";

const isMac = typeof navigator !== "undefined" && /Mac/.test(navigator.platform);
const MOD = isMac ? "⌘" : "Ctrl+";

// `short`: the visible label on touch screens (no hover tooltips there), see index.css
const TOOLS: { tool: Tool; label: string; short: string; key: string; icon: (p: { size?: number }) => React.ReactElement }[] = [
  { tool: "select", label: "Select", short: "Select", key: "V", icon: Icon.Select },
  { tool: "stock", label: "Stock", short: "Stock", key: "S", icon: Icon.Stock },
  { tool: "flow", label: "Flow", short: "Flow", key: "F", icon: Icon.Flow },
  { tool: "auxiliary", label: "Auxiliary", short: "Aux", key: "A", icon: Icon.Auxiliary },
  { tool: "parameter", label: "Parameter", short: "Param", key: "P", icon: Icon.Parameter },
  { tool: "lookup", label: "Lookup", short: "Lookup", key: "K", icon: Icon.Lookup },
  { tool: "initial", label: "Initial (computed once, at the start)", short: "Initial", key: "I", icon: Icon.Initial },
  { tool: "data", label: "Data (a series in time)", short: "Data", key: "D", icon: Icon.Data },
  { tool: "link", label: "Link", short: "Link", key: "L", icon: Icon.Link },
  { tool: "region", label: "Region (component)", short: "Region", key: "R", icon: Icon.Region },
];

/**
 * A toolbar button. `label` is always shown next to the icon; `short` only on a coarse
 * pointer (touch), under the icon, where the hover tooltip (`title`) can't be seen.
 */
function Btn(props: {
  title: string; onClick: () => void; children?: React.ReactNode; active?: boolean; disabled?: boolean;
  label?: string; short?: string; className?: string;
}) {
  const text = props.label ?? props.short;
  return (
    <button type="button" className={"tb-btn" + (props.active ? " active" : "") + (props.className ? " " + props.className : "")}
      title={props.title} aria-label={props.title} aria-pressed={props.active} onClick={props.onClick} disabled={props.disabled}>
      {props.children}{text && <span className={props.label ? "tb-label" : "tb-label tb-touch"} aria-hidden="true">{text}</span>}
    </button>
  );
}

export function Toolbar() {
  const project = useProject((s) => s.project);
  const tool = useTool((s) => s.tool);
  const selected = useProject((s) => s.selection.length > 0);
  const setTool = useTool((s) => s.setTool);
  const codeOpen = useUi((s) => s.codeOpen);
  const toggleCode = useUi((s) => s.toggleCode);
  const setDialog = useUi((s) => s.setDialog);
  const dialog = useUi((s) => s.dialog);
  const focus = useLayout((s) => s.focus);
  const toggleFocus = useLayout((s) => s.toggleFocus);
  const fullscreen = useLayout((s) => s.fullscreen);
  const canFullscreen = fullscreenSupported();
  // a read-only model (Python PySD): nothing that edits it
  const readOnly = useReadOnly();
  const roTip = " (not in a read-only model)";
  // a ModelingToolkit model: edited in its code, but no copy and paste, no XMILE, only the tools of what its code takes
  const mtk = useProject((s) => isMtk(s.project));
  const noClip = readOnly || mtk;
  const clipTip = readOnly ? roTip : mtk ? " (not in a ModelingToolkit model)" : "";

  useEffect(() => installShortcuts(), []);
  useEffect(() => installUnsavedGuard(), []);
  useEffect(() => installAutosave(), []);
  useEffect(() => installDropUpload(), []);
  useEffect(() => {
    document.title = project ? `${project.dirty ? "● " : ""}${project.name} — PySDStudio` : "PySDStudio";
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
        <Btn title="New model" short="New" onClick={() => confirmDiscard() && setDialog("new")}><Icon.New /></Btn>
        <Btn title="Open… (a project folder or its main .jl, or a Python PySD model .py)" short="Open" onClick={() => confirmDiscard() && setDialog("open")}><Icon.Open /></Btn>
        <Btn title="Import .mdl / XMILE…" short="Import" onClick={() => confirmDiscard() && setDialog("import")}><Icon.Import /></Btn>
        <Btn title={readOnly ? `Save the layout (${MOD}S): a read-only model saves only how it is drawn` : mtk ? `Save (${MOD}S): the changes into the model's code` : `Save (${MOD}S)`} short="Save" onClick={() => void save()} disabled={!project} className={project?.dirty ? "attn" : ""}><Icon.Save /></Btn>
        <Btn title={"Save as…" + (readOnly ? roTip : "")} onClick={() => setDialog("saveAs")} disabled={!project || readOnly} label="Save as" />
        <Btn title="Upload from this device… (a model, a project folder or .zip, data files)" short="Upload"
          onClick={() => useTransfer.getState().open("upload")}><Icon.Upload /></Btn>
        <Btn title="Download to this device… (the project as a .zip, run results)" short="Download"
          onClick={() => useTransfer.getState().open("download")} disabled={!project}><Icon.Download /></Btn>
        <Btn title={"Export → XMILE… (for other system dynamics tools and Python PySD)" + (readOnly || mtk ? ` (not for a ${mtk ? "ModelingToolkit" : "Python PySD"} model: convert it first)` : "")}
          short="Export" onClick={() => useXmile.getState().setOpen(true)} disabled={!project || readOnly || mtk}><Icon.Export /></Btn>
        <Btn title={"Export → ModelingToolkit… (the model as ModelingToolkit code, written by PySD.jl)" + (readOnly || mtk ? (mtk ? " (it is a ModelingToolkit model already)" : " (not for a Python PySD model: convert it first)") : "")}
          short="MTK" onClick={() => useMtkExport.getState().setOpen(true)} disabled={!project || readOnly || mtk}><Icon.Export /></Btn>
      </div>
      <div className="tb-group">
        <Btn title={`Undo (${MOD}Z)`} short="Undo" onClick={() => void undo()} disabled={!project}><Icon.Undo /></Btn>
        <Btn title={`Redo (${MOD}Shift+Z / ${MOD}Y)`} short="Redo" onClick={() => void redo()} disabled={!project}><Icon.Redo /></Btn>
      </div>
      <div className="tb-group tb-edit" role="group" aria-label="Clipboard">
        <Btn title={`Cut (${MOD}X)` + clipTip} short="Cut" onClick={() => void cutSelection()} disabled={!project || !selected || noClip}><Icon.Cut /></Btn>
        <Btn title={`Copy (${MOD}C)` + clipTip} short="Copy" onClick={() => void copySelection()} disabled={!project || !selected || noClip}><Icon.Copy /></Btn>
        <Btn title={`Paste (${MOD}V): in the middle of the view` + clipTip} short="Paste" onClick={() => void pasteClipboard("centre")} disabled={!project || noClip}><Icon.Paste /></Btn>
        <Btn title={`Duplicate (${MOD}D)` + clipTip} short="Dup" onClick={() => void duplicateSelection()} disabled={!project || !selected || noClip}><Icon.Duplicate /></Btn>
      </div>
      <div className="tb-group tb-tools" role="radiogroup" aria-label="Canvas tools">
        {TOOLS.map((t) => (
          <Btn key={t.tool} title={`${t.label} (${t.key})` + (readOnly && t.tool !== "select" ? roTip : mtk && !MTK_TOOLS.has(t.tool) ? " (not in a ModelingToolkit model)" : "")} short={t.short} active={tool === t.tool}
            disabled={(readOnly && t.tool !== "select") || (mtk && !MTK_TOOLS.has(t.tool))} onClick={() => setTool(t.tool)}>
            <t.icon />
          </Btn>
        ))}
      </div>
      <div className="tb-spacer" />
      <div className="tb-group">
        <Btn title={`Focus map: hide the side and results panels (${MOD}Shift+F)`} active={focus} onClick={toggleFocus} short="Focus"><Icon.Focus /></Btn>
        {canFullscreen && (
          <Btn title={fullscreen ? "Leave full screen (Esc)" : "Full screen"} active={fullscreen} onClick={() => void toggleFullscreen()} short={fullscreen ? "Exit" : "Full"}>
            {fullscreen ? <Icon.FullscreenExit /> : <Icon.Fullscreen />}
          </Btn>
        )}
        <Btn title={readOnly ? "Show the model's Python code" : mtk ? "Show the model's code, with the unsaved changes" : "Show the generated DSL code"} active={codeOpen} onClick={toggleCode} label="Code"><Icon.Code /></Btn>
      </div>
      <div className="tb-group tb-run"><RunButton showError={focus} /></div>
      {dialog && <FileDialog mode={dialog} onClose={() => setDialog(null)} />}
      {codeOpen && <CodeView onClose={toggleCode} />}
      <TransferDialog />
      <XmileDialog />
      <MtkExportDialog />
    </div>
  );
}
