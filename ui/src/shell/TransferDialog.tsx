// Upload from this device / Download to this device (shell/transfer.ts): the file dialogs for a
// browser that isn't on the engine's machine. Big targets for touch; drop or pick files/folders.
import { useEffect, useRef, useState } from "react";
import { api, type FilesInfo } from "../api/client";
import { useProject } from "../store/project";
import { exportChoices } from "../results/exportChoices";
import { Icon } from "./icons";
import {
  DEFAULT_INFO, droppedFiles, formatSize, opensModel, openUploaded, pickedFiles, sortOut, uploadFiles,
  useTransfer, type Picked, type UploadResult,
} from "./transfer";
import { confirmDiscard } from "./actions";

export function TransferDialog() {
  const mode = useTransfer((s) => s.mode);
  const close = () => useTransfer.getState().open(null);
  if (!mode) return null;
  return (
    <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="modal tr-modal" role="dialog" aria-modal="true"
        aria-label={mode === "upload" ? "Upload from this device" : "Download to this device"}
        onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); close(); } }}>
        <div className="modal-head"><h2>{mode === "upload" ? "Upload from this device" : "Download to this device"}</h2>
          <button className="icon-btn" title="Close (Esc)" onClick={close}><Icon.X /></button></div>
        {mode === "upload" ? <Upload onClose={close} /> : <Download onClose={close} />}
      </div>
    </div>
  );
}

function Upload({ onClose }: { onClose: () => void }) {
  const dropped = useTransfer((s) => s.dropped);
  const [files, setFiles] = useState<Picked[]>(dropped);
  const [info, setInfo] = useState<FilesInfo>(DEFAULT_INFO);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [result, setResult] = useState<UploadResult | null>(null);
  const [over, setOver] = useState(false);
  const filesInput = useRef<HTMLInputElement>(null);
  const folderInput = useRef<HTMLInputElement>(null);
  useEffect(() => { api.filesInfo().then(setInfo, () => {}); }, []);
  // the folder picker: a non-standard attribute React doesn't know
  useEffect(() => { folderInput.current?.setAttribute("webkitdirectory", ""); }, []);

  const { ok, refused } = sortOut(files, info);
  const model = opensModel(ok);
  const add = (more: Picked[]) => { setResult(null); setErr(null); setFiles((f) => [...f, ...more]); };

  const run = async (fn: () => Promise<UploadResult>) => {
    setErr(null);
    try {
      const r = await fn();
      if (r.kind === "opened") return onClose();
      setResult(r);
    } catch (e) { setErr((e as Error).message); } finally { setBusy(null); }
  };
  const send = () => {
    if (model && !confirmDiscard()) return;
    setBusy("Uploading…");
    void run(() => uploadFiles(ok, info, (i, path) => setBusy(`Uploading ${i + 1} of ${ok.length}: ${path}`)));
  };
  const choose = (batch: string, file: string) => { setBusy("Opening…"); void run(() => openUploaded(batch, file)); };

  return (
    <>
      <div className={"tr-drop" + (over ? " over" : "")} data-testid="drop-zone"
        onDragOver={(e) => { e.preventDefault(); e.stopPropagation(); setOver(true); }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault(); e.stopPropagation(); setOver(false);
          void droppedFiles(e.dataTransfer).then(add);
        }}>
        <Icon.Upload size={28} />
        <p>Drop files or a folder here, or choose them:</p>
        <div className="tr-pick">
          <button className="btn" onClick={() => filesInput.current?.click()}>Choose files…</button>
          <button className="btn" onClick={() => folderInput.current?.click()}>Choose a folder…</button>
        </div>
        <input ref={filesInput} type="file" multiple hidden aria-label="Files to upload" data-testid="upload-files"
          accept={info.extensions.filter((x) => x !== ".studio.json").concat(".json").join(",")}
          onChange={(e) => { add(pickedFiles(e.target.files)); e.target.value = ""; }} />
        <input ref={folderInput} type="file" multiple hidden aria-label="Folder to upload" data-testid="upload-folder"
          onChange={(e) => { add(pickedFiles(e.target.files)); e.target.value = ""; }} />
        <small className="muted">An .mdl or XMILE model, a project folder (its .jl files and .studio.json) or a .zip of
          it, or data files (.xlsx, .csv, .nc…). Up to {formatSize(info.limit)} a file.</small>
      </div>
      {(ok.length > 0 || refused.length > 0) && (
        <ul className="tr-list" aria-label="Files">
          {ok.map((f) => <li key={f.path}><Icon.File /><span>{f.path}</span><small className="muted">{formatSize(f.file.size)}</small></li>)}
          {refused.map((f) => <li key={f.path} className="refused"><Icon.X /><span>{f.path}</span><small>{f.why}</small></li>)}
        </ul>
      )}
      {result?.kind === "choose" && (
        <div className="tr-choose" role="group" aria-label="Choose what to open">
          <p>{result.message}:</p>
          {result.choices.map((c) => <button key={c} className="btn" disabled={!!busy} onClick={() => choose(result.batch, c)}>{c}</button>)}
        </div>
      )}
      {result?.kind === "data" && (
        <p className="tr-done" role="status">
          {result.intoProject
            ? <>Uploaded into the project's folder: {result.files.join(", ")}. Name {result.files.length > 1 ? "them" : "it"} in the Inputs tab as {result.files.length > 1 ? "they are" : "it is"}.</>
            : <>Uploaded to the engine's machine as {result.files.map((f, i) => <span key={f}>{i > 0 && ", "}<code>{result.folder}/{f}</code></span>)}.
              In the Inputs tab, give that full path.</>}
        </p>
      )}
      {err && <div className="fd-err" role="alert">{err}</div>}
      <div className="modal-foot">
        <span className="muted">{busy ?? (ok.length ? (model ? "Uploads, then opens (or imports) the model." : "Data files only: uploads them.") : "")}</span>
        <div className="tb-spacer" />
        {ok.length > 0 && !busy && <button className="btn" onClick={() => { setFiles([]); setResult(null); setErr(null); }}>Clear</button>}
        <button className="btn" onClick={onClose}>{result?.kind === "data" ? "Close" : "Cancel"}</button>
        <button className="btn primary" disabled={!!busy || !ok.length} onClick={send}>
          {busy ? "Working…" : model ? "Upload and open" : "Upload"}
        </button>
      </div>
    </>
  );
}

function Download({ onClose }: { onClose: () => void }) {
  const project = useProject((s) => s.project);
  const runs = useProject((s) => s.runs);
  const done = runs.filter((r) => r.status === "done").reverse();
  return (
    <>
      <div className="tr-section">
        <h3>The model</h3>
        {project ? (
          <a className="btn primary tr-big" href={api.projectZipUrl()} download={`${project.name}.zip`}>
            <Icon.Download /> {project.name}.zip
          </a>
        ) : <p className="muted">No model is open.</p>}
        <small className="muted">Its DSL files, its layout (.studio.json) and the data files next to it, as the model is
          now: unsaved changes included. Upload the .zip on another device to go on there.</small>
      </div>
      <div className="tr-section">
        <h3>Run results</h3>
        {done.length === 0 && <p className="muted">No finished runs yet.</p>}
        <ul className="tr-runs" aria-label="Runs">
          {done.map((r) => (
            <li key={r.id}>
              <span>{r.name}</span>
              {exportChoices(r).map((c) => (
                <a key={c.key} className="btn" href={c.href} download title={c.title}
                  onClick={(e) => { if (c.confirm && !confirm(c.confirm)) e.preventDefault(); }}>{c.label}</a>
              ))}
            </li>
          ))}
        </ul>
        <small className="muted">CSV (a row per variable, element and time), wide CSV or Excel. Pictures of the map or
          the plots can't be downloaded yet: take a screenshot.</small>
      </div>
      <div className="modal-foot">
        <div className="tb-spacer" />
        <button className="btn" onClick={onClose}>Close</button>
      </div>
    </>
  );
}
