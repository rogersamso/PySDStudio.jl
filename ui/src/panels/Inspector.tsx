// Inspector: every field of the selected variable, for every kind.
import { useState } from "react";
import { useProject } from "../store/project";
import type { Dimension, Limits, VarKind, Variable } from "../doc/types";
import { EquationEditor } from "../editor/EquationEditor";
import { Field, Section, TextInput, UnitInput, NumberInput, KeyValueEditor, Seg } from "./fields";
import { LookupEditor } from "./LookupEditor";
import { ArrayGrid } from "./ArrayGrid";
import { PartsEditor } from "./PartsEditor";
import { ExcelForm, showInputs } from "./ExcelForms";
import { InsertMenu } from "./InsertMenu";
import { parseLookup, printLookup } from "./lib/lookup";
import { parseExcel, printExcel } from "./lib/excel";
import { parseArrayLiteral } from "./lib/arrayLiteral";
import { KIND_ICON, Icon } from "../shell/icons";
import { isIdentifier } from "./lib/util";
import { refName } from "../editor/completions";
import { deleteOps } from "../canvas/keys";
import { useCanvas } from "../canvas/state";
import { isParameter } from "../canvas/params";
import { commentText, equationKeys, withComment } from "./lib/comments";

const KIND_GROUPS: VarKind[][] = [["auxiliary", "flow", "initial"], ["parameter", "lookup", "data"], ["stock"]];
const KIND_NAMES: Record<VarKind, string> = {
  stock: "Stock", flow: "Flow", auxiliary: "Auxiliary", initial: "Initial (computed once)", parameter: "Parameter",
  lookup: "Lookup", data: "Data series",
};

type Set = Partial<Omit<Variable, "id" | "deps" | "diagnostics">>;

/** Clear an optional field: the engine (and mock) read null as "remove". */
const CLEAR = null as never;

export function Inspector() {
  const selection = useProject((s) => s.selection);
  const vars = useProject((s) => s.vars);
  const project = useProject((s) => s.project);
  if (!project) return <div className="empty">No model open.</div>;
  const sel = selection.filter((id) => vars.has(id));
  if (sel.length === 0) {
    return (
      <div className="empty">
        <p>Select a variable on the map to edit it.</p>
        <VariablePicker />
      </div>
    );
  }
  if (sel.length > 1) return <MultiInspector ids={sel} />;
  return <VariableInspector key={sel[0]} v={vars.get(sel[0])!} />;
}

function VariablePicker() {
  const vars = useProject((s) => s.vars);
  const select = useProject((s) => s.select);
  const [q, setQ] = useState("");
  const list = [...vars.values()].filter((v) => !q || v.id.toLowerCase().includes(q.toLowerCase()) || v.title?.toLowerCase().includes(q.toLowerCase()));
  return (
    <div className="picker">
      <input placeholder="Find a variable…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="find variable"
        onKeyDown={(e) => e.key === "Enter" && list[0] && select([list[0].id])} />
      <ul>
        {list.slice(0, 200).map((v) => {
          const I = KIND_ICON[v.kind];
          return <li key={v.id}><button className="var-link" onClick={() => select([v.id])}><I size={13} />{v.id}{v.diagnostics?.length ? <span className="err-dot" /> : null}</button></li>;
        })}
      </ul>
    </div>
  );
}

function MultiInspector({ ids }: { ids: string[] }) {
  const vars = useProject((s) => s.vars);
  const select = useProject((s) => s.select);
  const send = useProject((s) => s.send);
  const components = useProject((s) => s.project!.doc.components);
  return (
    <div className="inspector">
      <div className="insp-head"><strong>{ids.length} variables</strong></div>
      <Field label="Component">
        <select value="" onChange={(e) => e.target.value && send([{ op: "moveToComponent", ids, component: e.target.value }])} aria-label="move to component">
          <option value="">Move to…</option>
          {components.map((c) => <option key={c.id} value={c.id}>{c.title || c.name || c.id}</option>)}
        </select>
      </Field>
      <ul className="plain">
        {ids.map((id) => <li key={id}><button className="var-link" onClick={() => select([id])}>{vars.get(id)?.id}</button></li>)}
      </ul>
      <button className="btn danger small" onClick={() => send(deleteOps(ids))}><Icon.Trash size={13} /> Delete all</button>
    </div>
  );
}

function VariableInspector({ v }: { v: Variable }) {
  const send = useProject((s) => s.send);
  const select = useProject((s) => s.select);
  const vars = useProject((s) => s.vars);
  const doc = useProject((s) => s.project!.doc);
  const upd = (set: Set) => send([{ op: "updateVariable", id: v.id, set }]);
  const comp = doc.components.find((c) => c.id === v.component);
  const namespaced = !!comp?.name;
  const dims = doc.dimensions;
  const vdims = v.dims.map((n) => dims.find((d) => d.name === n)).filter(Boolean) as Dimension[];
  const group = KIND_GROUPS.find((g) => g.includes(v.kind))!;
  const Ico = KIND_ICON[v.kind];
  const ops = (v.extra?.operators as string[] | undefined) ?? [];
  const diags = v.diagnostics ?? [];

  return (
    <div className="inspector">
      <div className="insp-head">
        <span className={"kind-badge k-" + v.kind} title={KIND_NAMES[v.kind]}><Ico size={14} /></span>
        <TextInput value={v.name} ariaLabel="name" mono className="insp-name"
          validate={(s) => (isIdentifier(s) ? (s !== v.name && [...vars.values()].some((w) => w.component === v.component && w.name === s) ? "Name taken" : null) : "Not a Julia identifier")}
          onCommit={(newName) => send([{ op: "renameVariable", id: v.id, newName }]).then(() => {
            const nid = useProject.getState().project?.doc.variables.find((w) => w.component === v.component && w.name === newName)?.id;
            if (nid) select([nid]);
          })} />
        <button className="icon-btn" title="Delete variable" onClick={() => send(deleteOps([v.id]))}><Icon.Trash /></button>
      </div>
      <div className="insp-sub">
        <select value={v.kind} disabled={group.length === 1} aria-label="kind"
          onChange={(e) => upd({ kind: e.target.value as VarKind })}>
          {group.map((k) => <option key={k} value={k}>{KIND_NAMES[k]}</option>)}
        </select>
        {namespaced && <span className="muted mono small">{v.id}</span>}
        {ops.map((o) => <span key={o} className="op-badge">{o}</span>)}
        {v.dims.length > 0 && <span className="dims-badge">[{v.dims.join(", ")}]</span>}
      </div>

      {diags.length > 0 && (
        <ul className="diag-list compact">
          {diags.map((d, i) => <li key={i} className={"diag " + d.severity}>{d.severity === "error" ? <Icon.Error size={13} /> : d.severity === "warning" ? <Icon.Warning size={13} /> : <Icon.Info size={13} />}<span>{d.message}</span><span className="muted small">{d.source}</span></li>)}
        </ul>
      )}

      <Section title={v.kind === "stock" ? "Stock" : v.kind === "parameter" ? "Value" : v.kind === "lookup" ? "Lookup" : v.kind === "data" ? "Data" : "Equation"}
        actions={["auxiliary", "flow", "initial", "stock"].includes(v.kind) || v.kind === "parameter" ? <InsertMenu forVar={v.id} /> : undefined}>
        {v.kind === "stock" && <StockBody v={v} upd={upd} />}
        {(v.kind === "auxiliary" || v.kind === "flow" || v.kind === "initial") && (
          <>
            {v.parts?.length && !v.equation ? (
              <div className="muted small row">Defined by the partial equations below.
                <button className="link-btn" onClick={() => upd({ equation: "0" })}>add one for the rest</button></div>
            ) : (
              <EquationEditor value={v.equation ?? ""} component={v.component} varId={v.id} acceptRefs ariaLabel="equation"
                placeholder={v.parts?.length ? "equation for the rest (optional)" : v.input ? "usually given by the model that connects it" : "equation, e.g. a * b"} onCommit={(equation) => upd({ equation: equation || (v.parts?.length ? CLEAR : "") })} />
            )}
            {v.kind === "initial" && <small className="muted">Computed once, at the start (no (t)).</small>}
          </>
        )}
        {v.kind === "parameter" && <ParameterBody v={v} vdims={vdims} upd={upd} />}
        {v.kind === "lookup" && <LookupBody v={v} upd={upd} />}
        {v.kind === "data" && <DataBody v={v} upd={upd} />}
      </Section>

      {(v.kind === "auxiliary" || v.kind === "flow" || v.kind === "initial") && v.dims.length > 0 && (
        <Section title={`Partial equations${v.parts?.length ? ` (${v.parts.length})` : ""}`} collapsed={!v.parts?.length}>
          <PartsEditor v={v} dims={dims} send={(parts) => upd({ parts: parts.length ? parts : CLEAR })} />
        </Section>
      )}

      <Section title="Properties">
        <Field label="Unit"><UnitInput value={v.unit} onCommit={(unit) => upd({ unit })} /></Field>
        <Field label="Dimensions"><DimsPicker value={v.dims} dims={dims} onChange={(d) => upd({ dims: d })} /></Field>
        <Field label="Component">
          <select value={v.component} aria-label="component" onChange={(e) => send([{ op: "moveToComponent", ids: [v.id], component: e.target.value }])}>
            {doc.components.map((c) => <option key={c.id} value={c.id}>{c.title || c.name || c.id}{c.name ? ` (${c.name})` : ""}</option>)}
          </select>
        </Field>
        <Field label="Title"><TextInput value={v.title ?? ""} ariaLabel="title" placeholder="display name" onCommit={(t) => upd({ title: t || CLEAR })} /></Field>
        <Field label="Description"><TextInput value={v.description ?? ""} multiline ariaLabel="description" onCommit={(t) => upd({ description: t || CLEAR })} /></Field>
        <Field label="Limits" hint="min, max, step: empty = no bound"><LimitsEditor value={v.limits} onCommit={(l) => upd({ limits: l ?? CLEAR })} /></Field>
        {v.kind === "stock" && (
          <Field label="Non-negative" hint="outflows are cut so it never goes below zero">
            <input type="checkbox" checked={!!v.nonnegative} onChange={(e) => upd({ nonnegative: e.target.checked || CLEAR })} aria-label="nonnegative" />
          </Field>
        )}
        {namespaced && (
          <>
            <Field label="Component I/O">
              <label className="check"><input type="checkbox" checked={!!v.input} onChange={(e) => upd({ input: e.target.checked || CLEAR })} /> input</label>
              <label className="check"><input type="checkbox" checked={!!v.output} onChange={(e) => upd({ output: e.target.checked || CLEAR })} /> output</label>
            </Field>
            {v.input && (
              <Field label="Input default" hint="value when the model doesn't connect this input">
                <EquationEditor value={v.inputDefault ?? ""} component={v.component} varId={v.id} ariaLabel="input default"
                  placeholder="e.g. 4" onCommit={(t) => upd({ inputDefault: t || CLEAR })} />
              </Field>
            )}
          </>
        )}
      </Section>

      <CommentsSection v={v} named={namespaced} upd={upd} />

      <Section title="Other metadata" collapsed={!Object.keys(v.extra ?? {}).filter((k) => k !== "operators").length}>
        <KeyValueEditor value={Object.fromEntries(Object.entries(v.extra ?? {}).filter(([k]) => k !== "operators"))}
          onCommit={(x) => upd({ extra: { ...(v.extra?.operators ? { operators: v.extra.operators } : {}), ...x } as never })} />
      </Section>

      <Section title="Uses">
        <div className="chips">
          {(v.deps ?? []).length === 0 && <span className="muted small">nothing</span>}
          {(v.deps ?? []).map((d) => (
            <button key={d} className={"chip var" + (vars.has(d) ? "" : " missing")} onClick={() => vars.has(d) && select([d])}>{vars.get(d) ? refName(vars.get(d)!, v.component) : d}</button>
          ))}
        </div>
        <ParamsUsed v={v} />
        <UsedBy v={v} />
      </Section>
    </div>
  );
}

/** The comments written above its declaration and its equations in the model's code (not the
 *  description: that one is metadata). Plain text: saving writes each line as "# line". */
function CommentsSection({ v, named, upd }: { v: Variable; named: boolean; upd: (s: Set) => void }) {
  const eqs = equationKeys(v, named);
  const has = !!commentText(v.comment) || Object.values(v.equationComments ?? {}).some((c) => !!commentText(c));
  const setEquation = (key: string, plain: string) => {
    const all = { ...(v.equationComments ?? {}) };
    const t = withComment(all[key], plain);
    if (t === undefined) delete all[key];
    else all[key] = t;
    upd({ equationComments: Object.keys(all).length ? all : CLEAR });
  };
  return (
    <Section title="Comments in the code" collapsed={!has}>
      <Field label="Above its declaration">
        <TextInput value={commentText(v.comment)} multiline ariaLabel="comment above its declaration"
          placeholder="a note for whoever reads the model's code"
          onCommit={(t) => upd({ comment: withComment(v.comment, t) ?? CLEAR })} />
      </Field>
      {eqs.map(({ key, label }) => (
        <Field key={key} label={`Above ${label}`}>
          <TextInput value={commentText(v.equationComments?.[key])} multiline ariaLabel={`comment above ${label}`}
            onCommit={(t) => setEquation(key, t)} />
        </Field>
      ))}
    </Section>
  );
}

/** With parameters faded or hidden on the map: the ones this variable uses, with their values
 *  (click one to select it: a selected parameter is drawn even when they are hidden). */
function ParamsUsed({ v }: { v: Variable }) {
  const vars = useProject((s) => s.vars);
  const select = useProject((s) => s.select);
  const view = useCanvas((s) => s.params);
  if (view === "shown") return null;
  const ps = (v.deps ?? []).map((d) => vars.get(d)).filter((w): w is Variable => isParameter(w));
  if (!ps.length) return null;
  return (
    <>
      <div className="muted small used-by">Parameters ({view} on the map)</div>
      <div className="chips params-used">{ps.map((w) => (
        <button key={w.id} className="chip var" onClick={() => select([w.id])} title={w.unit ? `in ${w.unit}` : undefined}>
          {refName(w, v.component)}{w.value !== undefined && w.value !== "" ? ` = ${w.value}` : ""}
        </button>
      ))}</div>
    </>
  );
}

function UsedBy({ v }: { v: Variable }) {
  const vars = useProject((s) => s.vars);
  const select = useProject((s) => s.select);
  const users = [...vars.values()].filter((w) => w.deps?.includes(v.id));
  if (!users.length) return null;
  return (
    <>
      <div className="muted small used-by">Used by</div>
      <div className="chips">{users.map((w) => <button key={w.id} className="chip var" onClick={() => select([w.id])}>{w.id}</button>)}</div>
    </>
  );
}

function FlowList({ v, dir, list, free }: { v: Variable; dir: "in" | "out"; list: string[]; free: Variable[] }) {
  const send = useProject((s) => s.send);
  const vars = useProject((s) => s.vars);
  const select = useProject((s) => s.select);
  return (
    <div className="flow-list">
      <span className="flow-dir">{dir === "in" ? "+ inflows" : "− outflows"}</span>
      <div className="chips">
        {list.map((f) => (
          <span key={f} className="chip var">
            <button className="chip-main" onClick={() => select([f])}>{vars.get(f) ? refName(vars.get(f)!, v.component) : f}</button>
            <button className="chip-x" title={`Disconnect ${f}`} onClick={() => send([{ op: "disconnectFlow", stock: v.id, flow: f }])}>×</button>
          </span>
        ))}
        {free.length > 0 && (
          <select className="chip-add" value="" aria-label={`add ${dir}flow`}
            onChange={(e) => e.target.value && send([{ op: "connectFlow", stock: v.id, flow: e.target.value, direction: dir }])}>
            <option value="">+ add</option>
            {free.map((w) => <option key={w.id} value={w.id}>{w.id}</option>)}
          </select>
        )}
      </div>
    </div>
  );
}

function StockBody({ v, upd }: { v: Variable; upd: (s: Set) => void }) {
  const vars = useProject((s) => s.vars);
  const ins = v.inflows ?? [], outs = v.outflows ?? [];
  const hasFlows = ins.length + outs.length > 0;
  const free = [...vars.values()].filter((w) => w.kind === "flow" && !ins.includes(w.id) && !outs.includes(w.id));
  return (
    <>
      <Field label="Initial value" wide>
        <EquationEditor value={v.initialValue ?? ""} component={v.component} varId={v.id} acceptRefs={hasFlows} ariaLabel="initial value"
          placeholder="value at t₀" onCommit={(initialValue) => upd({ initialValue })} />
      </Field>
      <FlowList v={v} dir="in" list={ins} free={free} />
      <FlowList v={v} dir="out" list={outs} free={free} />
      {!hasFlows && (
        <Field label="Rate ∂t" wide hint="used when the stock has no inflows or outflows">
          <EquationEditor value={v.rate ?? ""} component={v.component} varId={v.id} acceptRefs ariaLabel="rate"
            placeholder="rate of change" onCommit={(rate) => upd({ rate: rate || CLEAR })} />
        </Field>
      )}
      {hasFlows && <code className="small muted rate-preview">∂t({v.name}) ~ {[...ins.map((f, i) => (i ? "+ " : "") + (vars.get(f)?.name ?? f)), ...outs.map((f) => "- " + (vars.get(f)?.name ?? f))].join(" ") || "0"}</code>}
    </>
  );
}

type ParamMode = "expr" | "grid" | "excel";
function ParameterBody({ v, vdims, upd }: { v: Variable; vdims: Dimension[]; upd: (s: Set) => void }) {
  const inputs = useProject((s) => s.project!.doc.inputs);
  const value = v.value ?? "";
  const ex = parseExcel(value);
  const gridOk = vdims.length >= 1 && vdims.length <= 2;
  const initial: ParamMode = ex?.fn === "constant" ? "excel" : gridOk && (parseArrayLiteral(value) || !value.trim()) ? "grid" : "expr";
  const [mode, setMode] = useState<ParamMode>(initial);
  const m = mode === "excel" && ex?.fn !== "constant" ? "expr" : mode;
  return (
    <>
      <Seg<ParamMode> value={m} ariaLabel="value source" onChange={(nm) => {
        setMode(nm);
        if (nm === "excel" && ex?.fn !== "constant") upd({ value: printExcel({ fn: "constant", sheet: inputs[0]?.name ?? "sheet", cells: "B2", transpose: false }) });
      }} options={[
        { value: "expr", label: "Expression" },
        { value: "grid", label: "Grid", disabled: !gridOk, title: gridOk ? "one value per element" : "for 1 or 2 dimensions" },
        { value: "excel", label: "Excel", title: "constant(sheet, cells)" },
      ]} />
      {m === "expr" && <EquationEditor value={value} component={v.component} varId={v.id} acceptRefs ariaLabel="value"
        placeholder={vdims.length ? "[1, 2, 3] or an expression" : "a number or an expression"} onCommit={(value) => upd({ value })} />}
      {m === "grid" && gridOk && <ArrayGrid value={value} dims={vdims} onCommit={(value) => upd({ value })} />}
      {m === "excel" && ex && <ExcelForm e={ex} inputs={inputs} onCommit={(value) => upd({ value })} />}
    </>
  );
}

type LkMode = "points" | "excel" | "expr";
function LookupBody({ v, upd }: { v: Variable; upd: (s: Set) => void }) {
  const inputs = useProject((s) => s.project!.doc.inputs);
  const value = v.value ?? "";
  const pts = parseLookup(value);
  const ex = parseExcel(value);
  const cur: LkMode = pts ? "points" : ex?.fn === "lookup" ? "excel" : "expr";
  const [forceExpr, setForceExpr] = useState(false);
  const mode = forceExpr ? "expr" : cur;
  return (
    <>
      <Seg<LkMode> value={mode} ariaLabel="lookup source" onChange={(nm) => {
        setForceExpr(nm === "expr");
        if (nm === "points" && !pts) upd({ value: printLookup([[0, 0], [1, 1]]) });
        if (nm === "excel" && ex?.fn !== "lookup") upd({ value: printExcel({ fn: "lookup", sheet: inputs[0]?.name ?? "sheet", x: "A1:A10", cells: "B1:B10" }) });
      }} options={[{ value: "points", label: "Points" }, { value: "excel", label: "Excel" }, { value: "expr", label: "Expression" }]} />
      {mode === "points" && pts && <LookupEditor points={pts} onCommit={(p) => upd({ value: printLookup(p) })} yLabel={v.name} />}
      {mode === "excel" && ex && <ExcelForm e={ex} inputs={inputs} onCommit={(value) => upd({ value })} />}
      {mode === "expr" && <EquationEditor value={value} component={v.component} varId={v.id} ariaLabel="lookup expression"
        placeholder="piecewise_linear(0 => 0, 1 => 1)" onCommit={(value) => upd({ value })} />}
      <small className="muted">Called as <code>{v.name}(x)</code> in equations.</small>
    </>
  );
}

type DataMode = "excel" | "points" | "parents" | "expr";
function DataBody({ v, upd }: { v: Variable; upd: (s: Set) => void }) {
  const inputs = useProject((s) => s.project!.doc.inputs);
  const value = v.value ?? "";
  const pts = parseLookup(value);
  const ex = parseExcel(value);
  const cur: DataMode = ex?.fn === "data" ? "excel" : ex?.fn === "parents" ? "parents" : pts ? "points" : "expr";
  const [forceExpr, setForceExpr] = useState(false);
  const mode = forceExpr ? "expr" : cur;
  return (
    <>
      <Seg<DataMode> value={mode} ariaLabel="data source" onChange={(nm) => {
        setForceExpr(nm === "expr");
        if (nm === "excel" && ex?.fn !== "data") upd({ value: printExcel({ fn: "data", sheet: inputs[0]?.name ?? "sheet", time: "A", cells: "B", method: "interpolate" }) });
        if (nm === "points" && !pts) upd({ value: printLookup([[0, 0], [10, 1]]) });
        if (nm === "parents" && ex?.fn !== "parents") upd({ value: printExcel({ fn: "parents", name: v.name, method: "interpolate" }) });
      }} options={[{ value: "excel", label: "Excel" }, { value: "points", label: "Points" }, { value: "parents", label: "Parent run" }, { value: "expr", label: "Expression" }]} />
      {(mode === "excel" || mode === "parents") && ex && <ExcelForm e={ex} inputs={inputs} onCommit={(value) => upd({ value })} />}
      {mode === "points" && pts && <LookupEditor points={pts} xLabel="time" yLabel={v.name} onCommit={(p) => upd({ value: printLookup(p) })} />}
      {mode === "expr" && <EquationEditor value={value} component={v.component} varId={v.id} ariaLabel="data expression"
        placeholder='data(sheet, "A", "B")' onCommit={(value) => upd({ value })} />}
      <small className="muted">A series in time: used as <code>{v.name}(t)</code>.
        {mode !== "excel" && <> Read it from Excel: <button type="button" className="link-btn" onClick={showInputs}>input sheets…</button></>}</small>
    </>
  );
}

function DimsPicker({ value, dims, onChange }: { value: string[]; dims: Dimension[]; onChange: (d: string[]) => void }) {
  const free = dims.filter((d) => !value.includes(d.name));
  return (
    <div className="chips">
      {value.length === 0 && <span className="muted small">scalar</span>}
      {value.map((d, i) => (
        <span key={d} className="chip dim" title={dims.find((x) => x.name === d)?.elements.join(", ")}>
          {i > 0 && <button className="chip-x" title="Move left" onClick={() => { const n = [...value]; [n[i - 1], n[i]] = [n[i], n[i - 1]]; onChange(n); }}>‹</button>}
          <span className="chip-main">{d}</span>
          <button className="chip-x" title={`Remove ${d}`} onClick={() => onChange(value.filter((x) => x !== d))}>×</button>
        </span>
      ))}
      {free.length > 0 && (
        <select className="chip-add" value="" aria-label="add dimension" onChange={(e) => e.target.value && onChange([...value, e.target.value])}>
          <option value="">+ dim</option>
          {free.map((d) => <option key={d.name} value={d.name}>{d.name} ({d.elements.length})</option>)}
        </select>
      )}
    </div>
  );
}

type Num = number | null;

/** Min, max and step. A field typed before the engine confirmed the previous one keeps the value just
 *  typed in the others (each commit sends all three; filling min, max and step in a row lost min and max). */
export function LimitsEditor({ value, onCommit }: { value?: Limits; onCommit: (l: Limits | null) => void }) {
  const doc: [Num, Num, Num] = [value?.[0] ?? null, value?.[1] ?? null, value?.[2] ?? null];
  // what was typed, with the document's value it replaced: it counts until the document changes that field
  const [typed, setTyped] = useState<(undefined | { v: Num; base: Num })[]>([]);
  const cur = (i: number): Num => { const t = typed[i]; return t && t.base === doc[i] ? t.v : doc[i]; };
  const commit = (i: number, x: Num) => {
    const fin = (y: Num) => (y === Infinity || y === -Infinity ? null : y);
    const next: [Num, Num, Num] = [cur(0), cur(1), cur(2)];
    next[i] = i < 2 ? fin(x) : x;
    setTyped((t) => { const c = [...t]; c[i] = { v: next[i], base: doc[i] }; return c; });
    const [a, b, s] = next;
    if (a === null && b === null && s === null) return onCommit(null);
    onCommit(s === null ? [a, b] : [a, b, s]);
  };
  return (
    <div className="limits">
      <NumberInput value={cur(0)} placeholder="−∞" ariaLabel="min" onCommit={(a) => commit(0, a)} />
      <NumberInput value={cur(1)} placeholder="∞" ariaLabel="max" onCommit={(b) => commit(1, b)} />
      <NumberInput value={cur(2)} placeholder="step" ariaLabel="step" onCommit={(x) => commit(2, x)} />
    </div>
  );
}
