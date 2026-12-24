// Open / Import / Save as / New: a small file browser over api.listDir (folders + model files).
import { useEffect, useRef, useState } from "react";
import { api } from "../api/client";
import { useProject } from "../store/project";
import { Icon } from "./icons";
import { openProject, importModel, save, newProject } from "./actions";
import type { DialogMode } from "./ui";
import { isIdentifier } from "../panels/lib/util";

const IMPORT_EXT = /\.(mdl|xmile|stmx|itmx)$/i;
const OPEN_EXT = /\.jl$/i;

const TITLES: Record<Exclude<DialogMode, null>, string> = {
  open: "Open a model", import: "Import an .mdl or XMILE model", saveAs: "Save as", new: "New model",
};

function join(dir: string, name: string) {
  return dir.endsWith("/") ? dir + name : `${dir}/${name}`;
}
function parent(dir: string) {
  const i = dir.replace(/\/$/, "").lastIndexOf("/");
  return i <= 0 ? "/" : dir.slice(0, i);
}

/** A touch screen (no precise pointer, no hover): one tap opens a file. */
export function coarsePointer(): boolean {
  return typeof window !== "undefined" && !!window.matchMedia?.("(pointer: coarse)").matches;
}

/**
 * What a click on an entry does: a folder opens on one click (any pointer); a file is
 * selected, or opened at once on a touch screen. The second click of a double-click
 * (`detail > 1`) is ignored, so it can't land on the entry that replaced the folder.
 */
export function clickAction(entry: { dir: boolean }, detail: number, coarse: boolean): "open" | "select" | null {
  if (detail > 1) return null;
  if (entry.dir) return "open";
  return coarse ? "open" : "select";
}


export function FileDialog({ mode, onClose }: { mode: Exclude<DialogMode, null>; onClose: () => void }) {
  const project = useProject((s) => s.project);
  const [dir, setDir] = useState<string>("");
  const [entries, setEntries] = useState<{ name: string; dir: boolean }[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [sel, setSel] = useState<string | null>(null);
  const [name, setName] = useState(mode === "new" ? "model" : (project?.name ?? "model"));
  const [busy, setBusy] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  const load = (p?: string) => {
    setErr(null);
    api.listDir(p).then((r) => {
      setDir(r.path);
      setEntries([...r.entries].filter((e) => !e.name.startsWith(".")).sort((a, b) => Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name)));
      setSel(null);
    }, (e) => setErr((e as Error).message));
  };
  useEffect(() => {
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
              <button className="icon-btn" title="Parent folder" onClick={() => load(parent(dir))}><Icon.Up /></button>
              <input value={dir} onChange={(e) => setDir(e.target.value)} onKeyDown={(e) => e.key === "Enter" && load(dir)}
                aria-label="Folder" spellCheck={false} />
            </div>
            <div className="fd-list" tabIndex={0} role="listbox" aria-label="Files"
              onKeyDown={(e) => {
                const i = shown.findIndex((x) => x.name === sel);
                if (e.key === "ArrowDown") { setSel(shown[Math.min(shown.length - 1, i + 1)]?.name ?? null); e.preventDefault(); }
                if (e.key === "ArrowUp") { setSel(shown[Math.max(0, i - 1)]?.name ?? null); e.preventDefault(); }
                if (e.key === "Enter" && sel) activate(shown[i]);
                if (e.key === "Backspace") load(parent(dir));
              }}>
              {err && <div className="fd-err">{err}</div>}
              {!err && shown.length === 0 && <div className="muted fd-empty">No folders or {mode === "import" ? ".mdl/.xmile/.stmx/.itmx" : ".jl"} files here.</div>}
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
          {mode === "open" && <span className="muted">Open a folder with one tap; pick a project folder or its main .jl file.</span>}
          {mode === "import" && <span className="muted">Translated with PySD (needs Python PySD with the Julia builder).</span>}
          <div className="tb-spacer" />
          <button className="btn" onClick={onClose}>Cancel</button>
          <button className="btn primary" onClick={primary} disabled={busy || ((mode === "saveAs" || mode === "new") && !nameOk) || (mode === "import" && !sel)}>
            {busy ? "Working…" : primaryLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
