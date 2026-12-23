// Components (equation sets): name (namespacing), title, file, metadata, and their inputs/outputs.
import { useState } from "react";
import { useProject } from "../store/project";
import type { Component } from "../doc/types";
import { Field, TextInput, KeyValueEditor } from "./fields";
import { isIdentifier } from "./lib/util";
import { Icon } from "../shell/icons";

function CompCard({ c, all }: { c: Component; all: Component[] }) {
  const send = useProject((s) => s.send);
  const vars = useProject((s) => s.vars);
  const select = useProject((s) => s.select);
  const [open, setOpen] = useState(false);
  const members = [...vars.values()].filter((v) => v.component === c.id);
  const io = members.filter((v) => v.input || v.output);
  const upd = (set: Partial<Omit<Component, "id">>) => send([{ op: "updateComponent", id: c.id, set }]);
  const [moveTo, setMoveTo] = useState("");
  return (
    <div className="card">
      <div className="card-head" onClick={() => setOpen(!open)}>
        <span className="caret">{open ? "▾" : "▸"}</span>
        <strong>{c.title || c.name || c.id}</strong>
        {c.name ? <span className="mono small ns">{c.name}.</span> : <span className="muted small">unnamed</span>}
        <span className="muted small grow">{members.length} variables{io.length ? ` · ${io.filter((v) => v.input).length} in / ${io.filter((v) => v.output).length} out` : ""}</span>
      </div>
      {open && (
        <div className="card-body">
          <Field label="Id" hint="the Julia variable holding the set"><span className="mono">{c.id}</span></Field>
          <Field label="Name" hint="a name makes it a component: its variables are written name.x elsewhere">
            <TextInput value={c.name ?? ""} mono ariaLabel="component name" placeholder="(unnamed)"
              validate={(s) => (s === "" || isIdentifier(s) ? null : "Not an identifier")}
              onCommit={(s) => upd({ name: s || null })} />
          </Field>
          <Field label="Title"><TextInput value={c.title ?? ""} ariaLabel="component title" onCommit={(title) => upd({ title: title || (null as never) })} /></Field>
          <Field label="File"><TextInput value={c.file ?? ""} mono ariaLabel="file" placeholder={`${c.id}.jl`} onCommit={(file) => upd({ file: file || (null as never) })} /></Field>
          <Field label="Metadata"><KeyValueEditor value={c.metadata} onCommit={(metadata) => upd({ metadata: metadata as never })} /></Field>
          {c.name && (
            <Field label="Inputs / outputs" wide>
              <table className="grid-table io-table">
                <thead><tr><th>Variable</th><th title="input = true">in</th><th title="output = true">out</th><th>default</th></tr></thead>
                <tbody>
                  {members.filter((v) => v.kind !== "stock" || v.output).map((v) => (
                    <tr key={v.id} className={v.input || v.output ? "" : "dim-row"}>
                      <td><button className="var-link" onClick={() => select([v.id])}>{v.name}</button></td>
                      <td><input type="checkbox" checked={!!v.input} aria-label={`${v.name} input`} disabled={v.kind === "stock"}
                        onChange={(e) => send([{ op: "updateVariable", id: v.id, set: { input: e.target.checked || (null as never) } }])} /></td>
                      <td><input type="checkbox" checked={!!v.output} aria-label={`${v.name} output`}
                        onChange={(e) => send([{ op: "updateVariable", id: v.id, set: { output: e.target.checked || (null as never) } }])} /></td>
                      <td className="mono small">{v.input ? v.inputDefault ?? "" : ""}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Field>
          )}
          <div className="row danger-row">
            <select value={moveTo} onChange={(e) => setMoveTo(e.target.value)} aria-label="move variables to">
              <option value="">delete its variables too</option>
              {all.filter((x) => x.id !== c.id).map((x) => <option key={x.id} value={x.id}>move variables to {x.title || x.name || x.id}</option>)}
            </select>
            <button className="btn danger small" disabled={all.length <= 1} onClick={() => {
              if (confirm(`Delete component ${c.title || c.id}${moveTo ? "" : ` and its ${members.length} variables`}?`))
                send([{ op: "deleteComponent", id: c.id, ...(moveTo ? { moveVariablesTo: moveTo } : {}) }]);
            }}><Icon.Trash size={13} /> Delete</button>
          </div>
        </div>
      )}
    </div>
  );
}

export function ComponentsTab() {
  const comps = useProject((s) => s.project?.doc.components ?? []);
  const send = useProject((s) => s.send);
  const [id, setId] = useState("");
  const [named, setNamed] = useState(true);
  const ok = isIdentifier(id) && !comps.some((c) => c.id === id);
  return (
    <div className="tab-body">
      <p className="muted small">Each equation set is a region on the map. A named set is a component: its names are kept apart (<code>retailer.inventory</code>) and it talks to the rest through its input and output variables.</p>
      {comps.map((c) => <CompCard key={c.id} c={c} all={comps} />)}
      <div className="card new">
        <div className="card-body row">
          <input className="mono" placeholder="new_component" value={id} onChange={(e) => setId(e.target.value)} aria-label="new component id" spellCheck={false} />
          <label className="check"><input type="checkbox" checked={named} onChange={(e) => setNamed(e.target.checked)} /> namespaced</label>
          <button className="btn primary small" disabled={!ok} onClick={() => {
            send([{ op: "addComponent", component: { id, name: named ? id : null, title: id.replace(/_/g, " "), metadata: {} } }]);
            setId("");
          }}><Icon.Plus size={13} /> Add</button>
        </div>
      </div>
    </div>
  );
}
