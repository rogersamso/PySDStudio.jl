// Code blocks: Julia the editor can't draw (helper functions, types), kept verbatim.
import { useState } from "react";
import { useProject } from "../store/project";
import { EquationEditor } from "../editor/EquationEditor";
import { TextInput } from "./fields";
import { Icon } from "../shell/icons";

export function CodeTab() {
  const blocks = useProject((s) => s.project?.doc.code ?? []);
  const send = useProject((s) => s.send);
  const [file, setFile] = useState("code.jl");
  return (
    <div className="tab-body">
      <p className="muted small">Julia code kept as it is: helper functions, types, constants the equations call. Ctrl+Enter or leaving the editor saves the block.</p>
      {blocks.map((b) => (
        <div className="card" key={b.id}>
          <div className="card-head">
            <TextInput value={b.file} mono ariaLabel="file" className="grow" onCommit={(f) => send([{ op: "setCode", block: { ...b, file: f } }])} />
            <span className="muted small">{b.id}</span>
            <button className="icon-btn" title="Delete block" onClick={() => confirm("Delete this code block?") && send([{ op: "deleteCode", id: b.id }])}><Icon.Trash size={13} /></button>
          </div>
          <EquationEditor code lint={false} value={b.source} placeholder="# Julia code: helper functions, types, values the equations use" ariaLabel={`code block ${b.id}`} onCommit={(source) => send([{ op: "setCode", block: { ...b, source } }])} />
        </div>
      ))}
      <div className="row">
        <input className="mono" value={file} onChange={(e) => setFile(e.target.value)} aria-label="new block file" spellCheck={false} />
        <button className="btn small" onClick={() => {
          const n = blocks.length + 1;
          let id = `code${n}`;
          for (let k = n; blocks.some((b) => b.id === id); k++) id = `code${k + 1}`;
          send([{ op: "setCode", block: { id, file: file || "code.jl", source: "" } }]);
        }}><Icon.Plus size={13} /> Add code block</button>
      </div>
    </div>
  );
}
