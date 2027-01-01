// Export → ModelingToolkit…: the open model as ModelingToolkit code, written by PySD.jl (write_mtk) in
// the layout of PySD's ModelingToolkit backend. Download the .jl file to this device, or save it into a
// folder next to the project and open it here. The project stays the model edited: the ModelingToolkit
// code is written again on each export.
import { useState } from "react";
import { api, type MtkAnswer } from "../api/client";
import { useProject } from "../store/project";
import { confirmDiscard, openProject } from "./actions";
import { Icon } from "./icons";
import { downloadText } from "./xmile";
import { useMtkExport } from "./mtkExport";

export function MtkExportDialog() {
  const open = useMtkExport((s) => s.open);
  if (!open) return null;
  return <Dialog onClose={() => useMtkExport.getState().setOpen(false)} />;
}

function Dialog({ onClose }: { onClose: () => void }) {
  const project = useProject((s) => s.project);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState<{ answer: MtkAnswer; how: "download" | "save" } | null>(null);
  const name = project ? `${project.name}.jl` : "model.jl";
  const folder = project?.path ? `${project.path}/${project.name}_mtk` : null;

  const run = async (how: "download" | "save") => {
    setBusy(true); setErr(null); setDone(null);
    try {
      const answer = await api.exportMtk(how === "save" ? { save: true } : {});
      if (how === "download" && answer.code != null) downloadText(answer.name, answer.code, "text/x-julia");
      setDone({ answer, how });
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  const openIt = async (file: string) => {
    if (!confirmDiscard()) return;
    if (await openProject(file)) onClose();
  };

  return (
    <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal tr-modal" role="dialog" aria-modal="true" aria-label="Export to ModelingToolkit"
        onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); onClose(); } }}>
        <div className="modal-head"><h2>Export → ModelingToolkit</h2>
          <button className="icon-btn" title="Close (Esc)" onClick={onClose}><Icon.X /></button></div>
        <div className="tr-section">
          <p>The model as <a href="https://docs.sciml.ai/ModelingToolkit/stable/" target="_blank" rel="noreferrer">ModelingToolkit</a> code,
            written by PySD.jl in the layout of PySD's ModelingToolkit backend: a <code>.jl</code> file that builds the
            model as a ModelingToolkit system and runs on its own, with the same results as the model here.</p>
          <div className="tr-pick">
            <button className="btn primary" disabled={busy || !project} onClick={() => void run("download")}>
              <Icon.Download /> Download {name}</button>
            <button className="btn" disabled={busy || !folder} onClick={() => void run("save")}
              title={folder ? `Write ${folder}/${name}` : "Save the model first: it has no folder yet"}>
              Save next to the project</button>
          </div>
          <small className="muted">Unsaved changes are included. This model stays the one you edit: export again after
            changing it. Running the code needs ModelingToolkit, OrdinaryDiffEq, OrdinaryDiffEqLowOrderRK and NCDatasets
            in the Julia environment.</small>
        </div>
        {busy && <p className="tr-done" role="status">Writing the ModelingToolkit code…</p>}
        {err && <div className="fd-err" role="alert">{err}</div>}
        {done && (
          <div className="tr-section" aria-label="Export result">
            <p role="status">
              {done.how === "save" ? <>Written to <code>{done.answer.file}</code>.</> : <>Downloaded {done.answer.name}.</>}
            </p>
            {done.how === "save" && done.answer.file && (
              <button className="btn" onClick={() => void openIt(done.answer.file!)}
                title="Open the ModelingToolkit model here (it can be edited in its own code)">
                Open the ModelingToolkit model</button>
            )}
          </div>
        )}
        <div className="modal-foot">
          <div className="tb-spacer" />
          <button className="btn" onClick={onClose}>Close</button>
        </div>
      </div>
    </div>
  );
}
