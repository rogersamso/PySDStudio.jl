// Graphical lookup editor: drag points, double-click to add, select + Delete (or right-click) to remove,
// and a table. Reads/writes piecewise_linear(x1 => y1, …) through the parent (onCommit).
import { useEffect, useMemo, useRef, useState } from "react";
import { type LookupPoint, niceStep, snap, fmtNum } from "./lib/lookup";
import { parseNum } from "./lib/util";

const W = 320, H = 190, PAD = { l: 40, r: 10, t: 10, b: 24 };

function bounds(pts: LookupPoint[]) {
  const xs = pts.map((p) => p[0]).filter(Number.isFinite), ys = pts.map((p) => p[1]).filter(Number.isFinite);
  let [x0, x1] = xs.length ? [Math.min(...xs), Math.max(...xs)] : [0, 1];
  let [y0, y1] = ys.length ? [Math.min(...ys, 0), Math.max(...ys)] : [0, 1];
  if (x1 === x0) { x0 -= 1; x1 += 1; }
  if (y1 === y0) { y0 -= 1; y1 += 1; }
  const py = (y1 - y0) * 0.12;
  return { x0, x1, y0: y0 - (y0 === 0 ? 0 : py), y1: y1 + py };
}

function ticks(a: number, b: number, n = 4): number[] {
  const step = niceStep((b - a) * 100 / n) ;
  const out: number[] = [];
  for (let v = Math.ceil(a / step) * step; v <= b + 1e-9; v += step) out.push(Number(v.toPrecision(10)));
  return out;
}

export function LookupEditor({ points, onCommit, xLabel = "x", yLabel = "y" }:
  { points: LookupPoint[]; onCommit: (pts: LookupPoint[]) => void; xLabel?: string; yLabel?: string }) {
  const [pts, setPts] = useState<LookupPoint[]>(points);
  const [sel, setSel] = useState<number | null>(null);
  const [drag, setDrag] = useState<number | null>(null);
  const [view, setView] = useState<"graph" | "table">("graph");
  const frozen = useRef<ReturnType<typeof bounds> | null>(null);
  const svg = useRef<SVGSVGElement>(null);
  useEffect(() => { if (drag === null) setPts(points); }, [points, drag]);

  const b = frozen.current ?? bounds(pts);
  const sx = (x: number) => PAD.l + ((x - b.x0) / (b.x1 - b.x0)) * (W - PAD.l - PAD.r);
  const sy = (y: number) => H - PAD.b - ((y - b.y0) / (b.y1 - b.y0)) * (H - PAD.t - PAD.b);
  const inv = (cx: number, cy: number): LookupPoint => {
    const r = svg.current!.getBoundingClientRect();
    const px = ((cx - r.left) / r.width) * W, py = ((cy - r.top) / r.height) * H;
    return [b.x0 + ((px - PAD.l) / (W - PAD.l - PAD.r)) * (b.x1 - b.x0), b.y0 + ((H - PAD.b - py) / (H - PAD.t - PAD.b)) * (b.y1 - b.y0)];
  };
  const stepX = niceStep(b.x1 - b.x0), stepY = niceStep(b.y1 - b.y0);
  const sorted = useMemo(() => pts.map((p, i) => [p, i] as const).sort((a, c) => a[0][0] - c[0][0]), [pts]);
  const commit = (next: LookupPoint[]) => { const s = [...next].sort((a, c) => a[0] - c[0]); setPts(s); onCommit(s); };
  const remove = (i: number) => { if (pts.length <= 1) return; commit(pts.filter((_, j) => j !== i)); setSel(null); };

  return (
    <div className="lookup-editor">
      <div className="lookup-head">
        <div className="seg small">
          <button className={view === "graph" ? "on" : ""} onClick={() => setView("graph")}>Graph</button>
          <button className={view === "table" ? "on" : ""} onClick={() => setView("table")}>Table</button>
        </div>
        <span className="muted small">{pts.length} points{view === "graph" ? " · double-click adds · Del removes" : ""}</span>
      </div>
      {view === "graph" ? (
        <svg ref={svg} viewBox={`0 0 ${W} ${H}`} className="lookup-svg" tabIndex={0} role="img"
          aria-label={`Lookup graph with ${pts.length} points`}
          onKeyDown={(e) => {
            if ((e.key === "Delete" || e.key === "Backspace") && sel !== null) { remove(sel); e.preventDefault(); e.stopPropagation(); }
            if (sel !== null && ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(e.key)) {
              const [x, y] = pts[sel];
              const k = e.shiftKey ? 10 : 1;
              const np: LookupPoint = e.key === "ArrowUp" ? [x, snap(y + stepY * k, stepY)] : e.key === "ArrowDown" ? [x, snap(y - stepY * k, stepY)]
                : e.key === "ArrowLeft" ? [snap(x - stepX * k, stepX), y] : [snap(x + stepX * k, stepX), y];
              const next = pts.map((p, j) => (j === sel ? np : p));
              commit(next);
              setSel(next.slice().sort((a, c) => a[0] - c[0]).indexOf(np));
              e.preventDefault(); e.stopPropagation();
            }
          }}
          onDoubleClick={(e) => {
            if ((e.target as Element).tagName === "circle") return;
            const [x, y] = inv(e.clientX, e.clientY);
            const np: LookupPoint = [snap(x, stepX), snap(y, stepY)];
            const next = [...pts, np];
            commit(next);
          }}
          onPointerMove={(e) => {
            if (drag === null) return;
            const [x, y] = inv(e.clientX, e.clientY);
            // keep the point between its neighbours in x
            const order = sorted.findIndex(([, i]) => i === drag);
            const lo = order > 0 ? sorted[order - 1][0][0] : -Infinity, hi = order < sorted.length - 1 ? sorted[order + 1][0][0] : Infinity;
            const nx = Math.min(hi, Math.max(lo, snap(x, stepX)));
            setPts(pts.map((p, j) => (j === drag ? [nx, snap(y, stepY)] : p)));
          }}
          onPointerUp={() => {
            if (drag === null) return;
            setDrag(null);
            frozen.current = null;
            onCommit([...pts].sort((a, c) => a[0] - c[0]));
          }}>
          <rect x={PAD.l} y={PAD.t} width={W - PAD.l - PAD.r} height={H - PAD.t - PAD.b} className="lk-plot" />
          {ticks(b.y0, b.y1).map((v) => (
            <g key={"y" + v}><line x1={PAD.l} x2={W - PAD.r} y1={sy(v)} y2={sy(v)} className="lk-grid" />
              <text x={PAD.l - 4} y={sy(v) + 3} textAnchor="end" className="lk-tick">{fmtNum(v)}</text></g>
          ))}
          {ticks(b.x0, b.x1).map((v) => (
            <g key={"x" + v}><line y1={PAD.t} y2={H - PAD.b} x1={sx(v)} x2={sx(v)} className="lk-grid" />
              <text x={sx(v)} y={H - PAD.b + 13} textAnchor="middle" className="lk-tick">{fmtNum(v)}</text></g>
          ))}
          <text x={W - PAD.r} y={H - 2} textAnchor="end" className="lk-axis">{xLabel}</text>
          <text x={4} y={PAD.t + 8} className="lk-axis">{yLabel}</text>
          <polyline className="lk-line" points={sorted.map(([p]) => `${sx(p[0])},${sy(p[1])}`).join(" ")} />
          {pts.map((p, i) => (
            <circle key={i} cx={sx(p[0])} cy={sy(p[1])} r={sel === i ? 5.5 : 4.5} className={"lk-pt" + (sel === i ? " sel" : "")}
              onPointerDown={(e) => {
                (e.target as Element).setPointerCapture?.(e.pointerId);
                frozen.current = bounds(pts);
                setSel(i); setDrag(i); e.stopPropagation();
                svg.current?.focus();
              }}
              onContextMenu={(e) => { e.preventDefault(); remove(i); }}>
              <title>{`(${fmtNum(p[0])}, ${fmtNum(p[1])})`}</title>
            </circle>
          ))}
          {sel !== null && pts[sel] && drag !== null && (
            <text x={Math.min(W - 60, sx(pts[sel][0]) + 8)} y={Math.max(18, sy(pts[sel][1]) - 8)} className="lk-readout">
              ({fmtNum(pts[sel][0])}, {fmtNum(pts[sel][1])})
            </text>
          )}
        </svg>
      ) : (
        <table className="lookup-table">
          <thead><tr><th>{xLabel}</th><th>{yLabel}</th><th /></tr></thead>
          <tbody>
            {sorted.map(([p, i]) => (
              <tr key={i}>
                {[0, 1].map((k) => (
                  <td key={k}>
                    <input className="mono num" defaultValue={fmtNum(p[k])} key={fmtNum(p[k])} aria-label={k ? "y" : "x"}
                      onBlur={(e) => {
                        const n = parseNum(e.target.value);
                        if (n == null || n === p[k]) { e.target.value = fmtNum(p[k]); return; }
                        commit(pts.map((q, j) => (j === i ? (k ? [q[0], n] : [n, q[1]]) : q)));
                      }}
                      onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLElement).blur(); }} />
                  </td>
                ))}
                <td><button className="icon-btn" title="Remove point" disabled={pts.length <= 1} onClick={() => remove(i)}>×</button></td>
              </tr>
            ))}
          </tbody>
          <tfoot><tr><td colSpan={3}>
            <button className="btn small" onClick={() => {
              const last = sorted[sorted.length - 1]?.[0] ?? [0, 0];
              commit([...pts, [last[0] + (stepX * 10 || 1), last[1]]]);
            }}>+ point</button>
          </td></tr></tfoot>
        </table>
      )}
    </div>
  );
}
