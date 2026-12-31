// The banner over the map for a model of another of PySD's backends (design.md §8): a Python PySD
// model (read-only) or a ModelingToolkit one (edited in its code): what it is, what can be done with
// it, and Convert to PySD.jl: from the .mdl/XMILE it was translated from when that is next to the
// file, else (a Python model) from its Python code. After a conversion, ConversionNotice says how
// it went and which variables are left to write in Julia.
import { useState } from "react";
import { isTranslated } from "../doc/types";
import { useProject } from "../store/project";
import { convertToJulia } from "./actions";
import { useUi } from "./ui";

const base = (p: string) => p.split(/[\\/]/).pop() ?? p;

export function ReadOnlyBanner() {
  const project = useProject((s) => s.project);
  const [busy, setBusy] = useState(false);
  if (!project || !isTranslated(project)) return null;
  const mtk = project.backend === "mtk";
  const file = base(mtk ? project.mtk?.file ?? `${project.name}.jl` : project.python?.file ?? `${project.name}.py`);
  const stem = file.replace(/\.(py|jl)$/i, "");
  const src = mtk ? project.mtk?.source : project.python?.source;
  const source = src ? base(src) : null;
  const convert = async () => {
    setBusy(true);
    try { await convertToJulia(); } finally { setBusy(false); }
  };
  return (
    <div className={"ro-banner" + (mtk ? " mtk-banner" : "")} role="region" aria-label={mtk ? "ModelingToolkit model" : "Read-only model"}>
      <span className="ro-badge">{mtk ? "ModelingToolkit" : "Read-only"}</span>
      <span className="ro-text">
        {mtk
          ? <><strong>{file}</strong> is a ModelingToolkit model (PySD&apos;s MTK backend), run with its own run_model.
            Saving writes your changes into its code, and leaves the rest of it as it is. Its expressions are
            ModelingToolkit code; dimensions, lookups, data and its files&apos; components are changed in the code.</>
          : <><strong>{file}</strong> is a Python PySD model. You can explore it (map, lenses, equations) and run it with
            Python PySD, but not edit it.</>}
      </span>
      <button type="button" className="ro-convert" onClick={() => void convert()} disabled={busy || (mtk && !source)}
        title={source
          ? `Translate ${source} again into a PySD.jl project you can edit (the runs made so far stay, to compare)`
          : `Convert the Python code of ${file} into a PySD.jl project you can edit: what can't be converted is ` +
            "marked with an error, for you to write in Julia (the runs made so far stay, to compare)"}>
        {busy ? "Converting…" : "Convert to PySD.jl"}
      </button>
      {!source && mtk && (
        <span className="ro-why" data-testid="ro-why">
          To convert it, put the model it was translated from ({stem}.mdl or an XMILE file) next to {file}: Convert
          translates that model again.
        </span>
      )}
      {!source && !mtk && (
        <span className="ro-why" data-testid="ro-why">
          The model it was translated from ({stem}.mdl or an XMILE file) isn't next to {file}: Convert writes its
          Python code in Julia instead, and marks what it can't convert for you to finish.
        </span>
      )}
    </div>
  );
}

/** After Convert to PySD.jl: where the model came from and what is left to do, until dismissed or
 *  another model is opened. The variables left as Python placeholders are links to them. */
export function ConversionNotice() {
  const c = useProject((s) => s.conversion);
  const project = useProject((s) => s.project);
  const select = useProject((s) => s.select);
  const setConversion = useProject((s) => s.setConversion);
  const setSideTab = useUi((s) => s.setSideTab);
  if (!c || !project || isTranslated(project)) return null;
  const left = c.attention.filter((id) => useProject.getState().vars.has(id));
  const n = c.attention.length;
  return (
    <div className={"ro-banner conv-notice" + (n ? " conv-todo" : "")} role="status" aria-label="Conversion">
      <span className="ro-badge">Converted</span>
      <span className="ro-text">
        {c.from === "source"
          ? <>Translated again from <strong>{base(c.file)}</strong>: a PySD.jl project you can edit.</>
          : n === 0
            ? <>Converted from the Python code of <strong>{base(c.file)}</strong>: all {c.variables} variables.</>
            : <>Converted from the Python code of <strong>{base(c.file)}</strong>: {n} of {c.variables} variable{c.variables === 1 ? "" : "s"}
              {" "}need{n === 1 ? "s" : ""} attention. {n === 1 ? "It holds" : "They hold"} the Python code as python"…", marked with
              {" "}an error: write {n === 1 ? "it" : "them"} in Julia.</>}
        {c.from === "python" && " Compare a run with the Python run to check it."}
      </span>
      <button type="button" className="conv-close" aria-label="Dismiss" title="Dismiss" onClick={() => setConversion(null)}>×</button>
      {left.length > 0 && (
        <span className="conv-list">
          {left.slice(0, 12).map((id) => (
            <button key={id} type="button" className="var-link" onClick={() => { select([id]); setSideTab("inspector"); }}>{id}</button>
          ))}
          {left.length > 12 && <span> and {left.length - 12} more (see Problems)</span>}
        </span>
      )}
    </div>
  );
}
