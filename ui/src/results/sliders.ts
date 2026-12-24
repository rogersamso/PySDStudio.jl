// Slider logic for parameters with `limits` (pure, tested).
import type { RunRecord, Series, Variable } from "../doc/types";

export interface SliderSpec {
  id: string;
  label: string;
  unit: string;
  min: number;
  max: number;
  step: number;
  value: number;          // the model's value
}

/** A "nice" step near `raw`: 1, 2 or 5 × 10^k. */
export function niceStep(raw: number): number {
  if (!(raw > 0) || !Number.isFinite(raw)) return 1;
  const k = Math.floor(Math.log10(raw));
  const base = 10 ** k;
  const f = raw / base;
  const m = f < 1.5 ? 1 : f < 3.5 ? 2 : f < 7.5 ? 5 : 10;
  return Number((m * base).toPrecision(12));
}

/** A parameter's value as a scalar number, or null (arrays, expressions). */
export function scalarValue(v: Variable): number | null {
  if (v.value == null) return null;
  const s = v.value.trim().replace(/_/g, "");
  if (!/^[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?$/.test(s)) return null;
  return Number(s);
}

/** A scalar parameter with limits whose value isn't a number in the file (an Excel constant,
 *  an expression): its slider takes the value a run computed. */
export function needsRunValue(v: Variable): boolean {
  return v.kind === "parameter" && !!v.limits && !v.dims.length && scalarValue(v) === null;
}

/** The run that holds the model's own values: the newest finished one that changed no parameter. */
export function baseRun(runs: RunRecord[]): string | null {
  for (let i = runs.length - 1; i >= 0; i--) {
    const r = runs[i];
    if (r.status === "done" && !Object.keys(r.params ?? {}).length) return r.id;
  }
  return null;
}

/** A parameter's value in a run's series (parameters repeat their value), or undefined. */
export function runValueOf(data: Series | null | undefined, id: string): number | undefined {
  const y = data?.series[id]?.[""]?.[0];
  return typeof y === "number" && Number.isFinite(y) ? y : undefined;
}

/** Slider for a parameter, or null when it has no limits or no scalar value.
 *  `runValue`: the value a run computed, used when the file's value isn't a number.
 *  An infinite bound (null) is replaced by the value ± max(|value|, 1)
 *  (and clamped by the other bound), so half-open limits still give a usable range. */
export function sliderFor(v: Variable, runValue?: number): SliderSpec | null {
  if (v.kind !== "parameter" || !v.limits || v.dims.length) return null;
  const value = scalarValue(v) ?? runValue ?? null;
  if (value === null) return null;
  const [lo, hi, st] = v.limits;
  const span = Math.max(Math.abs(value), 1);
  let min = lo ?? value - span;
  let max = hi ?? value + span;
  if (lo !== null && hi === null) max = Math.max(max, lo + span);
  if (hi !== null && lo === null) min = Math.min(min, hi - span);
  if (!(max > min)) return null;
  const step = st !== undefined && st > 0 ? st : niceStep((max - min) / 100);
  return { id: v.id, label: v.title || v.name, unit: v.unit, min, max, step, value };
}

function decimalsOf(x: number): number {
  const m = /\.(\d+)|e-(\d+)/.exec(String(x));
  return m ? (m[1]?.length ?? Number(m[2])) : 0;
}

/** Snap x to the slider grid (min + k·step) within [min, max], without float noise. */
export function snap(spec: Pick<SliderSpec, "min" | "max" | "step">, x: number): number {
  const k = Math.round((x - spec.min) / spec.step);
  const y = Math.min(spec.max, Math.max(spec.min, spec.min + k * spec.step));
  const decimals = Math.max(decimalsOf(spec.step), decimalsOf(spec.min));
  return Number(y.toFixed(Math.min(decimals, 12)));
}

/** Params to send: only the slider values that differ from the model's. */
export function changedParams(specs: SliderSpec[], values: Record<string, number>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const s of specs) {
    const x = values[s.id];
    if (x !== undefined && x !== s.value) out[s.id] = x;
  }
  return out;
}
