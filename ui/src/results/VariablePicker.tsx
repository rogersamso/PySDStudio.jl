import { useEffect, useMemo, useRef, useState } from "react";
import type { Variable } from "../doc/types";
import { useProject } from "../store/project";
import { splitElement } from "./plotData";
import { pickerRows } from "./picker";
import { useResults } from "./state";
import { useSelectionKey } from "./hooks";

const KIND_ICON: Record<string, string> = {
  stock: "▭", flow: "⇉", auxiliary: "○", parameter: "◇", lookup: "⌇", data: "◷", initial: "t₀",
};

/** `labelsOf(id)`: the element labels of a shown array (from its fetched series; [] until then). */
export function VariablePicker({ shown, labelsOf }: { shown: string[]; labelsOf: (id: string) => string[] }) {
  const vars = useProject((s) => s.vars);
  const followSelection = useResults((s) => s.followSelection);
  const elements = useResults((s) => s.elements);
  const dispatch = useResults((s) => s.dispatch);
  const [q, setQ] = useState("");
  const { rows: list, more } = useMemo(() => pickerRows(vars.values(), q, shown), [vars, q, shown]);
  const shownSet = useMemo(() => new Set(shown), [shown]);
  // a new selection on the map: clear the search and scroll up, where the shown variables are listed
  const selKey = useSelectionKey();
  const listRef = useRef<HTMLUListElement>(null);
  const lastSel = useRef(selKey);
  const followOff = useResults((s) => s.followOff);
  useEffect(() => {
    if (selKey && selKey !== lastSel.current && !followOff) {
      setQ("");
      if (listRef.current) listRef.current.scrollTop = 0;
    }
    lastSel.current = selKey;
  }, [selKey, followOff]);

  return (
    <div className="res-picker">
      <div className="res-picker-top">
        <input type="search" placeholder="Search variables…" value={q} onChange={(e) => setQ(e.target.value)}
          aria-label="search variables" />
        <label title="Plot what you select on the map (a new selection replaces the ticks)">
          <input type="checkbox" checked={followSelection} onChange={(e) => dispatch({ type: "follow", on: e.target.checked })} />
          follow canvas
        </label>
      </div>
      <ul data-testid="var-picker" ref={listRef}>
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
              <ElementPicker v={v} labels={labelsOf(v.id)} elements={elements}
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
            <button className="res-dim-all" disabled={!chosen} title={`Show every element of ${dim}`}
              aria-label={`all of ${dim}`} onClick={() => set(key, null)}>all</button>
            <button className="res-dim-all" disabled={!!chosen && chosen.length === 0} title={`Hide every element of ${dim}`}
              aria-label={`none of ${dim}`} onClick={() => set(key, [])}>none</button>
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
