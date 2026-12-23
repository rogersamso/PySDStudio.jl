// Array literals ↔ grids, for parameters over dimensions.
//   1 dim:  [1, 2, 3]            (a vector)
//   2 dims: [1 2; 3 4]           (rows = first dim, columns = second)
// Cells are expression text (usually numbers).

/** Parse a literal into rows of cells. A vector gives one cell per row. null when not a plain literal. */
export function parseArrayLiteral(expr: string): string[][] | null {
  const s = (expr ?? "").trim();
  if (!s.startsWith("[") || !s.endsWith("]")) return null;
  const body = s.slice(1, -1).trim();
  if (body === "") return [];
  if (/[[\]]/.test(body)) return null;              // nested brackets: not handled
  if (body.includes(";") || (!body.includes(",") && /\S\s+\S/.test(body))) {
    // matrix: rows by ';' (or newline), cells by whitespace
    const rows = body.split(/;|\n/).map((r) => r.trim()).filter(Boolean);
    return rows.map((r) => splitCells(r));
  }
  // vector
  return body.split(",").map((x) => [x.trim()]);
}

function splitCells(row: string): string[] {
  // whitespace-separated, but keep things like `-1` and `2e-3` together; parentheses group
  const out: string[] = [];
  let depth = 0, cur = "";
  for (const c of row) {
    if (c === "(") depth++;
    if (c === ")") depth--;
    if (/\s/.test(c) && depth === 0) { if (cur) out.push(cur); cur = ""; } else cur += c;
  }
  if (cur) out.push(cur);
  return out;
}

/** Print a grid. vector=true prints `[a, b, c]` from a one-column grid. */
export function printArrayLiteral(rows: string[][], vector: boolean): string {
  if (vector) return `[${rows.map((r) => r[0] ?? "0").join(", ")}]`;
  return `[${rows.map((r) => r.join(" ")).join("; ")}]`;
}

/** An empty grid shaped by the element counts (first dim rows, second dim columns), filled with fill. */
export function shapeGrid(nRows: number, nCols: number, fill = "0", from?: string[][] | null): string[][] {
  return Array.from({ length: nRows }, (_, i) =>
    Array.from({ length: nCols }, (_, j) => from?.[i]?.[j] ?? fill));
}
