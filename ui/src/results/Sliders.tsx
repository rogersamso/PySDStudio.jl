import { useEffect, useMemo, useRef } from "react";
import { useProject } from "../store/project";
import { sliderRun } from "./actions";
import { fmt } from "./plotData";
import { sliderFor, snap, type SliderSpec } from "./sliders";
import { useResults } from "./state";

const DEBOUNCE_MS = 350;

export function useSliderSpecs(): SliderSpec[] {
  const vars = useProject((s) => s.vars);
  return useMemo(() => [...vars.values()].map(sliderFor).filter((x): x is SliderSpec => !!x)
    .sort((a, b) => a.label.localeCompare(b.label)), [vars]);
}

export function Sliders() {
  const specs = useSliderSpecs();
  const { sliderValues, live, dispatch } = useResults();
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  const schedule = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => { if (useResults.getState().live) void sliderRun(specs); }, DEBOUNCE_MS);
  };
  if (!specs.length) {
    return <div className="res-empty">No sliders: give a parameter <code>limits</code> (min, max, step) to get one.</div>;
  }
  const changed = specs.some((s) => sliderValues[s.id] !== undefined && sliderValues[s.id] !== s.value);
  return (
    <div className="res-sliders" data-testid="sliders">
      <div className="res-slider-top">
        <label title="Start a run when a slider moves">
          <input type="checkbox" checked={live} onChange={(e) => dispatch({ type: "setLive", live: e.target.checked })} /> live
        </label>
        {!live && <button onClick={() => void sliderRun(specs)}>Run with these values</button>}
        <button disabled={!changed} onClick={() => { dispatch({ type: "resetSliders" }); if (live) schedule(); }}
          title="Back to the model's values">Reset</button>
      </div>
      {specs.map((s) => {
        const x = sliderValues[s.id] ?? s.value;
        return (
          <div key={s.id} className={`res-slider ${x !== s.value ? "changed" : ""}`}>
            <div className="res-slider-label">
              <span title={s.id}>{s.label}</span>
              <span className="res-slider-value">{fmt(x)}{s.unit ? ` ${s.unit}` : ""}</span>
            </div>
            <input type="range" min={s.min} max={s.max} step={s.step} value={x} aria-label={s.id}
              onChange={(e) => { dispatch({ type: "slider", id: s.id, value: snap(s, Number(e.target.value)) }); schedule(); }} />
            <div className="res-slider-range"><span>{fmt(s.min)}</span><span>{fmt(s.max)}</span></div>
          </div>
        );
      })}
    </div>
  );
}
