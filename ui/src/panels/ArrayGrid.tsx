// A grid editor for array parameters: rows = first dimension's elements, columns = second's.
import { parseArrayLiteral, printArrayLiteral, shapeGrid } from "./lib/arrayLiteral";
import type { Dimension } from "../doc/types";

export function ArrayGrid({ value, dims, onCommit }: { value: string; dims: Dimension[]; onCommit: (v: string) => void }) {
  const rowsDim = dims[0], colsDim = dims[1];
  const nr = rowsDim.elements.length, nc = colsDim ? colsDim.elements.length : 1;
  const parsed = parseArrayLiteral(value);
  // a scalar value fills every cell
  const scalar = parsed == null && /^\s*[-+]?[\d.]+(e[-+]?\d+)?\s*$/i.test(value) ? value.trim() : null;
  const vector = !colsDim;
  const grid = shapeGrid(nr, nc, scalar ?? "0", parsed && vector ? parsed.map((r) => [r[0]]) : parsed);
  const mismatch = parsed != null && (parsed.length !== nr || (!vector && parsed.some((r) => r.length !== nc)));
  const set = (i: number, j: number, s: string) => {
    const g = grid.map((r) => [...r]);
    g[i][j] = s.trim() || "0";
    onCommit(printArrayLiteral(g, vector));
  };
  return (
    <div className="array-grid">
      {mismatch && <div className="warn-text small">The value's shape doesn't match the dimensions; editing a cell rewrites it to {nr}{vector ? "" : `×${nc}`}.</div>}
      <table>
        <thead>
          <tr><th className="corner">{rowsDim.name}{colsDim ? ` \\ ${colsDim.name}` : ""}</th>
            {(colsDim ? colsDim.elements : ["value"]).map((e) => <th key={e}>{e}</th>)}</tr>
        </thead>
        <tbody>
          {rowsDim.elements.map((re, i) => (
            <tr key={re}>
              <th>{re}</th>
              {grid[i].map((c, j) => (
                <td key={j}>
                  <input className="mono num" defaultValue={c} key={c} aria-label={`${re}${colsDim ? ", " + colsDim.elements[j] : ""}`}
                    onBlur={(e) => { if (e.target.value !== c) set(i, j, e.target.value); }}
                    onKeyDown={(e) => {
                      const el = e.target as HTMLInputElement;
                      if (e.key === "Enter" || e.key === "ArrowDown" || e.key === "ArrowUp") {
                        const td = el.closest("tr")?.[e.key === "ArrowUp" ? "previousElementSibling" : "nextElementSibling"]?.children[j + 1];
                        const next = td?.querySelector("input") as HTMLInputElement | null;
                        if (next) { next.focus(); next.select(); } else el.blur();
                        e.preventDefault();
                      }
                      if (e.key === "Escape") { el.value = c; el.blur(); }
                    }} />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
