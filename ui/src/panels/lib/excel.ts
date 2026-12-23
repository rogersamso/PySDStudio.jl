// Excel and data forms: constant(sheet, "B2:B5"), lookup(sheet, "A1:A5", "B1:B5"),
// data(sheet, "A", "B"; method = :interpolate), data(parents, :name).
import { parseCall, splitArgs } from "./lookup";

export type DataMethod = "interpolate" | "hold_backward" | "look_forward" | "raw";
export const DATA_METHODS: DataMethod[] = ["interpolate", "hold_backward", "look_forward", "raw"];

export type ExcelExpr =
  | { fn: "constant"; sheet: string; cells: string; transpose: boolean }
  | { fn: "lookup"; sheet: string; x: string; cells: string }
  | { fn: "data"; sheet: string; time: string; cells: string; method: DataMethod }
  | { fn: "parents"; name: string; method: DataMethod };

const unq = (s: string) => (/^".*"$/.test(s) ? s.slice(1, -1).replace(/\\"/g, '"') : null);
const q = (s: string) => JSON.stringify(s);

function kwargs(parts: string[]): { pos: string[]; kw: Record<string, string> } {
  const i = parts.indexOf(";");
  const pos = i < 0 ? parts : parts.slice(0, i);
  const kw: Record<string, string> = {};
  for (const p of i < 0 ? [] : parts.slice(i + 1)) {
    const m = /^(\w+)\s*=\s*(.+)$/.exec(p);
    if (m) kw[m[1]] = m[2].trim();
  }
  return { pos, kw };
}

export function parseExcel(expr: string): ExcelExpr | null {
  const c = parseCall(expr ?? "");
  if (!c) return null;
  const { pos, kw } = kwargs(splitArgs(c.args));
  const method = ((kw.method ?? ":interpolate").replace(/^:/, "")) as DataMethod;
  if (c.fn === "constant" && pos.length === 2) {
    const cells = unq(pos[1]);
    if (cells == null) return null;
    return { fn: "constant", sheet: pos[0], cells, transpose: kw.transpose === "true" };
  }
  if (c.fn === "lookup" && pos.length === 3) {
    const x = unq(pos[1]), cells = unq(pos[2]);
    if (x == null || cells == null) return null;
    return { fn: "lookup", sheet: pos[0], x, cells };
  }
  if (c.fn === "data" && pos.length === 2 && pos[1].startsWith(":")) {
    return { fn: "parents", name: pos[1].slice(1), method };
  }
  if (c.fn === "data" && pos.length === 3) {
    const time = unq(pos[1]), cells = unq(pos[2]);
    if (time == null || cells == null) return null;
    return { fn: "data", sheet: pos[0], time, cells, method };
  }
  return null;
}

export function printExcel(e: ExcelExpr): string {
  const m = (method: DataMethod) => (method === "interpolate" ? "" : `; method = :${method}`);
  switch (e.fn) {
    case "constant": return `constant(${e.sheet}, ${q(e.cells)}${e.transpose ? "; transpose = true" : ""})`;
    case "lookup": return `lookup(${e.sheet}, ${q(e.x)}, ${q(e.cells)})`;
    case "data": return `data(${e.sheet}, ${q(e.time)}, ${q(e.cells)}${m(e.method)})`;
    case "parents": return `data(parents, :${e.name}${m(e.method)})`;
  }
}
