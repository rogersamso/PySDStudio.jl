// The DSL the engine would write (api.code), read-only, one tab per file; follows the model's version.
import { useEffect, useMemo, useRef, useState } from "react";
import { EditorState } from "@codemirror/state";
import { EditorView, lineNumbers } from "@codemirror/view";
import { api } from "../api/client";
import { useProject } from "../store/project";
import { juliaLanguage, juliaHighlight, editorTheme } from "../editor/julia";
import { Icon } from "./icons";

/** Main file first, then the others by name. */
export function orderFiles(names: string[], main?: string): string[] {
  return [...names].sort((a, b) => (a === main ? -1 : b === main ? 1 : a.localeCompare(b)));
}

export function CodeView({ onClose }: { onClose: () => void }) {
  const version = useProject((s) => s.project?.version);
  const name = useProject((s) => s.project?.name);
  const [files, setFiles] = useState<Record<string, string>>({});
  const [tab, setTab] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);

  useEffect(() => {
    setLoading(true);
    const h = setTimeout(() => {
      api.code().then((r) => { setFiles(r.files); setErr(null); }, (e) => setErr((e as Error).message)).finally(() => setLoading(false));
    }, 300);
    return () => clearTimeout(h);
  }, [version]);

  const names = useMemo(() => orderFiles(Object.keys(files), `${name}.jl`), [files, name]);
  const current = tab && names.includes(tab) ? tab : names[0] ?? null;

  useEffect(() => {
    if (!host.current) return;
    const v = new EditorView({
      parent: host.current,
      state: EditorState.create({
        doc: "",
        extensions: [EditorState.readOnly.of(true), EditorView.editable.of(false), lineNumbers(), juliaLanguage, juliaHighlight, editorTheme,
          EditorView.theme({ "&": { height: "100%", border: "none", borderRadius: "0" }, ".cm-scroller": { overflow: "auto" } })],
      }),
    });
    view.current = v;
    return () => v.destroy();
  }, []);

  useEffect(() => {
    const v = view.current;
    if (!v) return;
    const text = current ? files[current] ?? "" : "";
    if (v.state.doc.toString() !== text) {
      const top = v.scrollDOM.scrollTop;
      v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: text } });
      v.scrollDOM.scrollTop = top;
    }
  }, [current, files]);

  return (
    <div className="codeview" role="region" aria-label="Generated code">
      <div className="codeview-head">
        <div className="tabs" role="tablist">
          {names.map((f) => (
            <button key={f} role="tab" aria-selected={f === current} className={"tab" + (f === current ? " active" : "")} onClick={() => setTab(f)}>{f}</button>
          ))}
        </div>
        <div className="tb-spacer" />
        {loading && <span className="muted small">updating…</span>}
        <button className="icon-btn" title="Copy this file" aria-label="Copy this file" onClick={() => current && navigator.clipboard?.writeText(files[current] ?? "")}>⧉</button>
        <button className="icon-btn" title="Close" onClick={onClose}><Icon.X /></button>
      </div>
      {err && <div className="fd-err">{err}</div>}
      <div className="codeview-body" ref={host} />
    </div>
  );
}
