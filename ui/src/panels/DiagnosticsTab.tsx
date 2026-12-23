// Diagnostics: per variable (engine) and global (last api.check()). Click → select the variable.
import { useProject } from "../store/project";
import { useUi } from "../shell/ui";
import { checkModel } from "../shell/actions";
import { Icon } from "../shell/icons";
import type { Diagnostic } from "../doc/types";
import { useState } from "react";

const SEV_ORDER = { error: 0, warning: 1, info: 2 } as const;

function DiagIcon({ d }: { d: Diagnostic }) {
  return d.severity === "error" ? <Icon.Error size={13} /> : d.severity === "warning" ? <Icon.Warning size={13} /> : <Icon.Info size={13} />;
}

export function DiagnosticsTab() {
  const vars = useProject((s) => s.vars);
  const select = useProject((s) => s.select);
  const setSideTab = useUi((s) => s.setSideTab);
  const check = useUi((s) => s.check);
  const [busy, setBusy] = useState(false);
  const rows: { id: string; d: Diagnostic }[] = [];
  for (const v of vars.values()) for (const d of v.diagnostics ?? []) rows.push({ id: v.id, d });
  // diagnostics of the last check for variables whose own list doesn't have them yet
  for (const [id, ds] of Object.entries(check?.byVar ?? {}))
    for (const d of ds) if (!rows.some((r) => r.id === id && r.d.message === d.message)) rows.push({ id, d });
  rows.sort((a, b) => SEV_ORDER[a.d.severity] - SEV_ORDER[b.d.severity] || a.id.localeCompare(b.id));
  return (
    <div className="tab-body">
      <div className="row">
        <button className="btn primary small" disabled={busy} onClick={async () => { setBusy(true); await checkModel(); setBusy(false); }}>
          <Icon.Check size={13} /> {busy ? "Checking…" : "Check model"}
        </button>
        <span className="muted small">{check ? `Checked ${new Date(check.at).toLocaleTimeString()}: ${check.ok ? "builds" : "does not build"}` : "Builds the model and checks units."}</span>
      </div>
      {check && check.global.length > 0 && (
        <>
          <h4>Model</h4>
          <ul className="diag-list">
            {check.global.map((d, i) => <li key={i} className={"diag " + d.severity}><DiagIcon d={d} /><span>{d.message}</span><span className="muted small">{d.source}</span></li>)}
          </ul>
        </>
      )}
      <h4>Variables</h4>
      {rows.length === 0 ? <p className="muted">No problems.</p> : (
        <ul className="diag-list">
          {rows.map((r, i) => (
            <li key={i} className={"diag clickable " + r.d.severity} onClick={() => { select([r.id]); setSideTab("inspector"); }}>
              <DiagIcon d={r.d} /><strong className="mono">{r.id}</strong><span>{r.d.message}</span><span className="muted small">{r.d.source}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
