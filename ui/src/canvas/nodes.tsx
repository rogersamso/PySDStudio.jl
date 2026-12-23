// The notation's nodes: stock, flow valve, auxiliary-like variables, clouds, regions.
import { memo, useEffect, useRef, useState, type CSSProperties } from "react";
import { Handle, Position, type Node, type NodeProps } from "@xyflow/react";
import type { Variable } from "../doc/types";
import { useProject } from "../store/project";
import { countRender } from "./perf";
import { editKey, useCanvas } from "./state";
import { isIdentifier } from "./model";

export interface VarData extends Record<string, unknown> {
  v: Variable;
  ghost?: boolean;
  vertical?: boolean;     // flow: the pipe is vertical at the valve
  scope?: string;         // which view draws it ("lens" or the map by default), for inline rename
}
export interface CloudData extends Record<string, unknown> { flow: string }
export interface RegionData extends Record<string, unknown> {
  key: string;
  title: string;
  collapsed: boolean;
  stocks: number; flows: number; vars: number;
  color?: string;
  isComponent: boolean;
}
export type VarNode = Node<VarData, "stock" | "flow" | "var">;
export type CloudNode = Node<CloudData, "cloud">;
export type RegionNode = Node<RegionData, "region">;
export type MapNode = VarNode | CloudNode | RegionNode;

/** One centred handle pair: edges compute their own geometry, React Flow only needs anchors. */
function Anchors() {
  return (
    <>
      <Handle type="target" position={Position.Top} className="sf-anchor" isConnectable={false} />
      <Handle type="source" position={Position.Bottom} className="sf-anchor" isConnectable={false} />
    </>
  );
}

function diagnosticsOf(v: Variable) {
  const errors = (v.diagnostics ?? []).filter((d) => d.severity === "error");
  const warnings = (v.diagnostics ?? []).filter((d) => d.severity === "warning");
  return { errors, warnings, title: (v.diagnostics ?? []).map((d) => `${d.severity}: ${d.message}`).join("\n") };
}

function operators(v: Variable): string[] {
  const ops = v.extra?.operators;
  return Array.isArray(ops) ? ops.filter((o): o is string => typeof o === "string") : [];
}

/** The name, or an input while renaming. */
function Label({ v, scope, className }: { v: Variable; scope?: string; className?: string }) {
  const editing = useCanvas((s) => s.editing === editKey(v.id, scope));
  if (!editing) return <span className={"sf-label " + (className ?? "")}>{v.name}</span>;
  return <RenameInput v={v} />;
}

function RenameInput({ v }: { v: Variable }) {
  const [text, setText] = useState(v.name);
  const ref = useRef<HTMLInputElement>(null);
  const done = useRef(false);
  useEffect(() => {
    // the node may still be hidden (React Flow shows nodes once measured): retry for a few frames
    let n = 0, raf = 0;
    const tryFocus = () => {
      const el = ref.current;
      if (!el) return;
      el.focus();
      if (document.activeElement === el) el.select();
      else if (n++ < 20) raf = requestAnimationFrame(tryFocus);
    };
    tryFocus();
    return () => cancelAnimationFrame(raf);
  }, []);
  const finish = (commit: boolean) => {
    if (done.current) return;
    done.current = true;
    useCanvas.getState().setEditing(null);
    const name = text.trim();
    if (!commit || name === v.name || !name) return;
    if (!isIdentifier(name)) { useProject.getState().setError(`"${name}" is not a valid Julia name`); return; }
    useProject.getState().send([{ op: "renameVariable", id: v.id, newName: name }]);
  };
  return (
    <input
      ref={ref}
      className="sf-rename nodrag nopan"
      value={text}
      size={Math.max(4, text.length)}
      onChange={(e) => setText(e.target.value)}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Enter") finish(true);
        if (e.key === "Escape") finish(false);
      }}
      onBlur={() => finish(true)}
      onPointerDown={(e) => e.stopPropagation()}
    />
  );
}

function Badges({ v }: { v: Variable }) {
  const ops = operators(v);
  return (
    <>
      {v.dims.length > 0 && <span className="sf-dims" title={`dimensions: ${v.dims.join(", ")}`}>{v.dims.join("×")}</span>}
      {ops.map((o) => <span key={o} className="sf-op" title={`memory operator: ${o}`}>{o}</span>)}
    </>
  );
}

function classes(v: Variable, selected: boolean, ghost?: boolean) {
  const d = diagnosticsOf(v);
  return {
    cls: [
      selected && "selected", ghost && "ghost", d.errors.length && "has-error",
      !d.errors.length && d.warnings.length && "has-warning", v.dims.length && "is-array",
    ].filter(Boolean).join(" "),
    title: d.title || undefined,
  };
}

export const StockNode = memo(function StockNode({ data, selected }: NodeProps<VarNode>) {
  countRender("StockNode");
  const { v, ghost } = data;
  const { cls, title } = classes(v, selected, ghost);
  return (
    <div className={"sf-stock " + cls} title={title}>
      <Anchors />
      <Label v={v} scope={data.scope} />
      <div className="sf-badges"><Badges v={v} /></div>
    </div>
  );
});

export const FlowNode = memo(function FlowNode({ data, selected }: NodeProps<VarNode>) {
  countRender("FlowNode");
  const { v, ghost, vertical } = data;
  const { cls, title } = classes(v, selected, ghost);
  return (
    <div className={"sf-flow " + cls} title={title}>
      <Anchors />
      <svg className="sf-valve" viewBox="-13 -13 26 26" style={vertical ? { transform: "rotate(90deg)" } : undefined}>
        <path d="M-10,-8 L10,8 L10,-8 L-10,8 Z" />
        <line x1="0" y1="0" x2="0" y2="-12" />
        <circle cx="0" cy="-12" r="1.8" />
      </svg>
      <div className="sf-flow-label">
        <Label v={v} scope={data.scope} />
        <Badges v={v} />
      </div>
    </div>
  );
});

function KindIcon({ v }: { v: Variable }) {
  switch (v.kind) {
    case "auxiliary":
      return <svg className="sf-icon" viewBox="0 0 10 10"><circle cx="5" cy="5" r="3.6" /></svg>;
    case "parameter":
      return <svg className="sf-icon" viewBox="0 0 10 10"><path d="M5,1 L9,5 L5,9 L1,5 Z" /></svg>;
    case "lookup":
      return (
        <svg className="sf-icon sf-icon-wide" viewBox="0 0 14 10">
          <path className="axis" d="M1,1 V9 H13" />
          <path d="M1.5,8 L5,6.5 L8,3 L12.5,2" />
        </svg>
      );
    case "data":
      return (
        <svg className="sf-icon" viewBox="0 0 10 10">
          <circle cx="5" cy="5" r="4" /><path d="M5,2.6 V5 L6.8,6" />
        </svg>
      );
    case "initial":
      return <span className="sf-t0">t₀</span>;
    default:
      return null;
  }
}

export const AuxNode = memo(function AuxNode({ data, selected }: NodeProps<VarNode>) {
  countRender("AuxNode");
  const { v, ghost } = data;
  const { cls, title } = classes(v, selected, ghost);
  return (
    <div className={`sf-var sf-${v.kind} ` + cls} title={title}>
      <Anchors />
      <KindIcon v={v} />
      <Label v={v} scope={data.scope} />
      <Badges v={v} />
    </div>
  );
});

export const CloudNodeView = memo(function CloudNodeView({ selected }: NodeProps<CloudNode>) {
  return (
    <div className={"sf-cloud" + (selected ? " selected" : "")}>
      <Anchors />
      <svg viewBox="0 0 34 22">
        <path d="M8,19 C2,19 1,12 6,11 C5,5 13,3 15,7 C17,2 26,3 25,9 C31,8 33,17 27,19 Z" />
      </svg>
    </div>
  );
});

export const RegionNodeView = memo(function RegionNodeView({ data, selected }: NodeProps<RegionNode>) {
  countRender("RegionNodeView");
  const style = data.color ? ({ "--region-color": data.color } as CSSProperties) : undefined;
  if (data.collapsed) {
    return (
      <div className={"sf-region-card" + (selected ? " selected" : "")} style={style}>
        <Anchors />
        <div className="sf-card-inner">
          <div className="sf-card-title">{data.title}</div>
          <div className="sf-card-counts">
            <span><b>{data.stocks}</b> stocks</span>
            <span><b>{data.flows}</b> flows</span>
            <span><b>{data.vars}</b> variables</span>
          </div>
        </div>
      </div>
    );
  }
  return (
    <div className={"sf-region" + (selected ? " selected" : "")} style={style}>
      <Anchors />
      <div className="sf-region-title sf-region-handle">{data.title}</div>
    </div>
  );
});

export const nodeTypes = {
  stock: StockNode,
  flow: FlowNode,
  var: AuxNode,
  cloud: CloudNodeView,
  region: RegionNodeView,
};
