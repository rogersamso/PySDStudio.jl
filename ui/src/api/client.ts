// HTTP client for the engine (docs/src/dev/design.md §5).
import type {
  FunctionInfo, Op, Patch, Project, RunRecord, RunVariables, Series, ServerEvent, Diagnostic, TimeSettings,
} from "../doc/types";

function token(): string {
  const m = /token=([^&]+)/.exec(location.hash);
  if (m) sessionStorage.setItem("pysdstudio-token", m[1]);
  return sessionStorage.getItem("pysdstudio-token") ?? "";
}

/** This tab's client id, sent as X-Client so it can recognise its own edits in events. */
export const clientId = "ui-" + Math.random().toString(36).slice(2, 10);

export class ApiError extends Error {
  status: number;
  details?: unknown;
  constructor(message: string, status: number, details?: unknown) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(path, {
    method,
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token()}`, "X-Client": clientId },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  const data = text ? JSON.parse(text) : null;
  if (!res.ok) throw new ApiError(data?.error ?? res.statusText, res.status, data?.details);
  return data as T;
}

export const api = {
  health: () => call<{ ok: boolean; version: string; pysd: string }>("GET", "/api/health"),
  project: () => call<Project>("GET", "/api/project"),
  newProject: (name: string) => call<Project>("POST", "/api/project/new", { name }),
  open: (path: string) => call<Project>("POST", "/api/project/open", { path }),
  import: (path: string, into?: string) => call<Project>("POST", "/api/project/import", { path, into }),
  save: (path?: string) => call<{ path: string; files: string[] }>("POST", "/api/project/save", { path }),
  code: () => call<{ files: Record<string, string> }>("GET", "/api/project/code"),
  ops: (ops: Op[], baseVersion?: number) =>
    call<{ version: number; applied: Op[]; patch: Patch }>("POST", "/api/ops", { ops, baseVersion }),
  undo: () => call<{ version: number }>("POST", "/api/undo"),
  redo: () => call<{ version: number }>("POST", "/api/redo"),
  check: (units = true) =>
    call<{ ok: boolean; diagnostics: Record<string, Diagnostic[]>; global: Diagnostic[] }>("POST", "/api/check", { units }),
  exprDeps: (expr: string, component?: string) =>
    call<{ deps: string[]; unknown: string[]; error?: string }>("POST", "/api/expr/deps", { expr, component }),
  functions: () => call<FunctionInfo[]>("GET", "/api/functions"),
  run: (body: {
    name?: string; params?: Record<string, number | number[]>;
    inputs?: Record<string, { file: string; sheet: string }>; time?: Partial<TimeSettings>;
  }) => call<{ id: string }>("POST", "/api/runs", body),
  runs: () => call<RunRecord[]>("GET", "/api/runs"),
  runInfo: (id: string) => call<RunRecord & RunVariables>("GET", `/api/runs/${id}`),
  series: (id: string, ids: string[]) => call<Series>("POST", `/api/runs/${id}/series`, { ids }),
  deleteRun: (id: string) => call<{ ok: boolean }>("DELETE", `/api/runs/${id}`),
  exportUrl: (id: string, format: "csv" | "xlsx" | "parquet") =>
    `/api/runs/${id}/export?format=${format}&token=${encodeURIComponent(token())}`,
  listDir: (path?: string) =>
    call<{ path: string; entries: { name: string; dir: boolean }[] }>(
      "GET", `/api/fs/list?path=${encodeURIComponent(path ?? "")}`),
};

/** Subscribe to the engine's event stream. Returns an unsubscribe function. */
export function subscribe(onEvent: (e: ServerEvent) => void): () => void {
  const es = new EventSource(`/api/events?token=${encodeURIComponent(token())}`);
  for (const type of ["ops", "project", "diagnostics", "run"]) {
    es.addEventListener(type, (m) => onEvent(JSON.parse((m as MessageEvent).data)));
  }
  return () => es.close();
}
