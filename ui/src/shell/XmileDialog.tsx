// Export → XMILE…: the open model as an XMILE 1.0 file (OASIS), for other system dynamics tools
// and Python PySD. Download it to this device, or save it next to the project; the notes the
// engine gives (what XMILE can't say: warnings, with the variable to jump to) are listed.
import { useState } from "react";
import { api, type XmileAnswer, type XmileNote } from "../api/client";
import { useProject } from "../store/project";
import { Icon } from "./icons";
import { downloadText, useXmile } from "./xmile";

export function XmileDialog() {
  const open = useXmile((s) => s.open);
  if (!open) return null;
  return <Dialog onClose={() => useXmile.getState().setOpen(false)} />;
}

/** A note's text with its `code` spans as code. */
function NoteText({ text }: { text: string }) {
  return <span>{text.split("`").map((part, i) => (i % 2 ? <code key={i}>{part}</code> : part))}</span>;
}

function Dialog({ onClose }: { onClose: () => void }) {
  const project = useProject((s) => s.project);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState<{ answer: XmileAnswer; how: "download" | "save" } | null>(null);
  const name = project ? `${project.name}.xmile` : "model.xmile";

  const run = async (how: "download" | "save") => {
    setBusy(true); setErr(null);
    try {
      const answer = await api.exportXmile(how === "save" ? { save: true } : {});
      if (how === "download" && answer.xmile != null) downloadText(answer.name, answer.xmile);
      setDone({ answer, how });
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  const show = (n: XmileNote) => {
    if (!n.variable) return;
    useProject.getState().select([n.variable]);
    onClose();
  };
  const warnings = done?.answer.notes.filter((n) => n.severity === "warning") ?? [];
  const infos = done?.answer.notes.filter((n) => n.severity === "info") ?? [];

  return (
    <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal tr-modal" role="dialog" aria-modal="true" aria-label="Export to XMILE"
        onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); onClose(); } }}>
        <div className="modal-head"><h2>Export → XMILE</h2>
          <button className="icon-btn" title="Close (Esc)" onClick={onClose}><Icon.X /></button></div>
        <div className="tr-section">
          <p>The model as an XMILE 1.0 file (the OASIS standard), for other system dynamics tools and Python
            PySD: settings, dimensions, variables with their equations, components as groups, and the map.</p>
          <div className="tr-pick">
            <button className="btn primary" disabled={busy || !project} onClick={() => void run("download")}>
              <Icon.Download /> Download {name}</button>
            <button className="btn" disabled={busy || !project?.path} onClick={() => void run("save")}
              title={project?.path ? `Write ${project.path}/${name}` : "Save the model first: it has no folder yet"}>
              Save next to the project</button>
          </div>
          <small className="muted">Unsaved changes are included. What XMILE can't say is written as a placeholder with
            a comment in the file, and listed here.</small>
        </div>
        {busy && <p className="tr-done" role="status">Exporting…</p>}
        {err && <div className="fd-err" role="alert">{err}</div>}
        {done && (
          <div className="tr-section" aria-label="Export result">
            <p role="status">
              {done.how === "save" ? <>Written to <code>{done.answer.file}</code>.</> : <>Downloaded {done.answer.name}.</>}{" "}
              {warnings.length === 0 ? "Everything was exported." :
                `${warnings.length} ${warnings.length === 1 ? "thing was" : "things were"} not exported as they are:`}
            </p>
            {warnings.length > 0 && (
              <ul className="xm-notes" aria-label="Warnings">
                {warnings.map((n, i) => (
                  <li key={i} className="warn">
                    {n.variable ? <button className="link-btn" title="Show it on the map" onClick={() => show(n)}>{n.variable}</button> : null}
                    <NoteText text={n.message} />
                  </li>
                ))}
              </ul>
            )}
            {infos.length > 0 && (
              <details>
                <summary>{infos.length} {infos.length === 1 ? "note" : "notes"} on how it was written</summary>
                <ul className="xm-notes" aria-label="Notes">
                  {infos.map((n, i) => <li key={i}>{n.variable ? <code>{n.variable}</code> : null}<NoteText text={n.message} /></li>)}
                </ul>
              </details>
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
