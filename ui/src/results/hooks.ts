import { useMemo } from "react";
import { useProject } from "../store/project";
import { sliderFor, type SliderSpec } from "./sliders";

/** Sliders for the open model's parameters with limits, by label. */
export function useSliderSpecs(): SliderSpec[] {
  const vars = useProject((s) => s.vars);
  return useMemo(() => [...vars.values()].map(sliderFor).filter((x): x is SliderSpec => !!x)
    .sort((a, b) => a.label.localeCompare(b.label)), [vars]);
}
