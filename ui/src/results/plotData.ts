// Turn run series into plot/table columns (pure, tested).
import type { Series, Variable } from "../doc/types";

export interface PlotSeries {
  key: string;              // unique: run|var|element
  label: string;            // "prey" / "prey[north]" / "prey · Run 2"
  varId: string;
  element: string;
  runId: string;
  unit: string;
  color: number;            // categorical slot, follows the variable+element (not the run)
  dash: number;             // dash style, follows the run (0 = solid = active run)
  values: (number | null)[];
}
/** `omitted`: variable+element lines left out to stay within the line budget (0 = none). */
export interface PlotData { time: number[]; series: PlotSeries[]; timeUnit: string; omitted?: number }

/** Most variables the panel fetches and plots at once (a canvas selection can hold hundreds). */
export const MAX_PLOT_VARS = 30;
/** Most lines drawn at once, over all compared runs: beyond this uPlot and its legend get slow
 *  (one 3-D array of a large model has thousands of elements). */
export const MAX_PLOT_LINES = 60;

/** The first `max` ids, and how many were left out. */
export function limitIds(ids: string[], max = MAX_PLOT_VARS): { ids: string[]; omitted: number } {
  return ids.length <= max ? { ids, omitted: 0 } : { ids: ids.slice(0, max), omitted: ids.length - max };
}

export const DASHES: (number[] | undefined)[] = [undefined, [6, 4], [2, 3], [10, 3, 2, 3], [1, 5]];

/** Element labels of a variable split per dimension: "north,small" → ["north","small"]. */
export function splitElement(label: string): string[] {
  return label === "" ? [] : label.split(",").map((x) => x.trim());
}

/** Does an element label pass the per-dimension filter? `chosen[d]` absent = all. */
export function elementAllowed(label: string, chosen: (string[] | undefined)[]): boolean {
  const parts = splitElement(label);
  return chosen.every((c, d) => c === undefined || parts[d] === undefined || c.includes(parts[d]));
}

function merged(times: number[][]): number[] {
  if (times.length === 1) return times[0];
  const same = times.every((t) => t.length === times[0].length && t.every((x, i) => x === times[0][i]));
  if (same) return times[0];
  return [...new Set(times.flat())].sort((a, b) => a - b);
}

export interface BuildArgs {
  runs: { id: string; name: string; data: Series }[];    // first = active run
  ids: string[];
  vars: Map<string, Variable>;
  elements: (varId: string) => (string[] | undefined)[]; // per-dimension choice
  timeUnit: string;
  maxLines?: number;                                     // default MAX_PLOT_LINES
}

export function buildPlotData({ runs, ids, vars, elements, timeUnit, maxLines = MAX_PLOT_LINES }: BuildArgs): PlotData {
  if (!runs.length) return { time: [], series: [], timeUnit };
  // the same variable+element lines in every run: the budget is shared by the runs, and
  // fairly by the variables (a huge array doesn't crowd out the others, and vice versa)
  const maxKeys = Math.max(1, Math.floor(maxLines / runs.length));
  const labels = ids.map((id) => {
    const choice = elements(id), seen = new Set<string>();
    for (const run of runs) for (const el of Object.keys(run.data.series[id] ?? {})) if (elementAllowed(el, choice)) seen.add(el);
    return [...seen];
  });
  const quota = fairShare(labels.map((l) => l.length), maxKeys);
  const keep = new Set(ids.flatMap((id, k) => labels[k].slice(0, quota[k]).map((el) => `${id}|${el}`)));
  const omitted = labels.reduce((a, l) => a + l.length, 0) - keep.size;
  const time = merged(runs.map((r) => r.data.time));
  const colorOf = new Map<string, number>();
  const series: PlotSeries[] = [];
  const multiRun = runs.length > 1;
  runs.forEach((run, ri) => {
    const pos = run.data.time === time ? null : new Map(run.data.time.map((t, i) => [t, i]));
    for (const id of ids) {
      const els = run.data.series[id];
      if (!els) continue;
      const choice = elements(id);
      for (const [el, ys] of Object.entries(els)) {
        if (!elementAllowed(el, choice)) continue;
        const ck = `${id}|${el}`;
        if (!keep.has(ck)) continue;
        if (!colorOf.has(ck)) colorOf.set(ck, colorOf.size);
        const values = pos ? time.map((t) => { const i = pos.get(t); return i === undefined ? null : ys[i] ?? null; })
          : ys.map((y) => (y == null || Number.isNaN(y) ? null : y));
        const base = el ? `${id}[${el}]` : id;
        series.push({
          key: `${run.id}|${ck}`, label: multiRun ? `${base} · ${run.name}` : base, varId: id, element: el,
          runId: run.id, unit: vars.get(id)?.unit ?? "", color: colorOf.get(ck)!, dash: ri % DASHES.length, values,
        });
      }
    }
  });
  return { time, series, timeUnit, omitted };
}

/** Split `budget` among items wanting `sizes`: equal shares, what an item doesn't need goes to the
 *  others (water filling); when there are more items than budget, the first ones get one each. */
export function fairShare(sizes: number[], budget: number): number[] {
  const q = sizes.map(() => 0);
  let left = Math.max(0, budget);
  let open = sizes.map((_, i) => i).filter((i) => sizes[i] > 0);
  while (left > 0 && open.length) {
    const share = Math.floor(left / open.length);
    if (share === 0) { for (const i of open.slice(0, left)) q[i]++; break; }
    for (const i of open) { const g = Math.min(share, sizes[i] - q[i]); q[i] += g; left -= g; }
    open = open.filter((i) => q[i] < sizes[i]);
  }
  return q;
}

/** What the plot leaves out, in words ("" = nothing): variables beyond MAX_PLOT_VARS, lines beyond the budget. */
export function omittedNote(omittedVars: number, omittedLines: number): string {
  const parts: string[] = [];
  if (omittedVars) parts.push(`${omittedVars} more variable${omittedVars === 1 ? "" : "s"} not plotted`);
  if (omittedLines) parts.push(`${omittedLines} more line${omittedLines === 1 ? "" : "s"} not drawn`);
  return parts.length ? `${parts.join("; ")}: pick fewer variables or elements.` : "";
}

/** Axis label from the units: one unit → it; several → "mixed units" (each series names its unit). */
export function axisLabel(series: PlotSeries[]): string {
  const units = [...new Set(series.map((s) => s.unit || "dimensionless"))];
  if (!units.length) return "";
  return units.length === 1 ? units[0] : "mixed units";
}

/** Rows for the table view: at most `maxRows` (evenly strided, always with the last row). */
export function tableRows(d: PlotData, maxRows = 500): number[] {
  const n = d.time.length;
  if (n <= maxRows) return Array.from({ length: n }, (_, i) => i);
  const stride = Math.ceil(n / maxRows);
  const rows: number[] = [];
  for (let i = 0; i < n; i += stride) rows.push(i);
  if (rows.at(-1) !== n - 1) rows.push(n - 1);
  return rows;
}

/** Relative size under which a value is rounding noise of the computation (e.g. `1 - 0.9 - 0.1`). */
export const ZERO_REL = 1e-12;

/** Smallest and largest finite value (`[Infinity, -Infinity]` when there is none). */
export function valueRange(values: Iterable<number | null | undefined>): [number, number] {
  let lo = Infinity, hi = -Infinity;
  for (const y of values) if (y != null && Number.isFinite(y)) { if (y < lo) lo = y; if (y > hi) hi = y; }
  return [lo, hi];
}

/** `x`, or 0 when it is float noise next to the values it comes with (their range `lo..hi`):
 *  |x| ≤ 1e-12 × the range's scale, or ≤ 1e-12 when the range is a single value (a stock
 *  showing 2.2e-16 is empty). */
export function snapZero(x: number, lo: number, hi: number): number {
  if (!Number.isFinite(x)) return x;
  const scale = hi > lo ? Math.max(hi - lo, Math.abs(lo), Math.abs(hi)) : 1;
  return Math.abs(x) <= ZERO_REL * scale ? 0 : x;
}

/** Per series: its values with float noise snapped to 0 (for labels; plots keep the raw data). */
export function snappedFmt(values: (number | null)[]): (x: number | null | undefined) => string {
  const [lo, hi] = valueRange(values);
  return (x) => fmt(x == null ? x : snapZero(x, lo, hi));
}

export function fmt(x: number | null | undefined): string {
  if (x == null || Number.isNaN(x)) return "–";
  const a = Math.abs(x);
  if (a !== 0 && (a >= 1e6 || a < 1e-3)) return x.toExponential(3);
  return Number(x.toPrecision(5)).toString();
}
