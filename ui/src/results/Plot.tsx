// uPlot line chart of PlotData: one y axis (units in its label), legend with hover
// values, drag to zoom on x (double-click resets), light/dark from CSS variables.
import { useEffect, useRef, useState } from "react";
import uPlot from "uplot";
import "uplot/dist/uPlot.min.css";
import { axisLabel, DASHES, fmt, snappedFmt, snapZero, valueRange, type PlotData } from "./plotData";

const SLOTS = 8;

function cssVar(el: Element, name: string, fallback: string): string {
  return getComputedStyle(el).getPropertyValue(name).trim() || fallback;
}

function useDarkMode(): boolean {
  const q = typeof matchMedia === "function" ? matchMedia("(prefers-color-scheme: dark)") : null;
  const [dark, setDark] = useState(q?.matches ?? false);
  useEffect(() => {
    if (!q) return;
    const on = () => setDark(q.matches);
    q.addEventListener("change", on);
    return () => q.removeEventListener("change", on);
  }, [q]);
  return dark;
}

export function Plot({ data, empty = "Nothing to plot yet." }: { data: PlotData; empty?: string }) {
  const box = useRef<HTMLDivElement>(null);
  const dark = useDarkMode();
  useEffect(() => {
    const el = box.current;
    if (!el || !data.series.length) return;
    const fg = cssVar(el, "--fg", "#1d1d1f"), muted = cssVar(el, "--muted", "#6e6e73"), line = cssVar(el, "--line", "#d9d9de");
    const colors = Array.from({ length: SLOTS }, (_, i) => cssVar(el, `--series-${i + 1}`, "#257de0"));
    const mixed = new Set(data.series.map((s) => s.unit)).size > 1;
    const axis = (label: string): uPlot.Axis => ({
      label, stroke: muted, labelFont: "12px system-ui", font: "11px system-ui",
      grid: { stroke: line, width: 1 }, ticks: { stroke: line, width: 1 },
    });
    // a tick at 0 can come out as 5.6e-17: snap it next to the other ticks
    const ticks = (vals: number[]) => { const [lo, hi] = valueRange(vals); return vals.map((v) => fmt(snapZero(v, lo, hi))); };
    const opts: uPlot.Options = {
      width: el.clientWidth || 600,
      height: 200,
      pxAlign: false,
      scales: { x: { time: false } },
      cursor: { drag: { x: true, y: false }, focus: { prox: 24 } },
      focus: { alpha: 0.5 },
      legend: { live: true },
      axes: [
        { ...axis(data.timeUnit ? `time (${data.timeUnit})` : "time"), values: (_u, vals) => vals.map((v) => fmt(v)) },
        { ...axis(axisLabel(data.series)), size: 64, values: (_u, vals) => ticks(vals) },
      ],
      series: [
        { label: "time", value: (_u, v) => fmt(v) },
        ...data.series.map((s): uPlot.Series => {
          const label = snappedFmt(s.values);
          return {
          label: mixed ? `${s.label} (${s.unit || "dimensionless"})` : s.label,
          stroke: colors[s.color % SLOTS],
          width: 2,
          dash: DASHES[s.dash],
          spanGaps: false,
          points: { show: false },
          value: (_u, v) => label(v),
          };
        }),
      ],
    };
    const u = new uPlot(opts, [data.time, ...data.series.map((s) => s.values)] as uPlot.AlignedData, el);
    u.root.style.color = fg;
    const fit = () => {
      const legend = u.root.querySelector<HTMLElement>(".u-legend");
      const h = Math.max(80, el.clientHeight - (legend?.offsetHeight ?? 0) - 4);
      u.setSize({ width: el.clientWidth, height: h });
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => { ro.disconnect(); u.destroy(); };
  }, [data, dark]);
  if (!data.series.length) return <div className="res-empty">{empty}</div>;
  return <div className="res-plot" ref={box} data-testid="results-plot" />;
}
