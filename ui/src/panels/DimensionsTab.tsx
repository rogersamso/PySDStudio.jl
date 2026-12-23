// Dimensions (Vensim subscript ranges) and subranges.
import { useState } from "react";
import { useProject } from "../store/project";
import type { Dimension } from "../doc/types";
import { Field, TextInput } from "./fields";
import { isIdentifier, parseElements } from "./lib/util";
import { Icon } from "../shell/icons";


function DimCard({ d, all }: { d: Dimension; all: Dimension[] }) {
  const send = useProject((s) => s.send);
  const vars = useProject((s) => s.vars);
  const [open, setOpen] = useState(false);
  const users = [...vars.values()].filter((v) => v.dims.includes(d.name)).length;
  const set = (patch: Partial<Dimension>) => {
    const nd: Dimension = { ...d, ...patch };
    if (!nd.subrangeOf) delete nd.subrangeOf;
    if (!nd.description) delete nd.description;
    send([{ op: "setDimension", dimension: nd }]);
  };
  const parent = all.find((x) => x.name === d.subrangeOf);
  const outside = parent ? d.elements.filter((e) => !parent.elements.includes(e)) : [];
  return (
    <div className="card">
      <div className="card-head" onClick={() => setOpen(!open)}>
        <span className="caret">{open ? "▾" : "▸"}</span>
        <strong className="mono">{d.name}</strong>
        {d.subrangeOf && <span className="muted small">⊂ {d.subrangeOf}</span>}
        <span className="muted small grow">{d.elements.length} elements · used by {users}</span>
        <button className="icon-btn" title={`Delete ${d.name}`} onClick={(e) => {
          e.stopPropagation();
          if (!users || confirm(`${users} variables use ${d.name}. Delete it anyway?`)) send([{ op: "deleteDimension", name: d.name }]);
        }}><Icon.Trash size={13} /></button>
      </div>
      {!open && <div className="chips small-chips">{d.elements.slice(0, 12).map((e) => <span key={e} className="chip">:{e}</span>)}{d.elements.length > 12 && <span className="muted small">…</span>}</div>}
      {open && (
        <div className="card-body">
          <Field label="Elements" hint="separated by commas or spaces">
            <TextInput value={d.elements.join(", ")} multiline mono ariaLabel="elements"
              validate={(s) => { const els = parseElements(s); return !els.length ? "At least one element" : els.some((e) => !isIdentifier(e)) ? "Elements are identifiers" : new Set(els).size !== els.length ? "Repeated element" : null; }}
              onCommit={(s) => set({ elements: parseElements(s) })} />
          </Field>
          <Field label="Subrange of">
            <select value={d.subrangeOf ?? ""} aria-label="subrange of" onChange={(e) => set({ subrangeOf: e.target.value || undefined })}>
              <option value="">— none —</option>
              {all.filter((x) => x.name !== d.name && !x.subrangeOf).map((x) => <option key={x.name} value={x.name}>{x.name}</option>)}
            </select>
          </Field>
          {outside.length > 0 && <div className="warn-text small">Not in {parent!.name}: {outside.join(", ")}</div>}
          <Field label="Description"><TextInput value={d.description ?? ""} ariaLabel="description" onCommit={(description) => set({ description })} /></Field>
        </div>
      )}
    </div>
  );
}

export function DimensionsTab() {
  const dims = useProject((s) => s.project?.doc.dimensions ?? []);
  const send = useProject((s) => s.send);
  const [name, setName] = useState("");
  const [els, setEls] = useState("");
  const [parent, setParent] = useState("");
  const parentDim = dims.find((d) => d.name === parent);
  const ok = isIdentifier(name) && !dims.some((d) => d.name === name) && parseElements(els).length > 0;
  return (
    <div className="tab-body">
      {dims.length === 0 && <p className="muted">No dimensions. Arrays (Vensim subscripts) are variables over dimensions.</p>}
      {dims.map((d) => <DimCard key={d.name} d={d} all={dims} />)}
      <div className="card new">
        <div className="card-head"><strong>New dimension</strong></div>
        <div className="card-body">
          <Field label="Name"><input value={name} className="mono" onChange={(e) => setName(e.target.value)} placeholder="region" aria-label="new dimension name" spellCheck={false} /></Field>
          <Field label="Subrange of">
            <select value={parent} onChange={(e) => setParent(e.target.value)} aria-label="new dimension parent">
              <option value="">— none —</option>
              {dims.filter((x) => !x.subrangeOf).map((x) => <option key={x.name} value={x.name}>{x.name}</option>)}
            </select>
          </Field>
          <Field label="Elements">
            {parentDim
              ? <div className="chips">{parentDim.elements.map((e) => {
                  const on = parseElements(els).includes(e);
                  return <button key={e} className={"chip" + (on ? " on" : "")} onClick={() => {
                    const cur = parseElements(els);
                    setEls(parentDim.elements.filter((x) => (x === e ? !on : cur.includes(x))).join(", "));
                  }}>:{e}</button>;
                })}</div>
              : <input value={els} className="mono" onChange={(e) => setEls(e.target.value)} placeholder="north, south" aria-label="new dimension elements" spellCheck={false} />}
          </Field>
          <button className="btn primary small" disabled={!ok} onClick={() => {
            send([{ op: "setDimension", dimension: { name, elements: parseElements(els), ...(parent ? { subrangeOf: parent } : {}) } }]);
            setName(""); setEls(""); setParent("");
          }}><Icon.Plus size={13} /> Add dimension</button>
        </div>
      </div>
    </div>
  );
}
