// Partial equations over parts of the dimensions: rows of selector + equation.
import { useState } from "react";
import type { Dimension, Part, Variable } from "../doc/types";
import { parseSelector, printSelector, type SelectorTerm } from "./lib/selector";
import { EquationEditor } from "../editor/EquationEditor";
import { TextInput } from "./fields";

function SelectorBuilder({ value, dims, onCommit }: { value: string; dims: Dimension[]; onCommit: (s: string) => void }) {
  const terms = parseSelector(value);
  const [raw, setRaw] = useState(terms === null);
  if (raw || terms === null) {
    return (
      <div className="selector raw">
        <TextInput value={value} mono ariaLabel="selector" placeholder="region = At(:north)" onCommit={onCommit} />
        {terms !== null && <button className="link-btn" onClick={() => setRaw(false)}>builder</button>}
      </div>
    );
  }
  const set = (next: SelectorTerm[]) => onCommit(printSelector(next));
  const used = new Set(terms.map((t) => t.dim));
  return (
    <div className="selector">
      {terms.map((t, k) => {
        const dim = dims.find((d) => d.name === t.dim);
        return (
          <div className="sel-term" key={k}>
            <select value={t.dim} aria-label="dimension" onChange={(e) => {
              const d = dims.find((x) => x.name === e.target.value);
              set(terms.map((x, j) => (j === k ? { dim: e.target.value, elements: d?.elements.slice(0, 1) ?? [], not: false } : x)));
            }}>
              {dims.map((d) => <option key={d.name} value={d.name} disabled={d.name !== t.dim && used.has(d.name)}>{d.name}</option>)}
            </select>
            <button className={"chip toggle" + (t.not ? " on" : "")} title="All elements but these (Not)"
              onClick={() => set(terms.map((x, j) => (j === k ? { ...x, not: !x.not } : x)))}>{t.not ? "not" : "="}</button>
            <div className="sel-elems">
              {(dim?.elements ?? t.elements).map((e) => {
                const on = t.elements.includes(e);
                return (
                  <button key={e} className={"chip" + (on ? " on" : "")} aria-pressed={on}
                    onClick={() => {
                      const els = on ? t.elements.filter((x) => x !== e) : (dim?.elements ?? []).filter((x) => x === e || t.elements.includes(x));
                      if (els.length) set(terms.map((x, j) => (j === k ? { ...x, elements: els } : x)));
                    }}>:{e}</button>
                );
              })}
            </div>
            <button className="icon-btn" title="Remove this condition" onClick={() => set(terms.filter((_, j) => j !== k))}>×</button>
          </div>
        );
      })}
      <div className="sel-foot">
        {dims.some((d) => !used.has(d.name)) && (
          <button className="link-btn" onClick={() => {
            const d = dims.find((x) => !used.has(x.name))!;
            set([...terms, { dim: d.name, elements: d.elements.slice(0, 1), not: false }]);
          }}>+ condition</button>
        )}
        <button className="link-btn" onClick={() => setRaw(true)}>edit as text</button>
        <code className="muted small">[{value}]</code>
      </div>
    </div>
  );
}

export function PartsEditor({ v, dims, send }: { v: Variable; dims: Dimension[]; send: (parts: Part[]) => void }) {
  const parts = v.parts ?? [];
  const vdims = dims.filter((d) => v.dims.includes(d.name));
  const setPart = (i: number, p: Part) => send(parts.map((x, j) => (j === i ? p : x)));
  return (
    <div className="parts">
      {parts.map((p, i) => (
        <div className="part" key={i}>
          <div className="part-head">
            <span className="mono small muted">{v.name}[…] ~</span>
            <button className="icon-btn" title="Remove this partial equation" onClick={() => send(parts.filter((_, j) => j !== i))}>×</button>
          </div>
          <SelectorBuilder value={p.selector} dims={vdims} onCommit={(selector) => setPart(i, { ...p, selector })} />
          <EquationEditor value={p.equation} component={v.component} varId={v.id} ariaLabel={`equation for ${p.selector}`}
            placeholder="equation for this part" onCommit={(equation) => setPart(i, { ...p, equation })} />
        </div>
      ))}
      {vdims.length > 0 && (
        <button className="btn small" onClick={() => {
          const d = vdims[0];
          const taken = parts.map((p) => parseSelector(p.selector)?.[0]).filter(Boolean) as SelectorTerm[];
          const free = d.elements.find((e) => !taken.some((t) => t.dim === d.name && t.elements.includes(e))) ?? d.elements[0];
          send([...parts, { selector: printSelector([{ dim: d.name, elements: [free], not: false }]), equation: v.equation ?? "0" }]);
        }}>+ partial equation</button>
      )}
    </div>
  );
}
