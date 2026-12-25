import { fmt, snappedFmt, tableRows, type PlotData } from "./plotData";

export function TableView({ data, empty = "Nothing to show yet." }: { data: PlotData; empty?: string }) {
  if (!data.series.length) return <div className="res-empty">{empty}</div>;
  const rows = tableRows(data);
  const cell = data.series.map((s) => snappedFmt(s.values));
  return (
    <div className="res-table-wrap" data-testid="results-table">
      <table className="res-table">
        <thead>
          <tr>
            <th>time{data.timeUnit ? ` (${data.timeUnit})` : ""}</th>
            {data.series.map((s) => <th key={s.key}>{s.label}{s.unit ? <span className="res-unit"> {s.unit}</span> : null}</th>)}
          </tr>
        </thead>
        <tbody>
          {rows.map((i) => (
            <tr key={i}>
              <td>{fmt(data.time[i])}</td>
              {data.series.map((s, k) => <td key={s.key}>{cell[k](s.values[i])}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
      {rows.length < data.time.length && (
        <div className="res-note">Showing {rows.length} of {data.time.length} rows; export CSV for all of them.</div>
      )}
    </div>
  );
}
