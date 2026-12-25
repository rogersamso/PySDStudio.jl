// The banner over the map for a read-only model (a Python PySD model, design.md §8): what it is,
// what can be done with it, and Convert to PySD.jl (or why it can't be converted).
import { useState } from "react";
import { isReadOnly } from "../doc/types";
import { useProject } from "../store/project";
import { convertToJulia } from "./actions";

const base = (p: string) => p.split(/[\\/]/).pop() ?? p;

export function ReadOnlyBanner() {
  const project = useProject((s) => s.project);
  const [busy, setBusy] = useState(false);
  if (!project || !isReadOnly(project)) return null;
  const file = base(project.python?.file ?? `${project.name}.py`);
  const stem = file.replace(/\.py$/i, "");
  const source = project.python?.source ? base(project.python.source) : null;
  const convert = async () => {
    setBusy(true);
    try { await convertToJulia(); } finally { setBusy(false); }
  };
  return (
    <div className="ro-banner" role="region" aria-label="Read-only model">
      <span className="ro-badge">Read-only</span>
      <span className="ro-text">
        <strong>{file}</strong> is a Python PySD model. You can explore it (map, lenses, equations) and run it with
        Python PySD, but not edit it.
      </span>
      {source ? (
        <button type="button" className="ro-convert" onClick={() => void convert()} disabled={busy}
          title={`Translate ${source} again into a PySD.jl project you can edit (the runs made so far stay, to compare)`}>
          {busy ? "Converting…" : "Convert to PySD.jl"}
        </button>
      ) : (
        <span className="ro-why" data-testid="ro-why">
          To edit it, convert it to PySD.jl: put the model it was translated from ({stem}.mdl or an XMILE file) next to
          {" "}{file} and open it again, or import that model with Import .mdl / XMILE.
        </span>
      )}
    </div>
  );
}
