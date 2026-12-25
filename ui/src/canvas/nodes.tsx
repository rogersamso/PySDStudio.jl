// The notation's nodes: stock, flow valve, auxiliary-like variables, clouds, regions.
import { memo, useEffect, useRef, useState, type CSSProperties } from "react";
import { Handle, Position, type Node, type NodeProps } from "@xyflow/react";
import type { Variable } from "../doc/types";
import { useProject } from "../store/project";
import { countRender } from "./perf";
import { fmt, useRunView } from "./runView";
import { PORT_STEP, PORT_TOP } from "./build";
import { editKey, useCanvas } from "./state";
import { isIdentifier } from "./model";
import { tankValuePlace } from "./tank";

export interface VarData extends Record<string, unknown> {
  v: Variable;
  ghost?: boolean;
  angle?: number;         // flow: direction of the pipe at the valve (radians, y down)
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
  isModule?: boolean;
  depth?: number;
  components?: number;
  submodules?: number;
  inputs?: string;    // real components: input variable ids, "|"-separated (ports on the left edge)
  outputs?: string;   // output variable ids (ports on the right edge)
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
  if (!editing) return <span className={"sf-label " + (className ?? "")}>{displayName(v)}</span>;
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

/** Names read better with spaces; the identifier itself shows while renaming. */
export const displayName = (v: Variable) => v.name.replace(/_/g, " ");

function ErrorBadge({ v }: { v: Variable }) {
  return (v.diagnostics ?? []).some((d) => d.severity === "error") ? <span className="sf-err-badge" aria-label="has errors">!</span> : null;
}

/** A stock: a tank whose level is the stock's value in the active run at the time cursor. */
export const StockNode = memo(function StockNode({ data, selected, height }: NodeProps<VarNode>) {
  countRender("StockNode");
  const { v, ghost } = data;
  const { cls, title } = classes(v, selected, ghost);
  const view = useRunView((s) => s.stocks.get(v.id));
  const level = view?.level ?? 0;
  const place = tankValuePlace(height ?? 84, level);
  return (
    <div className={"sf-tank " + cls} title={title}>
      <Anchors />
      <div className="sf-tank-clip">
        {view ? <div className="sf-tank-fill" style={{ height: place.fill }} /> : <div className="sf-tank-empty" />}
      </div>
      <div className="sf-tank-name"><Label v={v} scope={data.scope} /></div>
      {view && (
        <div className={"sf-tank-value " + place.mode} style={{ bottom: place.bottom }}>
          {fmt(view.value)}{v.unit && <span className="sf-unit"> {v.unit}</span>}
        </div>
      )}
      <div className="sf-badges"><Badges v={v} /></div>
      <ErrorBadge v={v} />
    </div>
  );
});

const ARROWS = ["→", "↘", "↓", "↙", "←", "↖", "↑", "↗"];
/** Arrow for a direction (radians, screen coordinates: y down). */
/** "1 stock", "3 stocks": a count on a region card. */
function Count({ n, what }: { n: number; what: string }) {
  return <span><b>{n}</b> {n === 1 ? what : `${what}s`}</span>;
}

export function arrowFor(angle: number): string {
  const k = Math.round(((angle % (2 * Math.PI)) + 2 * Math.PI) / (Math.PI / 4)) % 8;
  return ARROWS[k];
}

/** A flow: a white pill sitting on its ribbon, with the name, the direction and the value. */
export const FlowNode = memo(function FlowNode({ data, selected }: NodeProps<VarNode>) {
  countRender("FlowNode");
  const { v, ghost } = data;
  const { cls, title } = classes(v, selected, ghost);
  const view = useRunView((s) => s.flows.get(v.id));
  const angle = (data.angle ?? 0) + (view && view.value < 0 ? Math.PI : 0);
  return (
    <div className={"sf-valve-pill " + cls} title={[v.dims.length ? `dimensions: ${v.dims.join(" × ")}` : "", title ?? ""].filter(Boolean).join("\n") || undefined}>
      <Anchors />
      <Label v={v} scope={data.scope} />
      <span className="sf-arrow">{arrowFor(angle)}</span>
      {view && <span className="sf-flow-value">{fmt(Math.abs(view.value))}</span>}
      {operators(v).map((o) => <span key={o} className="sf-op">{o}</span>)}
      <ErrorBadge v={v} />
    </div>
  );
});

function KindIcon({ v }: { v: Variable }) {
  switch (v.kind) {
    case "auxiliary": return <span className="sf-glyph">●</span>;
    case "parameter": return <span className="sf-glyph">◆</span>;
    case "lookup":
      return <svg className="sf-icon sf-icon-wide" viewBox="0 0 14 10"><path d="M1,9 L5,7 L8,3 L13,1.5" /></svg>;
    case "data":
      return <svg className="sf-icon" viewBox="0 0 10 10"><circle cx="5" cy="5" r="4" /><path d="M5,2.6 V5 L6.8,6" /></svg>;
    case "initial": return <span className="sf-t0">t₀</span>;
    default: return null;
  }
}

const NUMBER = /^[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?$/;

/** Auxiliaries, parameters, lookups, data, initials: pills coloured by kind. */
export const AuxNode = memo(function AuxNode({ data, selected }: NodeProps<VarNode>) {
  countRender("AuxNode");
  const { v, ghost } = data;
  const { cls, title } = classes(v, selected, ghost);
  const value = v.kind === "parameter" && v.value && NUMBER.test(v.value.trim()) ? v.value.trim() : null;
  return (
    <div className={`sf-pill sf-${v.kind} ` + cls} title={title}>
      <Anchors />
      <KindIcon v={v} />
      <Label v={v} scope={data.scope} />
      {value && <span className="sf-pvalue">{value}{v.unit ? ` ${v.unit}` : ""}</span>}
      <Badges v={v} />
      <ErrorBadge v={v} />
    </div>
  );
});

export const CloudNodeView = memo(function CloudNodeView({ selected }: NodeProps<CloudNode>) {
  return (
    <div className={"sf-cloud" + (selected ? " selected" : "")} title="outside the model (a source or sink)">
      <Anchors />
    </div>
  );
});

/** A real component's input or output, on its region's edge. */
function Port({ id, side, i }: { id: string; side: "in" | "out"; i: number }) {
  const name = id.slice(id.lastIndexOf(".") + 1).replace(/_/g, " ");
  return (
    <div className={`sf-port sf-port-${side}`} style={{ top: PORT_TOP + i * PORT_STEP }} title={`${side === "in" ? "input" : "output"}: ${id}`}
      onClick={() => useProject.getState().select([id])}>
      <span className="sf-port-dot" />
      <span className="sf-port-label">{name}</span>
    </div>
  );
}

export const RegionNodeView = memo(function RegionNodeView({ data, selected }: NodeProps<RegionNode>) {
  countRender("RegionNodeView");
  const style = { "--d": data.depth ?? 0, ...(data.color ? { "--island": data.color } : {}) } as CSSProperties;
  const mod = data.isModule ? " module" : "";
  if (data.collapsed) {
    return (
      <div className={"sf-island-card" + mod + (selected ? " selected" : "")}
        style={{ ...style, "--chars": Math.max(4, data.title.length) } as CSSProperties}>
        <Anchors />
        <div className="sf-card-inner">
          {data.isModule && <div className="sf-card-kind">{data.depth ? "submodule" : "module"}</div>}
          <div className="sf-card-title">{data.title}</div>
          <div className="sf-card-counts">
            {data.isModule && !!data.submodules && <Count n={data.submodules} what="submodule" />}
            {data.isModule && <Count n={data.components ?? 0} what="component" />}
            <Count n={data.stocks} what="stock" />
            <Count n={data.flows} what="flow" />
            {!data.isModule && <Count n={data.vars} what="variable" />}
          </div>
        </div>
      </div>
    );
  }
  return (
    <div className={"sf-island" + mod + (selected ? " selected" : "")} style={style}>
      <Anchors />
      {data.isModule ? (
        <div className="sf-island-band sf-region-handle"><span className="sf-island-title">{data.title}</span></div>
      ) : (
        <div className="sf-island-title sf-region-handle">{data.title}</div>
      )}
      {data.inputs && data.inputs.split("|").map((id, i) => <Port key={id} id={id} side="in" i={i} />)}
      {data.outputs && data.outputs.split("|").map((id, i) => <Port key={id} id={id} side="out" i={i} />)}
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
