// Part selectors: `region = At(:north)`, `region = Not(At(:north))`, `region = At([:a, :b])`, several joined by ", ".

export interface SelectorTerm {
  dim: string;
  elements: string[];   // without ':'
  not: boolean;
}

function elemsText(els: string[]): string {
  return els.length === 1 ? `:${els[0]}` : `[${els.map((e) => ":" + e).join(", ")}]`;
}

export function printTerm(t: SelectorTerm): string {
  const at = `At(${elemsText(t.elements)})`;
  return `${t.dim} = ${t.not ? `Not(${at})` : at}`;
}

export function printSelector(terms: SelectorTerm[]): string {
  return terms.filter((t) => t.dim && t.elements.length).map(printTerm).join(", ");
}

const TERM = /^\s*([A-Za-z_]\w*)\s*=\s*(Not\(\s*)?At\(\s*(\[[^\]]*\]|:[\w]+)\s*\)\s*(\))?\s*$/u;

/** Parse a selector; null if it uses forms the builder doesn't know (it is then edited as text). */
export function parseSelector(s: string): SelectorTerm[] | null {
  if (!s.trim()) return [];
  const parts: string[] = [];
  let depth = 0, cur = "";
  for (const c of s) {
    if ("([".includes(c)) depth++;
    if (")]".includes(c)) depth--;
    if (c === "," && depth === 0) { parts.push(cur); cur = ""; } else cur += c;
  }
  parts.push(cur);
  const out: SelectorTerm[] = [];
  for (const p of parts) {
    const m = TERM.exec(p);
    if (!m) return null;
    const not = !!m[2];
    if (not !== !!m[4]) return null;
    const raw = m[3];
    const elements = raw.startsWith("[")
      ? raw.slice(1, -1).split(",").map((x) => x.trim()).filter(Boolean).map((x) => x.replace(/^:/, ""))
      : [raw.slice(1)];
    out.push({ dim: m[1], elements, not });
  }
  return out;
}
