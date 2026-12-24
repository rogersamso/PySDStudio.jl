// Rows of the Variables list (pure, tested): search, shown variables first, capped.
import type { Variable } from "../doc/types";

/** Most rows the list renders: a large model has thousands of variables; search finds the rest. */
export const MAX_PICKER_ROWS = 200;

/** The variables to list for search text `q`: no lookups, the shown ones first, then by id;
 *  at most `max` rows (the shown ones always fit first). `more` = matches left out. */
export function pickerRows(vars: Iterable<Variable>, q: string, shown: string[], max = MAX_PICKER_ROWS):
  { rows: Variable[]; more: number } {
  const needle = q.trim().toLowerCase();
  const on = new Set(shown);
  const hits: Variable[] = [];
  for (const v of vars) {
    if (v.kind === "lookup") continue;
    if (needle && !v.id.toLowerCase().includes(needle) && !(v.title ?? "").toLowerCase().includes(needle)) continue;
    hits.push(v);
  }
  hits.sort((a, b) => Number(on.has(b.id)) - Number(on.has(a.id)) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return hits.length <= max ? { rows: hits, more: 0 } : { rows: hits.slice(0, max), more: hits.length - max };
}
