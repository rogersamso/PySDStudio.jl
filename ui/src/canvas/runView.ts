// Values of the active run at the canvas's time cursor, for the tanks (stock levels) and the
// ribbons (flow widths and directions). Kept in a small store so that moving the cursor re-renders
// only the stocks and flows whose value changed, never rebuilding the scene.
import { useEffect, useMemo } from "react";
import { create } from "zustand";
import type { Variable } from "../doc/types";
import { useProject } from "../store/project";
import { useSeries } from "../results/series";
import { snapZero } from "../results/plotData";
import { useCanvas } from "./state";

export interface StockView { value: number; level: number }      // level 0..1
export interface FlowView { value: number; width: number }       // width in px

export const RIBBON_MIN = 6, RIBBON_MAX = 28, RIBBON_DEFAULT = 14;

interface RunViewState {
  active: boolean;
  time: number | null;
  stocks: Map<string, StockView>;
  flows: Map<string, FlowView>;
}

export const useRunView = create<RunViewState>(() => ({ active: false, time: null, stocks: new Map(), flows: new Map() }));

/** An arrayed variable's value: the sum over its elements (scalars: the one series). */
function total(series: Record<string, number[]> | undefined, i: number): number | null {
  if (!series) return null;
  let s = 0, any = false;
  for (const ys of Object.values(series)) {
    const y = ys[Math.min(i, ys.length - 1)];
    if (Number.isFinite(y)) { s += y; any = true; }
  }
  return any ? s : null;
}

function range(series: Record<string, number[]>): [number, number] {
  let lo = Infinity, hi = -Infinity;
  const n = Math.max(...Object.values(series).map((ys) => ys.length));
  for (let i = 0; i < n; i++) {
    const t = total(series, i);
    if (t === null) continue;
    lo = Math.min(lo, t); hi = Math.max(hi, t);
  }
  return [lo, hi];
}

/** Level of a stock in its tank: value over the run's max (and the limits, when given). */
export function stockLevel(value: number, runRange: [number, number], v: Variable): number {
  const lim = v.limits;
  const lo = Math.min(0, lim?.[0] ?? runRange[0], runRange[0]);
  const hi = Math.max(lim?.[1] ?? runRange[1], runRange[1]);
  if (!(hi > lo)) return value > 0 ? 1 : 0;
  return Math.max(0, Math.min(1, (value - lo) / (hi - lo)));
}

/** Ribbon width: |flow| over the model's largest |flow| in the run, clamped. */
export function ribbonWidth(value: number, maxAbs: number): number {
  if (!(maxAbs > 0)) return RIBBON_MIN;
  return RIBBON_MIN + (RIBBON_MAX - RIBBON_MIN) * Math.min(1, Math.abs(value) / maxAbs);
}

/** Keeps useRunView in step with the active run and the time cursor. Mount once (the map). */
export function useRunViewSync() {
  const runId = useProject((s) => s.activeRun);
  const vars = useProject((s) => s.vars);
  const timeIndex = useCanvas((s) => s.timeIndex);
  const ids = useMemo(() => [...vars.values()].filter((v) => v.kind === "stock" || v.kind === "flow").map((v) => v.id).sort(), [vars]);
  const { data } = useSeries(runId, ids);
  // ranges over the whole run (independent of the cursor)
  const ranges = useMemo(() => {
    const own = new Map<string, [number, number]>();   // each series' range: what its noise is measured against
    let flowMax = 0;
    if (data) for (const id of ids) {
      const s = data.series[id];
      if (!s) continue;
      const r = range(s);
      own.set(id, r);
      if (vars.get(id)?.kind !== "stock") flowMax = Math.max(flowMax, Math.abs(r[0]), Math.abs(r[1]));
    }
    return { own, flowMax };
  }, [data, ids, vars]);

  useEffect(() => {
    if (!data || !data.time.length) {
      useRunView.setState({ active: false, time: null, stocks: new Map(), flows: new Map() });
      return;
    }
    const n = data.time.length;
    const i = timeIndex === null ? n - 1 : Math.max(0, Math.min(n - 1, timeIndex));
    const prev = useRunView.getState();
    const stocks = new Map<string, StockView>(), flows = new Map<string, FlowView>();
    for (const id of ids) {
      const v = vars.get(id);
      const raw = total(data.series[id], i);
      if (!v || raw === null) continue;
      if (v.kind === "stock") {
        const r = ranges.own.get(id) ?? [raw, raw];
        const value = snapZero(raw, r[0], r[1]);       // a stock at 2.2e-16 is empty
        const level = stockLevel(value, r, v);
        const old = prev.stocks.get(id);
        stocks.set(id, old && old.value === value && old.level === level ? old : { value, level });
      } else {
        // against the flow's own range, not the largest flow's: a small flow next to a big one keeps its value
        const r = ranges.own.get(id) ?? [raw, raw];
        const value = snapZero(raw, r[0], r[1]);
        const width = ribbonWidth(value, ranges.flowMax);
        const old = prev.flows.get(id);
        flows.set(id, old && old.value === value && old.width === width ? old : { value, width });
      }
    }
    useRunView.setState({ active: true, time: data.time[i], stocks, flows });
  }, [data, timeIndex, ids, vars, ranges]);

  return data;
}

/** Short number for labels: 3 significant digits, k/M for large values. */
export function fmt(x: number): string {
  const a = Math.abs(x);
  if (a === 0) return "0";
  if (a >= 1e6) return (x / 1e6).toPrecision(3).replace(/\.?0+$/, "") + "M";
  if (a >= 1e4) return (x / 1e3).toPrecision(3).replace(/\.?0+$/, "") + "k";
  if (a >= 100) return x.toFixed(0);
  if (a >= 0.01) return x.toPrecision(3).replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "");
  return x.toExponential(1);
}
