// "/" search: find a variable by name or title and fly to it.
import { useEffect, useMemo, useRef, useState } from "react";
import { useProject } from "../store/project";
import { useCanvas } from "./state";
import type { Variable } from "../doc/types";

export function searchVariables(vars: Iterable<Variable>, q: string, limit = 12): Variable[] {
  const s = q.trim().toLowerCase();
  if (!s) return [];
  const scored: [number, Variable][] = [];
  for (const v of vars) {
    const name = v.name.toLowerCase(), id = v.id.toLowerCase(), title = (v.title ?? "").toLowerCase();
    let score = -1;
    if (name === s || id === s) score = 0;
    else if (name.startsWith(s)) score = 1;
    else if (name.includes(s) || id.includes(s)) score = 2;
    else if (title.includes(s)) score = 3;
    else if (s.split(/\s+/).every((w) => name.includes(w) || title.includes(w))) score = 4;
    if (score >= 0) scored.push([score * 1000 + name.length, v]);
  }
  return scored.sort((a, b) => a[0] - b[0]).slice(0, limit).map((x) => x[1]);
}

export function SearchBox() {
  const open = useCanvas((s) => s.searchOpen);
  const vars = useProject((s) => s.vars);
  const [q, setQ] = useState("");
  const [i, setI] = useState(0);
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => { if (open) { setQ(""); setI(0); setTimeout(() => ref.current?.focus(), 0); } }, [open]);
  const hits = useMemo(() => searchVariables(vars.values(), q), [vars, q]);
  if (!open) return null;
  const close = () => useCanvas.getState().setSearchOpen(false);
  const go = (v: Variable | undefined) => {
    if (!v) return;
    useProject.getState().select([v.id]);
    useCanvas.getState().requestFly(v.id);
    close();
  };
  return (
    <div className="sf-search" role="dialog" aria-label="Find a variable">
      <input
        ref={ref}
        value={q}
        placeholder="Find a variable…"
        onChange={(e) => { setQ(e.target.value); setI(0); }}
        onKeyDown={(e) => {
          if (e.key === "Escape") close();
          else if (e.key === "ArrowDown") { e.preventDefault(); setI((x) => Math.min(x + 1, hits.length - 1)); }
          else if (e.key === "ArrowUp") { e.preventDefault(); setI((x) => Math.max(x - 1, 0)); }
          else if (e.key === "Enter") go(hits[i]);
        }}
        onBlur={() => setTimeout(close, 150)}
      />
      {hits.length > 0 && (
        <ul>
          {hits.map((v, k) => (
            <li key={v.id} className={k === i ? "active" : ""} onMouseDown={() => go(v)}>
              <span className={`sf-kind sf-kind-${v.kind}`}>{v.kind}</span>
              <span className="sf-hit-name">{v.id}</span>
              {v.title && <span className="sf-hit-title">{v.title}</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
