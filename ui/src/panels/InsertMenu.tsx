// "Insert" menu: templates of operators (memory, time, random, logic, arrays) typed into the last
// focused equation editor, with help from the engine's function list.
import { useEffect, useRef, useState } from "react";
import { TEMPLATES, CATEGORY_LABEL, templatePlain, type Template } from "./lib/templates";
import { insertTemplate, getActiveEditor } from "../editor/active";
import { useFunctions } from "../editor/functions";
import { Icon } from "../shell/icons";

export function InsertMenu({ forVar }: { forVar?: string }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [hover, setHover] = useState<Template | null>(null);
  const [warn, setWarn] = useState(false);
  const byName = useFunctions((s) => s.byName);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);
  const list = TEMPLATES.filter((t) => !q || (t.label + " " + t.fn + " " + t.category).toLowerCase().includes(q.toLowerCase()));
  const cats = [...new Set(list.map((t) => t.category))];
  const help = (t: Template) => {
    const f = byName.get(t.fn);
    return f ? `${f.signature}${f.doc && f.doc !== f.signature ? " — " + f.doc : ""}${f.vensim ? ` (Vensim ${f.vensim})` : ""}` : t.help;
  };
  const pick = (t: Template) => {
    const a = getActiveEditor();
    if (!a.view || (forVar && a.key !== forVar)) { setWarn(true); return; }
    insertTemplate(t.snippet);
    setOpen(false); setQ("");
  };
  return (
    <div className="insert-menu" ref={ref}>
      <button className="btn small" aria-haspopup="menu" aria-expanded={open}
        onMouseDown={(e) => e.preventDefault() /* keep the editor's cursor */}
        onClick={() => { setOpen(!open); setWarn(false); }}>
        Insert <Icon.Chevron size={12} />
      </button>
      {open && (
        <div className="menu" role="menu">
          <input className="menu-search" autoFocus placeholder="Search operators…" value={q} onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Escape") setOpen(false); if (e.key === "Enter" && list[0]) pick(list[0]); }} />
          {warn && <div className="warn-text small menu-warn">Click into an equation first, then insert.</div>}
          <div className="menu-list">
            {cats.map((c) => (
              <div key={c}>
                <div className="menu-cat">{CATEGORY_LABEL[c]}</div>
                {list.filter((t) => t.category === c).map((t) => (
                  <button key={t.label} role="menuitem" className="menu-item" title={help(t)}
                    onMouseEnter={() => setHover(t)} onMouseDown={(e) => e.preventDefault()} onClick={() => pick(t)}>
                    <span>{t.label}</span><code className="muted">{templatePlain(t)}</code>
                  </button>
                ))}
              </div>
            ))}
          </div>
          {hover && <div className="menu-help small">{help(hover)}</div>}
        </div>
      )}
    </div>
  );
}
