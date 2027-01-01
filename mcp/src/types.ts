// The part of the document contract (ui/src/doc/types.ts, docs/src/dev/design.md §3) the MCP server uses.
// Keep in step with ui/src/doc/types.ts.
export type VarKind = "stock" | "flow" | "auxiliary" | "initial" | "parameter" | "lookup" | "data";
export type Limits = [number | null, number | null] | [number | null, number | null, number];
export interface Diagnostic { severity: "error" | "warning" | "info"; message: string; source: string }
export interface Variable {
  id: string; name: string; component: string; kind: VarKind; dims: string[]; unit: string;
  title?: string; description?: string; limits?: Limits; nonnegative?: boolean;
  input?: boolean; output?: boolean; inputDefault?: string; extra?: Record<string, unknown>;
  equation?: string; value?: string; rate?: string; inflows?: string[]; outflows?: string[];
  initialValue?: string; parts?: { selector: string; equation: string }[];
  deps?: string[]; diagnostics?: Diagnostic[];
}
export interface Component { id: string; name: string | null; title?: string; group?: string; metadata: Record<string, unknown>; file?: string }
export interface Dimension { name: string; elements: string[]; subrangeOf?: string; description?: string }
export interface TimeSettings { start: number | string; stop: number | string; dt: number | string; saveat: number | string; unit: string }
export interface Project {
  format: string; name: string; path: string | null; version: number; dirty: boolean;
  /** "python": a model translated by Python PySD (.py); "mtk": by its ModelingToolkit backend (a .jl
   *  that builds a System). Both are read-only (design.md §8). */
  backend?: "julia" | "python" | "mtk";
  python?: { file: string; source: string | null; pysdVersion: string | null; notes: string[] };
  mtk?: { file: string; files: string[]; source: string | null; packages: string[] };
  /** only in convert's answer: from the .mdl/XMILE ("source") or the Python code ("python"), and
   *  the variables left as python"…" placeholders to write in Julia (design.md §8) */
  conversion?: { from: "source" | "python"; file: string; variables: number; attention: string[]; notes?: string[] };
  doc: {
    time: TimeSettings; numerics: string; dimensions: Dimension[];
    units: { symbol: string; name: string; definition: string }[];
    inputs: { name: string; file: string; sheet: string }[];
    components: Component[]; variables: Variable[]; code: { id: string; file: string; source: string }[];
  };
  layout: unknown;
}
export type Op = { op: string; [k: string]: unknown };
export interface Patch { variables?: Record<string, Variable | null>; [k: string]: unknown }
/** The `paste` operation's answer (ui/src/doc/types.ts PasteResult). */
export interface PasteResult {
  ids: string[]; components: string[]; renamed: Record<string, string>;
  notes: { severity: string; message: string }[];
}
export interface OpsAnswer { version: number; applied: Op[]; patch: Patch; results?: (PasteResult | null)[] }
/** A model fragment (design §3.5): what copy_variables gives and paste_fragment takes. */
export interface Fragment { format: string; model?: string; variables: Variable[]; components: Component[]; [k: string]: unknown }
export type RunStatus = "queued" | "running" | "done" | "error" | "cancelled" | "deleted";
export interface RunRecord {
  id: string; name: string; status: RunStatus; createdAt: string;
  params: Record<string, number | number[]>; error?: string; seconds?: number;
}
export interface RunInfo extends RunRecord { variables: { id: string; dims: string[]; elements: string[] }[] }
export interface Series { time: number[]; series: Record<string, Record<string, (number | null)[]>> }
export interface FunctionInfo { name: string; signature: string; doc: string; aka?: string; category: string }
