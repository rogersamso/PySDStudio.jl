// Inputs (Excel sheets) and custom units.
import { useState } from "react";
import { useProject } from "../store/project";
import { TextInput } from "./fields";
import { isIdentifier } from "./lib/util";
import { Icon } from "../shell/icons";

function usesName(exprs: (string | undefined)[], name: string) {
  const re = new RegExp(`(?<![\\w.])${name}(?![\\w])`);
  return exprs.some((e) => e && re.test(e));
}

export function InputsTab() {
  const inputs = useProject((s) => s.project?.doc.inputs ?? []);
  const vars = useProject((s) => s.vars);
  const send = useProject((s) => s.send);
  const [n, setN] = useState({ name: "", file: "", sheet: "" });
  const ok = isIdentifier(n.name) && !inputs.some((i) => i.name === n.name) && n.file.trim() && n.sheet.trim();
  return (
    <div className="tab-body">
      <p className="muted small">Excel sheets the model reads with <code>constant</code>, <code>lookup</code> and <code>data</code>. A run can replace a sheet with another (a scenario).</p>
      <table className="grid-table">
        <thead><tr><th>Name</th><th>File</th><th>Sheet</th><th>Used</th><th /></tr></thead>
        <tbody>
          {inputs.map((i) => {
            const used = [...vars.values()].filter((v) => usesName([v.value, v.equation], i.name)).length;
            return (
              <tr key={i.name}>
                <td><TextInput value={i.name} mono ariaLabel="input name"
                  validate={(s) => (!isIdentifier(s) ? "Not an identifier" : s !== i.name && inputs.some((x) => x.name === s) ? "Name taken" : null)}
                  onCommit={(name) => {
                    if (used && !confirm(`${used} variables read ${i.name}; their expressions are not renamed. Rename anyway?`)) return;
                    send([{ op: "deleteInput", name: i.name }, { op: "setInput", input: { ...i, name } }]);
                  }} /></td>
                <td><TextInput value={i.file} mono ariaLabel="file" onCommit={(file) => send([{ op: "setInput", input: { ...i, file } }])} /></td>
                <td><TextInput value={i.sheet} ariaLabel="sheet" onCommit={(sheet) => send([{ op: "setInput", input: { ...i, sheet } }])} /></td>
                <td className="muted small">{used}</td>
                <td><button className="icon-btn" title={`Delete ${i.name}`} onClick={() => (!used || confirm(`${used} variables read ${i.name}. Delete anyway?`)) && send([{ op: "deleteInput", name: i.name }])}><Icon.Trash size={13} /></button></td>
              </tr>
            );
          })}
          <tr className="new-row">
            <td><input className="mono" placeholder="name" value={n.name} onChange={(e) => setN({ ...n, name: e.target.value })} aria-label="new input name" spellCheck={false} /></td>
            <td><input className="mono" placeholder="inputs.xlsx" value={n.file} onChange={(e) => setN({ ...n, file: e.target.value })} aria-label="new input file" spellCheck={false} /></td>
            <td><input placeholder="Sheet1" value={n.sheet} onChange={(e) => setN({ ...n, sheet: e.target.value })} aria-label="new input sheet" /></td>
            <td colSpan={2}><button className="btn primary small" disabled={!ok} onClick={() => { send([{ op: "setInput", input: { ...n } }]); setN({ name: "", file: "", sheet: "" }); }}>Add</button></td>
          </tr>
        </tbody>
      </table>
      <small className="muted">File paths are relative to the project folder.</small>
    </div>
  );
}

export function UnitsTab() {
  const units = useProject((s) => s.project?.doc.units ?? []);
  const send = useProject((s) => s.send);
  const [n, setN] = useState({ symbol: "", name: "", definition: "" });
  const ok = isIdentifier(n.symbol) && !units.some((u) => u.symbol === n.symbol);
  return (
    <div className="tab-body">
      <p className="muted small">Units Unitful.jl doesn't have (people, cases, widgets…). Each becomes a <code>@unit</code> line in <code>units.jl</code>; leave the definition empty for a unit of its own dimension.</p>
      <table className="grid-table">
        <thead><tr><th>Symbol</th><th>Name</th><th>Definition</th><th /></tr></thead>
        <tbody>
          {units.map((u) => (
            <tr key={u.symbol}>
              <td className="mono">{u.symbol}</td>
              <td><TextInput value={u.name} ariaLabel="unit name" onCommit={(name) => send([{ op: "setUnit", unit: { ...u, name } }])} /></td>
              <td><TextInput value={u.definition} mono ariaLabel="definition" placeholder="own dimension" onCommit={(definition) => send([{ op: "setUnit", unit: { ...u, definition } }])} /></td>
              <td><button className="icon-btn" title={`Delete ${u.symbol}`} onClick={() => send([{ op: "deleteUnit", symbol: u.symbol }])}><Icon.Trash size={13} /></button></td>
            </tr>
          ))}
          <tr className="new-row">
            <td><input className="mono" placeholder="person" value={n.symbol} onChange={(e) => setN({ ...n, symbol: e.target.value })} aria-label="new unit symbol" spellCheck={false} /></td>
            <td><input placeholder="Person" value={n.name} onChange={(e) => setN({ ...n, name: e.target.value })} aria-label="new unit name" /></td>
            <td><input className="mono" placeholder="(own dimension)" value={n.definition} onChange={(e) => setN({ ...n, definition: e.target.value })} aria-label="new unit definition" spellCheck={false} /></td>
            <td><button className="btn primary small" disabled={!ok} onClick={() => { send([{ op: "setUnit", unit: { ...n, name: n.name || n.symbol } }]); setN({ symbol: "", name: "", definition: "" }); }}>Add</button></td>
          </tr>
        </tbody>
      </table>
    </div>
  );
}
