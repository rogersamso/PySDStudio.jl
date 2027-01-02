// The notation's edges: double-line pipes, curved info links, aggregated region links.
import { memo, useState } from "react";
import { RIBBON_DEFAULT, useRunView } from "./runView";
import { portPoint } from "./build";
import { useInternalNode, useReactFlow, type Edge, type EdgeProps, type InternalNode } from "@xyflow/react";
import type { Point, Via } from "../doc/types";
import { useProject } from "../store/project";
import { countRender } from "./perf";
import {
  bendFromPoint, linkGeometry, pipeRoute, polylinePath, type Rect,
} from "./geometry";
import { linkThrough, moveSegment, segmentHandles, toVia, viaIndex, type SegmentHandle } from "./reshape";

/** `editable`: the pipe's segments can be moved (on the map, not in lenses) */
export interface PipeData extends Record<string, unknown> { flow: string; points?: Point[]; editable?: boolean }
export interface LinkData extends Record<string, unknown> {
  key: string; bend: number; ghost?: boolean; editable?: boolean;
  via?: Via[];       // points it passes through (then bend is not used)
  cross?: boolean;   // between two regions: drawn faint unless highlighted
  hl?: boolean;      // an end is selected
}
/** Links between two regions drawn as one: `count` in all, `back` of them from the target to the
 *  source (an arrowhead at each end links go to); `bundle`: at intermediate zoom, between open
 *  regions (else between cards). */
export interface AggData extends Record<string, unknown> { count: number; back?: number; bundle?: boolean }
export type PipeEdge = Edge<PipeData, "pipe">;
export type LinkEdge = Edge<LinkData, "link">;
export type AggEdge = Edge<AggData, "agg">;
export interface PortData extends Record<string, unknown> { from: string; to: string; fromIndex: number; toIndex: number; hl?: boolean }
export type PortEdge = Edge<PortData, "port">;
export type MapEdge = PipeEdge | LinkEdge | AggEdge | PortEdge;

export function rectOf(n: InternalNode | undefined): Rect | null {
  if (!n) return null;
  const w = n.measured.width ?? n.width ?? 0, h = n.measured.height ?? n.height ?? 0;
  const p = n.internals.positionAbsolute;
  return { x: p.x + w / 2, y: p.y + h / 2, w, h };
}

let gradSeq = 0;

/** A flow's ribbon: source stock/cloud → valve → sink stock/cloud. Width = |flow| in the active run;
 *  white dashes run in the flow's direction (CSS animation, reversed when the flow is negative). */
export const PipeEdgeView = memo(function PipeEdgeView({ id, source, target, data, selected }: EdgeProps<PipeEdge>) {
  countRender("PipeEdgeView");
  const s = rectOf(useInternalNode(source));
  const t = rectOf(useInternalNode(target));
  const valve = rectOf(useInternalNode(data!.flow));
  const view = useRunView((st) => st.flows.get(data!.flow));
  const [gid] = useState(() => `sf-rib-${++gradSeq}`);
  const [drag, setDrag] = useState<Point[] | null>(null);
  const { screenToFlowPosition } = useReactFlow();
  if (!s || !t || !valve || !s.w || !t.w) return null;
  const pts = drag ?? pipeRoute(s, valve, t, data!.points);
  // move a segment across: the pipe's other segments stretch to follow it
  const onSegDown = (h: SegmentHandle) => (e: React.PointerEvent) => {
    e.stopPropagation();
    (e.target as Element).setPointerCapture?.(e.pointerId);
    const from = pts;
    let last: Point[] | null = null;
    const move = (ev: PointerEvent) => {
      const q = screenToFlowPosition({ x: ev.clientX, y: ev.clientY });
      const next = moveSegment(from, h, Math.round(q[h.axis]), s, t, valve);
      if (next) { last = next; setDrag(next); }
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      if (!last) { setDrag(null); return; }
      const points = last.map((q) => ({ x: Math.round(q.x), y: Math.round(q.y) }));
      useProject.getState().send([{ op: "layout", set: { flows: { [data!.flow]: { points } } } }]).finally(() => setDrag(null));
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };
  const d = polylinePath(pts);
  const w = view ? view.width : RIBBON_DEFAULT;
  const a = pts[0], z = pts[pts.length - 1];
  const reverse = !!view && view.value < 0;
  const still = !!view && view.value === 0;
  return (
    <g className={"sf-ribbon" + (selected ? " selected" : "")} data-flow={data!.flow}>
      <defs>
        <linearGradient id={gid} gradientUnits="userSpaceOnUse" x1={a.x} y1={a.y} x2={z.x === a.x && z.y === a.y ? a.x + 1 : z.x} y2={z.y}>
          <stop offset="0" className="sf-rib-a" />
          <stop offset="1" className="sf-rib-b" />
        </linearGradient>
      </defs>
      {selected && <path className="sf-ribbon-sel" d={d} style={{ strokeWidth: w + 8 }} />}
      <path id={id} className="sf-ribbon-body" d={d} stroke={`url(#${gid})`} style={{ strokeWidth: w }} />
      {!still && <path className={"sf-ribbon-dash" + (reverse ? " reverse" : "")} d={d} style={{ strokeWidth: Math.max(2, w / 6) }} />}
      <path className="react-flow__edge-interaction" d={d} strokeWidth={Math.max(16, w + 6)} fill="none" strokeOpacity={0} />
      {selected && data!.editable && segmentHandles(pts, valve).map((h) => (
        <rect key={h.index} className={"sf-seg-handle nodrag nopan " + (h.axis === "y" ? "move-y" : "move-x")} data-testid="pipe-segment-handle"
          x={h.at.x - (h.axis === "y" ? 9 : 4)} y={h.at.y - (h.axis === "y" ? 4 : 9)} width={h.axis === "y" ? 18 : 8} height={h.axis === "y" ? 8 : 18}
          rx={3} onPointerDown={onSegDown(h)}>
          <title>Drag to move this stretch of the pipe</title>
        </rect>
      ))}
    </g>
  );
});

function arrowHead(tip: Point, ang: number, len: number, half: number): string {
  const bx = tip.x - Math.cos(ang) * len, by = tip.y - Math.sin(ang) * len;
  const nx = -Math.sin(ang) * half, ny = Math.cos(ang) * half;
  return `M${tip.x},${tip.y} L${bx + nx},${by + ny} L${bx - nx},${by - ny} Z`;
}

/** A curved info arrow. Selected: a handle changes its bend; double-click the arrow to add a point it
 *  passes through (drag the points, double-click one to remove it). */
export const LinkEdgeView = memo(function LinkEdgeView({ source, target, data, selected }: EdgeProps<LinkEdge>) {
  countRender("LinkEdgeView");
  const s = rectOf(useInternalNode(source));
  const t = rectOf(useInternalNode(target));
  const [drag, setDrag] = useState<number | null>(null);
  const [dragVia, setDragVia] = useState<Via[] | null>(null);
  const { screenToFlowPosition } = useReactFlow();
  if (!s || !t || !s.w || !t.w) return null;
  const bend = drag ?? data!.bend;
  const via = dragVia ?? data!.via;
  const through = via?.length ? linkThrough(s, t, via) : null;
  const g = through ?? linkGeometry(s, t, bend);
  const head = arrowHead(g.end, g.angle, 7.5, 3.8);
  const editable = selected && data!.editable !== false;
  const flowAt = (ev: { clientX: number; clientY: number }) => screenToFlowPosition({ x: ev.clientX, y: ev.clientY });
  const saveVia = (next: Via[]) => useProject.getState()
    .send([{ op: "layout", set: { links: { [data!.key]: next.length ? { bend: data!.bend, via: next } : { bend: data!.bend } } } }])
    .finally(() => setDragVia(null));
  const onDown = (e: React.PointerEvent) => {
    e.stopPropagation();
    (e.target as Element).setPointerCapture?.(e.pointerId);
    let last = bend;
    const move = (ev: PointerEvent) => {
      last = bendFromPoint(s, t, flowAt(ev));
      if (Math.abs(last) < 0.03) last = 0;
      setDrag(last);
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      useProject.getState().send([{ op: "layout", set: { links: { [data!.key]: { bend: Math.round(last * 1000) / 1000 } } } }])
        .finally(() => setDrag(null));
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };
  const onViaDown = (i: number) => (e: React.PointerEvent) => {
    e.stopPropagation();
    if (e.detail > 1) return;                               // the second click of a double-click
    (e.target as Element).setPointerCapture?.(e.pointerId);
    const from = via ?? [];
    let last: Via[] | null = null;
    const move = (ev: PointerEvent) => {
      last = from.map((v, j) => (j === i ? toVia(s, t, flowAt(ev)) : v));
      setDragVia(last);
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      if (last) void saveVia(last);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };
  const removeVia = (i: number) => (e: React.MouseEvent) => {
    e.stopPropagation();
    void saveVia((via ?? []).filter((_, j) => j !== i));
  };
  const addVia = (e: React.MouseEvent) => {
    if (!editable) return;
    e.stopPropagation();
    const q = flowAt(e);
    const cur = via ?? [];
    const pts = through?.points ?? [];
    const i = cur.length ? viaIndex(g.start, pts, g.end, q) : 0;
    void saveVia([...cur.slice(0, i), toVia(s, t, q), ...cur.slice(i)]);
  };
  return (
    <g className={"sf-link" + (selected ? " selected" : "") + (data!.ghost ? " ghost" : "") + (data!.cross ? " cross" : "") + (data!.hl ? " hl" : "")}>
      <path className="sf-link-path" d={g.path} />
      <path className="sf-link-head" d={head} />
      <path className="react-flow__edge-interaction" d={g.path} strokeWidth={12} fill="none" strokeOpacity={0} onDoubleClick={addVia} />
      {editable && !via?.length && (
        <circle className="sf-bend-handle nodrag nopan" cx={g.handle.x} cy={g.handle.y} r={5} onPointerDown={onDown}>
          <title>Drag to bend the arrow; double-click the arrow to add a point it passes through</title>
        </circle>
      )}
      {editable && through?.points.map((q, i) => (
        <circle key={i} className="sf-via-handle nodrag nopan" data-testid="link-via-handle" cx={q.x} cy={q.y} r={5}
          onPointerDown={onViaDown(i)} onDoubleClick={removeVia(i)}>
          <title>Drag to move this point; double-click it to remove it</title>
        </circle>
      ))}
    </g>
  );
});

/** Thickness of a bundle of `count` links, in screen pixels. */
function aggWidth(count: number): number {
  return Math.round((2 + 2.2 * Math.log2(Math.max(1, count))) * 10) / 10;
}

/** Cards (zoomed out) or open regions (intermediate zoom): one edge per pair of regions, as thick as
 *  the number of links it stands for, with that number on it. */
export const AggEdgeView = memo(function AggEdgeView({ source, target, data }: EdgeProps<AggEdge>) {
  const s = rectOf(useInternalNode(source));
  const t = rectOf(useInternalNode(target));
  if (!s || !t) return null;
  const g = linkGeometry(s, t, 0.12);
  const back = data!.back ?? 0, fwd = data!.count - back;
  const w = aggWidth(data!.count);
  // heads (in screen pixels, like the line: scaled by the inverse zoom) at the end(s) links go to
  const len = 9 + w * 1.3, half = 4 + w * 0.8;
  const shape = `M0,0 L${-len},${half} L${-len},${-half} Z`;
  const head = (tip: Point, ang: number) => (
    <path className="sf-agg-head" d={shape} style={{ transform: `translate(${tip.x.toFixed(1)}px, ${tip.y.toFixed(1)}px) rotate(${ang.toFixed(3)}rad) scale(var(--inv-zoom))` }} />
  );
  const sx = g.start.x - g.control.x, sy = g.start.y - g.control.y;
  return (
    <g className={"sf-agg" + (data!.bundle ? " bundle" : "")} style={{ ["--agg-w" as string]: w }}>
      <path className="sf-agg-path" d={g.path} />
      {fwd > 0 && head(g.end, g.angle)}
      {back > 0 && head(g.start, Math.atan2(sy, sx))}
      <g transform={`translate(${g.mid.x},${g.mid.y})`}>
        <text className="sf-agg-label" textAnchor="middle" dominantBaseline="central">{data!.count}</text>
      </g>
    </g>
  );
});

/** A connection between real components: from an output port to an input port. */
export const PortEdgeView = memo(function PortEdgeView({ source, target, data, selected }: EdgeProps<PortEdge>) {
  const s = useInternalNode(source), t = useInternalNode(target);
  if (!s || !t) return null;
  const sb = { ...s.internals.positionAbsolute, w: s.measured.width ?? s.width ?? 0 };
  const tb = { ...t.internals.positionAbsolute, w: t.measured.width ?? t.width ?? 0 };
  const a = portPoint(sb, "out", data!.fromIndex), z = portPoint(tb, "in", data!.toIndex);
  const k = Math.max(60, Math.abs(z.x - a.x) * 0.45);
  const d = `M${a.x},${a.y} C${a.x + k},${a.y} ${z.x - k},${z.y} ${z.x - 9},${z.y}`;
  return (
    <g className={"sf-conn" + (selected || data!.hl ? " hl" : "")}>
      <path className="sf-conn-path" d={d} />
      <path className="sf-conn-head" d={arrowHead(z, 0, 9, 4.5)} />
      <path className="react-flow__edge-interaction" d={d} strokeWidth={14} fill="none" strokeOpacity={0} />
    </g>
  );
});

export const edgeTypes = { pipe: PipeEdgeView, link: LinkEdgeView, agg: AggEdgeView, port: PortEdgeView };
