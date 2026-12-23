// Small form fields that commit on Enter / blur and revert on Esc.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { completeUnit, unitTokenAt } from "../editor/units";
import { useProject } from "../store/project";
import { parseNum } from "./lib/util";

export function Field({ label, children, hint, wide }: { label: ReactNode; children: ReactNode; hint?: ReactNode; wide?: boolean }) {
  return (
    <div className={"field" + (wide ? " wide" : "")}>
      <span className="field-label">{label}</span>
      <div className="field-body">{children}{hint && <small className="muted field-hint">{hint}</small>}</div>
    </div>
  );
}

export function Section({ title, children, actions, collapsed: initial = false }: { title: ReactNode; children: ReactNode; actions?: ReactNode; collapsed?: boolean }) {
  const [collapsed, setCollapsed] = useState(initial);
  return (
    <section className={"section" + (collapsed ? " collapsed" : "")}>
      <div className="section-head">
        <button className="section-toggle" onClick={() => setCollapsed(!collapsed)} aria-expanded={!collapsed}>
          <span className="caret">{collapsed ? "▸" : "▾"}</span>{title}
        </button>
        <div className="section-actions">{actions}</div>
      </div>
      {!collapsed && <div className="section-body">{children}</div>}
    </section>
  );
}

type TextProps = {
  value: string;
  onCommit: (v: string) => void;
  placeholder?: string;
  validate?: (v: string) => string | null;      // error message or null
  multiline?: boolean;
  mono?: boolean;
  ariaLabel?: string;
  className?: string;
  autoFocus?: boolean;
};

/** A text input that commits on Enter/blur (if valid and changed) and reverts on Esc. */
export function TextInput({ value, onCommit, placeholder, validate, multiline, mono, ariaLabel, className, autoFocus }: TextProps) {
  const [draft, setDraft] = useState(value);
  const [focus, setFocus] = useState(false);
  useEffect(() => { if (!focus) setDraft(value); }, [value, focus]);
  const err = validate?.(draft) ?? null;
  const commit = () => { if (draft !== value && !err) onCommit(draft); else if (err) setDraft(value); };
  const common = {
    value: draft, placeholder, "aria-label": ariaLabel, "aria-invalid": !!err, title: err ?? undefined, autoFocus,
    className: (mono ? "mono " : "") + (err ? "invalid " : "") + (className ?? ""), spellCheck: false,
    onFocus: () => setFocus(true),
    onBlur: () => { setFocus(false); commit(); },
  };
  if (multiline) {
    return <textarea {...common} rows={2} onChange={(e) => setDraft(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === "Escape") { setDraft(value); (e.target as HTMLElement).blur(); }
        if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) (e.target as HTMLElement).blur();
      }} />;
  }
  return <input {...common} onChange={(e) => setDraft(e.target.value)}
    onKeyDown={(e) => {
      if (e.key === "Enter") (e.target as HTMLElement).blur();
      if (e.key === "Escape") { setDraft(value); setTimeout(() => (e.target as HTMLElement).blur()); }
    }} />;
}


export function NumberInput({ value, onCommit, placeholder, ariaLabel, allowEmpty = true }:
  { value: number | null | undefined; onCommit: (v: number | null) => void; placeholder?: string; ariaLabel?: string; allowEmpty?: boolean }) {
  return <TextInput value={value == null ? "" : String(value)} placeholder={placeholder} ariaLabel={ariaLabel} mono className="num"
    validate={(s) => { const n = parseNum(s); return n === undefined || (!allowEmpty && n === null) ? "Not a number" : null; }}
    onCommit={(s) => onCommit(parseNum(s) ?? null)} />;
}

/** Unit input with completion of common Unitful units and the model's custom units. "" = dimensionless. */
export function UnitInput({ value, onCommit, ariaLabel = "unit", placeholder = "dimensionless" }:
  { value: string; onCommit: (v: string) => void; ariaLabel?: string; placeholder?: string }) {
  const [draft, setDraft] = useState(value);
  const [open, setOpen] = useState(false);
  const [hi, setHi] = useState(0);
  const [focus, setFocus] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const units = useProject((s) => s.project?.doc.units ?? []);
  useEffect(() => { if (!focus) setDraft(value); }, [value, focus]);
  const pos = input.current?.selectionStart ?? draft.length;
  const tok = unitTokenAt(draft, pos);
  const opts = open ? completeUnit(tok.word, units.map((u) => ({ symbol: u.symbol, label: u.name || "custom" }))).slice(0, 12) : [];
  const pick = (sym: string) => {
    const next = draft.slice(0, tok.from) + sym + draft.slice(pos);
    setDraft(next);
    setOpen(false);
    requestAnimationFrame(() => { input.current?.focus(); input.current?.setSelectionRange(tok.from + sym.length, tok.from + sym.length); });
  };
  const commit = () => { if (draft.trim() !== value) onCommit(draft.trim()); };
  return (
    <div className="unit-input">
      <input ref={input} className="mono" value={draft} placeholder={placeholder} aria-label={ariaLabel} spellCheck={false}
        role="combobox" aria-expanded={opts.length > 0} aria-autocomplete="list"
        onFocus={() => setFocus(true)}
        onChange={(e) => { setDraft(e.target.value); setOpen(true); setHi(0); }}
        onBlur={() => { setFocus(false); setOpen(false); commit(); }}
        onKeyDown={(e) => {
          if (opts.length && e.key === "ArrowDown") { setHi((hi + 1) % opts.length); e.preventDefault(); }
          else if (opts.length && e.key === "ArrowUp") { setHi((hi - 1 + opts.length) % opts.length); e.preventDefault(); }
          else if (opts.length && (e.key === "Tab" || (e.key === "Enter" && tok.word && opts[hi]?.symbol !== tok.word))) { pick(opts[hi].symbol); e.preventDefault(); }
          else if (e.key === "Enter") { setOpen(false); input.current?.blur(); }
          else if (e.key === "Escape") { if (open) setOpen(false); else { setDraft(value); setTimeout(() => input.current?.blur()); } }
          else if (e.key === " " && e.ctrlKey) { setOpen(true); e.preventDefault(); }
        }} />
      {opts.length > 0 && (
        <ul className="dropdown" role="listbox">
          {opts.map((u, i) => (
            <li key={u.symbol} role="option" aria-selected={i === hi} className={i === hi ? "hi" : ""}
              onMouseDown={(e) => { e.preventDefault(); pick(u.symbol); }}>
              <span className="mono">{u.symbol}</span><span className="muted">{u.label}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Edit a record of JSON values as key/value rows. Values are JSON when they parse, else strings. */
export function KeyValueEditor({ value, onCommit, keyPlaceholder = "key" }:
  { value: Record<string, unknown>; onCommit: (v: Record<string, unknown>) => void; keyPlaceholder?: string }) {
  const entries = Object.entries(value ?? {});
  const show = (v: unknown) => (typeof v === "string" ? v : JSON.stringify(v));
  const parse = (s: string): unknown => { try { return JSON.parse(s); } catch { return s; } };
  const set = (k: string, v: unknown, oldKey?: string) => {
    const out: Record<string, unknown> = {};
    for (const [kk, vv] of entries) out[kk === oldKey ? k : kk] = kk === (oldKey ?? k) ? v : vv;
    if (!(k in out)) out[k] = v;
    onCommit(out);
  };
  const del = (k: string) => { const out = { ...value }; delete out[k]; onCommit(out); };
  const [nk, setNk] = useState("");
  return (
    <div className="kv">
      {entries.map(([k, v]) => (
        <div className="kv-row" key={k}>
          <TextInput value={k} ariaLabel="key" mono onCommit={(nk2) => nk2 && set(nk2, v, k)} />
          <TextInput value={show(v)} ariaLabel={`value of ${k}`} mono onCommit={(s) => set(k, parse(s))} />
          <button className="icon-btn" title={`Remove ${k}`} onClick={() => del(k)}>×</button>
        </div>
      ))}
      <div className="kv-row">
        <input className="mono" value={nk} placeholder={`+ ${keyPlaceholder}`} aria-label="new key" spellCheck={false}
          onChange={(e) => setNk(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter" && nk.trim() && !(nk.trim() in (value ?? {}))) { set(nk.trim(), ""); setNk(""); } }} />
      </div>
    </div>
  );
}

export function Seg<T extends string>({ value, options, onChange, ariaLabel }: { value: T; options: { value: T; label: ReactNode; title?: string; disabled?: boolean }[]; onChange: (v: T) => void; ariaLabel?: string }) {
  return (
    <div className="seg" role="radiogroup" aria-label={ariaLabel}>
      {options.map((o) => (
        <button key={o.value} role="radio" aria-checked={o.value === value} className={o.value === value ? "on" : ""}
          title={o.title} disabled={o.disabled} onClick={() => onChange(o.value)}>{o.label}</button>
      ))}
    </div>
  );
}
