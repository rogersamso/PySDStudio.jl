import { useMemo } from "react";
import { useProject } from "../store/project";
import { useSeries } from "./series";
import { baseRun, needsRunValue, runValueOf, sliderFor, type SliderSpec } from "./sliderValues";

/** Sliders for the open model's parameters with limits, by label. Parameters whose value comes
 *  from Excel or an expression get theirs from the newest run that changed no parameter. */
export function useSliderSpecs(): SliderSpec[] {
  const vars = useProject((s) => s.vars);
  const base = useProject((s) => baseRun(s.runs));
  const need = useMemo(() => [...vars.values()].filter(needsRunValue).map((v) => v.id).sort(), [vars]);
  const { data } = useSeries(need.length ? base : null, need);
  return useMemo(() => [...vars.values()].map((v) => sliderFor(v, runValueOf(data, v.id)))
    .filter((x): x is SliderSpec => !!x)
    .sort((a, b) => a.label.localeCompare(b.label)), [vars, data]);
}
/** The plottable variables of the map selection, as a key ("" when there are none). */
export function useSelectionKey(): string {
  const vars = useProject((s) => s.vars);
  const selection = useProject((s) => s.selection);
  return useMemo(() => selection.filter((id) => vars.has(id) && vars.get(id)!.kind !== "lookup").join(","), [vars, selection]);
}

