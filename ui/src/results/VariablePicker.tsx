import { useMemo, useState } from "react";
import type { RunVariables, Variable } from "../doc/types";
import { useProject } from "../store/project";
import { splitElement } from "./plotData";
import { pickerRows } from "./picker";
import { useResults } from "./state";

const KIND_ICON: Record<string, string> = {
  stock: "▭", flow: "⇉", auxiliary: "○", parameter: "◇", lookup: "⌇", data: "◷", initial: "t₀",
};

export function VariablePicker({ shown, info }: { shown: string[]; info: RunVariables | null }) {
  const vars = useProject((s) => s.vars);
  const followSelection = useResults((s) => s.followSelection);
  const elements = useResults((s) => s.elements);
  const dispatch = useResults((s) => s.dispatch);
  const [q, setQ] = useState("");
  const { rows: list, more } = useMemo(() => pickerRows(vars.values(), q, shown), [vars, q, shown]);
  const shownSet = useMemo(() => new Set(shown), [shown]);
  const infoById = useMemo(() => new Map((info?.variables ?? []).map((v) => [v.id, v])), [info]);

  return (
    <div className="res-picker">
      <div className="res-picker-top">
        <input type="search" placeholder="Search variables…" value={q} onChange={(e) => setQ(e.target.value)}
          aria-label="search variables" />
        <label title="Plot the variables selected on the canvas">
          <input type="checkbox" checked={followSelection} onChange={(e) => dispatch({ type: "follow", on: e.target.checked })} />
          follow canvas
        </label>
      </div>
      <ul data-testid="var-picker">
        {list.map((v) => (
          <li key={v.id}>
            <label>
              <input type="checkbox" checked={shownSet.has(v.id)}
                onChange={() => dispatch({ type: "togglePick", id: v.id, current: shown })} />
              <span className="res-kind" title={v.kind}>{KIND_ICON[v.kind]}</span>
              <span className="res-vname">{v.id}</span>
              {v.unit && <span className="res-unit">{v.unit}</span>}
            </label>
            {shownSet.has(v.id) && v.dims.length > 0 && (
              <ElementPicker v={v} labels={infoById.get(v.id)?.elements ?? []} elements={elements}
                set={(key, els) => dispatch({ type: "setElements", key, elements: els })} />
            )}
          </li>
        ))}
      </ul>
      {more > 0 && <div className="res-note">{more} more: type to search.</div>}
    </div>
  );
}

function ElementPicker({ v, labels, elements, set }: {
  v: Variable; labels: string[]; elements: Record<string, string[]>; set: (key: string, els: string[] | null) => void;
}) {
  return (
    <div className="res-elements">
      {v.dims.map((dim, d) => {
        const all = [...new Set(labels.map((l) => splitElement(l)[d]).filter((x): x is string => !!x))];
        const key = `${v.id}|${d}`;
        const chosen = elements[key];
        return (
          <div key={dim} className="res-dim">
            <span className="res-dim-name">{dim}</span>
            {all.map((e) => {
              const on = !chosen || chosen.includes(e);
              return (
                <button key={e} className={`res-chip ${on ? "on" : ""}`} onClick={() => {
                  const cur = chosen ?? all;
                  const next = on ? cur.filter((x) => x !== e) : [...cur, e];
                  set(key, next.length === all.length ? null : next);
                }}>{e}</button>
              );
            })}
          </div>
        );
      })}
    </div>
  );
}
