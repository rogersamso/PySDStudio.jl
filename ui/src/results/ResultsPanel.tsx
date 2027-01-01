// Results panel (bottom of the app): runs list, plot/table of chosen variables,
// compare runs, sliders for parameters with limits. Collapsible and resizable.
import { useEffect, useMemo, useRef, useState } from "react";
import type { Series } from "../doc/types";
import { useProject } from "../store/project";
import { runLabel, settleReplacements } from "./actions";
import { buildPlotData, limitIds, omittedNote } from "./plotData";
import { Plot } from "./Plot";
import { RunButton } from "./RunButton";
import { RunsList } from "./RunsList";
import { getSeries } from "./series";
import { Sliders } from "./Sliders";
import { newestDone, useResults } from "./state";
import { TableView } from "./TableView";
import { VariablePicker } from "./VariablePicker";
import { useSelectionKey } from "./hooks";
import "./results.css";

/** Variables to plot: canvas selection (when following), else hand picks, else the stocks. */
function useShownIds(): string[] {
  const vars = useProject((s) => s.vars);
  const selection = useProject((s) => s.selection);
  const { followSelection, picked } = useResults();
  return useMemo(() => {
    const sel = selection.filter((id) => vars.has(id) && vars.get(id)!.kind !== "lookup");
    if (followSelection && sel.length) return sel;
    const pk = picked.filter((id) => vars.has(id));
    if (pk.length || !followSelection) return pk;
    const stocks = [...vars.values()].filter((v) => v.kind === "stock").map((v) => v.id);
    // default: a handful, never every stock of a large model
    return (stocks.length ? stocks : [...vars.keys()].filter((id) => vars.get(id)!.kind !== "lookup")).slice(0, 6);
  }, [vars, selection, followSelection, picked]);
}

/** A click on a stock, flow or other variable on the map takes the plot back from the hand picks. */
function useFollowCanvas() {
  const key = useSelectionKey();
  const dispatch = useResults((s) => s.dispatch);
  const last = useRef(key);
  useEffect(() => {
    if (key && key !== last.current) dispatch({ type: "canvasSelected" });
    last.current = key;
  }, [key, dispatch]);
}

/** Series of `ids` for several runs (cached through getSeries). */
function useMultiSeries(runIds: string[], ids: string[]) {
  const runs = useProject((s) => s.runs);
  const doneKey = runIds.filter((id) => runs.find((r) => r.id === id)?.status === "done").join(",");
  const idKey = ids.join(",");
  const [state, setState] = useState<{ key: string; data: Record<string, Series> }>({ key: "", data: {} });
  useEffect(() => {
    const rids = doneKey ? doneKey.split(",") : [];
    const vids = idKey ? idKey.split(",") : [];
    if (!rids.length || !vids.length) return;
    let alive = true;
    Promise.all(rids.map((r) => getSeries(r, vids).then((s) => [r, s] as const))).then(
      (pairs) => alive && setState({ key: `${doneKey}|${idKey}`, data: Object.fromEntries(pairs) }),
      (e: Error) => alive && useProject.getState().setError(`Could not read results: ${e.message}`));
    return () => { alive = false; };
  }, [doneKey, idKey]);
  return state.key === `${doneKey}|${idKey}` ? state.data : EMPTY;
}
const EMPTY: Record<string, Series> = {};

/** What the plot or table says when it has nothing to draw. */
export function emptyMessage(hasRun: boolean, hasVars: boolean, reading: boolean): string {
  if (!hasRun) return "No results yet: click Run (Ctrl+Enter) to simulate the model.";
  if (!hasVars) return "Nothing chosen: select variables on the map, or tick them on the right.";
  if (reading) return "Reading the results…";
  return "Nothing to plot for this run.";
}

/** The plot's least width while a side column is dragged wider, px. */
const MIN_PLOT = 240;

export function ResultsPanel() {
  const project = useProject((s) => s.project);
  const vars = useProject((s) => s.vars);
  const runs = useProject((s) => s.runs);
  const activeRun = useProject((s) => s.activeRun);
  const setActiveRun = useProject((s) => s.setActiveRun);
  const st = useResults();
  const { open, height, leftWidth, rightWidth, view, side, compare, elements, localNames, dispatch } = st;

  // follow the newest finished run (ours, the MCP's or another tab's)
  const newest = newestDone(runs);
  const lastNewest = useRef<string | null>(null);
  useEffect(() => {
    settleReplacements();
    if (newest && newest !== lastNewest.current) setActiveRun(newest);
    else if (activeRun && !runs.some((r) => r.id === activeRun)) setActiveRun(newest);
    lastNewest.current = newest;
  }, [runs, newest, activeRun, setActiveRun]);
  const active = activeRun ?? newest;

  useFollowCanvas();
  const shown = useShownIds();
  const runIds = useMemo(() => [active, ...compare.filter((c) => c !== active)].filter((x): x is string => !!x), [active, compare]);
  // fetch and plot only the first MAX_PLOT_VARS (a canvas selection can hold hundreds)
  const plotted = useMemo(() => limitIds(shown), [shown]);
  const seriesByRun = useMultiSeries(runIds, plotted.ids);

  // element labels for the picker's chips: the keys of the series fetched for the active run
  // (no request of its own: GET /api/runs/:id lists every element of the model, ~1 MB on a large one)
  const activeSeries = active ? seriesByRun[active] : undefined;
  const labelsOf = useMemo(() => (id: string) => Object.keys(activeSeries?.series[id] ?? {}), [activeSeries]);

  const plotData = useMemo(() => buildPlotData({
    runs: runIds.filter((id) => seriesByRun[id]).map((id) => {
      const r = runs.find((x) => x.id === id);
      return { id, name: r ? runLabel(r, localNames) : id, data: seriesByRun[id] };
    }),
    ids: plotted.ids,
    vars,
    elements: (id) => (vars.get(id)?.dims ?? []).map((_, d) => elements[`${id}|${d}`]),
    timeUnit: project?.doc.time.unit ?? "",
  }), [runIds, seriesByRun, runs, localNames, plotted, vars, elements, project?.doc.time.unit]);
  const note = omittedNote(plotted.omitted, plotData.omitted ?? 0);
  const empty = emptyMessage(!!newest, plotted.ids.length > 0, !!active && !seriesByRun[active] && runs.find((r) => r.id === active)?.status === "done");

  // resize by dragging the top edge
  const drag = useRef<{ y: number; h: number } | null>(null);
  const onPointerDown = (e: React.PointerEvent) => {
    drag.current = { y: e.clientY, h: height };
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e: React.PointerEvent) => {
    if (drag.current) dispatch({ type: "setHeight", height: drag.current.h + drag.current.y - e.clientY });
  };

  // the side columns: drag their inner edge (double-click: the default width)
  // (the plot keeps at least MIN_PLOT px of the panel's width)
  const side_ = useRef<{ side: "left" | "right"; x: number; w: number; max: number } | null>(null);
  const onSideDown = (which: "left" | "right") => (e: React.PointerEvent) => {
    const body = (e.currentTarget as HTMLElement).parentElement?.clientWidth ?? 0;
    const other = which === "left" ? rightWidth : leftWidth;
    side_.current = { side: which, x: e.clientX, w: which === "left" ? leftWidth : rightWidth,
                      max: body > 0 ? body - other - MIN_PLOT : Infinity };
    (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
  };
  const onSideMove = (e: React.PointerEvent) => {
    const d = side_.current;
    if (d) dispatch({ type: "setWidth", side: d.side,
                      width: Math.min(d.max, d.w + (d.side === "left" ? 1 : -1) * (e.clientX - d.x)) });
  };
  const sideHandle = (which: "left" | "right") => (
    <div className={`res-col-resize ${which}`} style={which === "left" ? { left: leftWidth - 4 } : { right: rightWidth - 4 }}
      onPointerDown={onSideDown(which)} onPointerMove={onSideMove} onPointerUp={() => (side_.current = null)}
      onDoubleClick={() => dispatch({ type: "setWidth", side: which, width: null })}
      role="separator" aria-orientation="vertical" aria-label={which === "left" ? "resize runs" : "resize variables"}
      title="Drag to resize (double-click: default width)" data-testid={`res-resize-${which}`} />
  );

  const activeRec = runs.find((r) => r.id === active);
  return (
    <div className={`results ${open ? "open" : "closed"}`} style={open ? { height } : undefined} data-testid="results-panel">
      {open && <div className="res-resize" onPointerDown={onPointerDown} onPointerMove={onPointerMove}
        onPointerUp={() => (drag.current = null)} title="Drag to resize" />}
      <div className="res-head">
        <button className="res-toggle" onClick={() => dispatch({ type: "toggleOpen" })} aria-expanded={open}
          title={open ? "Collapse results" : "Show results"}>{open ? "▾" : "▸"} Results</button>
        <RunButton />
        {activeRec && <span className="res-active">{runLabel(activeRec, localNames)}{compare.length ? ` + ${compare.filter((c) => c !== active).length} compared` : ""}</span>}
        <span className="res-spacer" />
        {open && (
          <div className="res-tabs" role="tablist">
            <button role="tab" aria-selected={view === "plot"} onClick={() => dispatch({ type: "setView", view: "plot" })}>Plot</button>
            <button role="tab" aria-selected={view === "table"} onClick={() => dispatch({ type: "setView", view: "table" })}>Table</button>
          </div>
        )}
      </div>
      {open && (
        <div className="res-body" style={{ gridTemplateColumns: `${leftWidth}px minmax(0, 1fr) ${rightWidth}px` }}>
          {sideHandle("left")}
          {sideHandle("right")}
          <section className="res-col res-left"><RunsList active={active} /></section>
          <section className="res-col res-main">
            {note && <div className="res-note res-plot-note" role="status">{note}</div>}
            {view === "plot" ? <Plot data={plotData} empty={empty} /> : <TableView data={plotData} empty={empty} />}
          </section>
          <section className="res-col res-right">
            <div className="res-tabs small" role="tablist">
              <button role="tab" aria-selected={side === "variables"} onClick={() => dispatch({ type: "setSide", side: "variables" })}>Variables</button>
              <button role="tab" aria-selected={side === "sliders"} onClick={() => dispatch({ type: "setSide", side: "sliders" })}>Sliders</button>
            </div>
            {side === "variables" ? <VariablePicker shown={shown} labelsOf={labelsOf} /> : <Sliders />}
          </section>
        </div>
      )}
    </div>
  );
}
