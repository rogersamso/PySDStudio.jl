// Open / Import / Save as / New: a small file browser over api.listDir (folders + model files).
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { api } from "../api/client";
import { useProject } from "../store/project";
import { Icon } from "./icons";
import { openProject, importModel, save, newProject } from "./actions";
import type { DialogMode } from "./ui";
import { isIdentifier } from "../panels/lib/util";
import { clickAction, coarsePointer } from "./fileClicks";
import { useTransfer } from "./transfer";

const IMPORT_EXT = /\.(mdl|xmile|stmx|itmx)$/i;
// a PySD.jl project's main file, or a model translated by Python PySD (opened read-only)
const OPEN_EXT = /\.(jl|py)$/i;

const TITLES: Record<Exclude<DialogMode, null>, string> = {
  open: "Open a model", import: "Import an .mdl or XMILE model", saveAs: "Save as", new: "New model",
};

function join(dir: string, name: string) {
  return dir.endsWith("/") ? dir + name : `${dir}/${name}`;
}
// the folder a path is in, before the engine says (a project's folder): `/` or `\\`, and `C:\\` kept
function parent(dir: string) {
  const d = dir.replace(/(?<!^[A-Za-z]:)[\\/]+$/, "");
  const i = Math.max(d.lastIndexOf("/"), d.lastIndexOf("\\"));
  if (i < 0) return d;
  return i === 0 || /^[A-Za-z]:$/.test(d.slice(0, i)) ? d.slice(0, i + 1) : d.slice(0, i);
}

export function FileDialog({ mode, onClose }: { mode: Exclude<DialogMode, null>; onClose: () => void }) {
  const project = useProject((s) => s.project);
  const [dir, setDir] = useState<string>("");
  const [up, setUp] = useState<string | null>(null);         // the listed folder's parent, from the engine (none at a root)
  const [entries, setEntries] = useState<{ name: string; dir: boolean }[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [sel, setSel] = useState<string | null>(null);
  const [name, setName] = useState(mode === "new" ? "model" : (project?.name ?? "model"));
  const [busy, setBusy] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  // only the newest listing counts: the first folder's answer must not overwrite one typed meanwhile;
  // nor does an answer replace the folder field's text when it was edited after the request
  const latest = useRef(0);
  const edits = useRef(0);
  const load = (p?: string) => {
    setErr(null);
    const n = ++latest.current, e0 = edits.current;
    api.listDir(p).then((r) => {
      if (n !== latest.current) return;
      if (edits.current === e0) setDir(r.path);
      setUp(r.parent === undefined ? parent(r.path) : r.parent);
      setEntries([...r.entries].filter((e) => !e.name.startsWith(".")).sort((a, b) => Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name)));
      setSel(null);
    }, (e) => { if (n === latest.current) setErr((e as Error).message); });
  };
  // before the first paint: nothing typed can come before the first listing's request
  useLayoutEffect(() => {
    if (mode === "new") return;
    const start = project?.path ? (mode === "saveAs" ? parent(project.path) : parent(project.path)) : undefined;
    load(start);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode]);
  useEffect(() => { ref.current?.querySelector<HTMLElement>("input, .fd-list")?.focus(); }, [mode]);

  const ext = mode === "import" ? IMPORT_EXT : OPEN_EXT;
  const shown = entries.filter((e) => e.dir || (mode !== "saveAs" && ext.test(e.name)));

  // closes the dialog unless the action reports a failure (false): e.g. a model name in use
  const finish = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    try { if ((await fn()) !== false) onClose(); } finally { setBusy(false); }
  };
  const activate = (e: { name: string; dir: boolean }) => {
    const p = join(dir, e.name);
    if (e.dir) return load(p);
    if (mode === "open") void finish(() => openProject(p));
    if (mode === "import") void finish(() => importModel(p));
  };
  const primary = () => {
    if (mode === "new") return isIdentifier(name) && void finish(() => newProject(name));
    if (mode === "saveAs") return isIdentifier(name) && void finish(() => save(join(dir, name), name));
    if (sel) return activate(entries.find((e) => e.name === sel)!);
    if (mode === "open") return void finish(() => openProject(dir));
  };
  const primaryLabel = mode === "new" ? "Create" : mode === "saveAs" ? "Save here" : mode === "import" ? "Import" : sel ? "Open" : "Open this folder";
  const nameOk = isIdentifier(name);

  return (
    <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" role="dialog" aria-modal="true" aria-label={TITLES[mode]} ref={ref}
        onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); onClose(); } }}>
        <div className="modal-head"><h2>{TITLES[mode]}</h2>
          <button className="icon-btn" title="Close (Esc)" onClick={onClose}><Icon.X /></button></div>
        {mode !== "new" && (
          <>
            <div className="fd-path">
              <button className="icon-btn fd-up" title="Parent folder" aria-label="Parent folder" disabled={!up} onClick={() => up && load(up)}>
                <Icon.Up /><span className="tb-label tb-touch" aria-hidden="true">Up</span></button>
              <input value={dir} onChange={(e) => { edits.current++; setDir(e.target.value); }} onKeyDown={(e) => e.key === "Enter" && load(dir)}
                aria-label="Folder" spellCheck={false} />
            </div>
            <div className="fd-list" tabIndex={0} role="listbox" aria-label="Files"
              onKeyDown={(e) => {
                const i = shown.findIndex((x) => x.name === sel);
                if (e.key === "ArrowDown") { setSel(shown[Math.min(shown.length - 1, i + 1)]?.name ?? null); e.preventDefault(); }
                if (e.key === "ArrowUp") { setSel(shown[Math.max(0, i - 1)]?.name ?? null); e.preventDefault(); }
                if (e.key === "Enter" && sel) activate(shown[i]);
                if (e.key === "Backspace" && up) load(up);
              }}>
              {err && <div className="fd-err">{err}</div>}
              {!err && shown.length === 0 && <div className="muted fd-empty">No folders or {mode === "import" ? ".mdl/.xmile/.stmx/.itmx" : ".jl/.py"} files here.</div>}
              {shown.map((e) => (
                <div key={e.name} role="option" aria-selected={sel === e.name} className={"fd-item" + (sel === e.name ? " sel" : "")}
                  onClick={(ev) => {
                    const a = clickAction(e, ev.detail, coarsePointer());
                    if (a === "open") activate(e);
                    else if (a === "select") setSel(e.name);
                  }}
                  onDoubleClick={() => !e.dir && activate(e)}>
                  {e.dir ? <Icon.Folder /> : <Icon.File />}<span>{e.name}</span>
                </div>
              ))}
            </div>
          </>
        )}
        {(mode === "saveAs" || mode === "new") && (
          <label className="fd-name">
            <span>{mode === "new" ? "Model name" : "New project folder (and model) name"}</span>
            <input value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === "Enter" && primary()}
              aria-invalid={!nameOk} spellCheck={false} />
            {!nameOk && <small className="err-text">A Julia identifier: letters, digits, _ (not starting with a digit).</small>}
            {mode === "saveAs" && nameOk && <small className="muted">
              Writes {join(dir, name)}/{name}.jl and its files{project && name !== project.name ? `; the model is renamed from ${project.name} to ${name}` : ""}.
            </small>}
          </label>
        )}
        <div className="modal-foot">
          {mode === "open" && <span className="muted">Open a folder with one tap; pick a project folder or its main .jl file, or a Python PySD model (.py, opened read-only).</span>}
          {mode === "import" && <span className="muted">Translated with PySD (needs Python PySD with the Julia builder).</span>}
          <div className="tb-spacer" />
          {(mode === "open" || mode === "import") && (
            <button className="btn" title="The files are on this device, not on the engine's machine"
              onClick={() => { onClose(); useTransfer.getState().open("upload"); }}>From this device…</button>
          )}
          <button className="btn" onClick={onClose}>Cancel</button>
          <button className="btn primary" onClick={primary} disabled={busy || ((mode === "saveAs" || mode === "new") && !nameOk) || (mode === "import" && !sel)}>
            {busy ? "Working…" : primaryLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
