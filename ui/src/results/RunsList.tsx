import { api } from "../api/client";
import type { RunRecord } from "../doc/types";
import { useProject } from "../store/project";
import { deleteRun } from "./actions";
import { useResults } from "./state";

export function runLabel(r: RunRecord, localNames: Record<string, string>): string {
  return localNames[r.id] ?? r.name;
}

export function RunsList({ active }: { active: string | null }) {
  const runs = useProject((s) => s.runs);
  const setActiveRun = useProject((s) => s.setActiveRun);
  const { localNames, compare, sliderRun, dispatch } = useResults();
  if (!runs.length) return <div className="res-empty">No runs yet. Press Run (Ctrl+Enter).</div>;
  return (
    <ul className="res-runs" data-testid="runs-list">
      {[...runs].reverse().map((r) => (
        <li key={r.id} className={r.id === active ? "active" : ""} onClick={() => r.status === "done" && setActiveRun(r.id)}
          title={r.error ?? Object.entries(r.params).map(([k, v]) => `${k} = ${v}`).join("\n")}>
          <input type="checkbox" aria-label="compare" title="Overlay on the plot (compare)"
            checked={compare.includes(r.id) || r.id === active} disabled={r.id === active || r.status !== "done"}
            onClick={(e) => e.stopPropagation()} onChange={() => dispatch({ type: "toggleCompare", id: r.id })} />
          <span className={`res-status ${r.status}`} title={r.status} />
          <input className="res-run-name" value={runLabel(r, localNames)} aria-label="run name"
            onClick={(e) => e.stopPropagation()}
            onChange={(e) => dispatch({ type: "rename", id: r.id, name: e.target.value })} />
          {r.id === sliderRun && (
            <button className="res-chip" title="Keep this run (the next slider change will not replace it)"
              onClick={(e) => { e.stopPropagation(); dispatch({ type: "keep", id: r.id }); }}>keep</button>
          )}
          <span className="res-secs">{r.seconds != null ? `${r.seconds.toFixed(1)}s` : r.status === "error" ? "error" : "…"}</span>
          {r.status === "done" && (
            <>
              <a href={api.exportUrl(r.id, "csv")} download onClick={(e) => e.stopPropagation()} title="Export CSV">CSV</a>
              <a href={api.exportUrl(r.id, "xlsx")} download onClick={(e) => e.stopPropagation()} title="Export Excel">XLSX</a>
            </>
          )}
          <button className="res-x" aria-label="delete run" title="Delete run"
            onClick={(e) => { e.stopPropagation(); void deleteRun(r.id); }}>×</button>
        </li>
      ))}
    </ul>
  );
}
