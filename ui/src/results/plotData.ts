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
export interface PlotData { time: number[]; series: PlotSeries[]; timeUnit: string }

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
}

export function buildPlotData({ runs, ids, vars, elements, timeUnit }: BuildArgs): PlotData {
  if (!runs.length) return { time: [], series: [], timeUnit };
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
  return { time, series, timeUnit };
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

export function fmt(x: number | null | undefined): string {
  if (x == null || Number.isNaN(x)) return "–";
  const a = Math.abs(x);
  if (a !== 0 && (a >= 1e6 || a < 1e-3)) return x.toExponential(3);
  return Number(x.toPrecision(5)).toString();
}
