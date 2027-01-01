// HTTP client for the engine (docs/src/dev/design.md §5).
import type {
  FunctionInfo, Op, OpsAnswer, Project, RunRecord, RunVariables, Series, ServerEvent, Diagnostic, TimeSettings,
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

/** Send a file's bytes as the body (uploads: no JSON, no form encoding). */
async function upload<T>(path: string, body: Blob): Promise<T> {
  const res = await fetch(path, {
    method: "POST", body,
    headers: { "Content-Type": "application/octet-stream", Authorization: `Bearer ${token()}`, "X-Client": clientId },
  });
  const text = await res.text();
  let data: { error?: string; details?: unknown } | null = null;
  try { data = text ? JSON.parse(text) : null; } catch { /* a proxy's HTML page */ }
  if (!res.ok) throw new ApiError(data?.error ?? (res.status === 413 ? "the file is too large" : res.statusText), res.status, data?.details);
  return data as T;
}

/** What an upload answers: the batch (one folder of the workspace per upload), the files written in it. */
export interface UploadAnswer { batch: string | null; folder: string; files: string[]; skipped: string[] }
export interface FilesInfo { workspace: string; limit: number; extensions: string[] }
/** A theme of one's own (studio(theme = …), ~/.pysdstudio/theme.toml): colours by CSS variable name. */
export interface CustomTheme { name: string; light: Record<string, string>; dark: Record<string, string>; problems: string[] }
/** A note of an XMILE export: what couldn't be written (warning), or how something was written (info). */
export interface XmileNote { severity: "warning" | "info"; message: string; variable?: string }
/** What an XMILE export answers: the file's text (a download) or where it was written (saved). */
export interface XmileAnswer { name: string; xmile?: string; file?: string; notes: XmileNote[]; warnings: number }
/** What a ModelingToolkit export answers: the code (a download) or the file it was written to (saved). */
export interface MtkAnswer { name: string; code?: string; file?: string }

export const api = {
  health: () => call<{ ok: boolean; version: string; pysd: string }>("GET", "/api/health"),
  project: () => call<Project>("GET", "/api/project"),
  newProject: (name: string) => call<Project>("POST", "/api/project/new", { name }),
  open: (path: string) => call<Project>("POST", "/api/project/open", { path }),
  import: (path: string, into?: string) => call<Project>("POST", "/api/project/import", { path, into }),
  /** a Python PySD model → PySD.jl, by translating the .mdl/XMILE it came from again */
  convert: () => call<Project>("POST", "/api/project/convert"),
  /** `name`: Save as a new model name (renames the model, its main file and layout) */
  save: (path?: string, name?: string) =>
    call<{ path: string; name: string; files: string[] }>("POST", "/api/project/save", { path, name }),
  code: () => call<{ files: Record<string, string> }>("GET", "/api/project/code"),
  ops: (ops: Op[], baseVersion?: number) =>
    call<OpsAnswer>("POST", "/api/ops", { ops, baseVersion }),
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
  /** Stop a queued or running run: "cancelled" at once (queued), "running" until it stops. */
  cancelRun: (id: string) => call<{ status: "cancelled" | "running" }>("POST", `/api/runs/${id}/cancel`),
  exportUrl: (id: string, format: "csv" | "xlsx", layout?: "wide" | "long") =>
    `/api/runs/${id}/export?format=${format}${layout ? `&layout=${layout}` : ""}&token=${encodeURIComponent(token())}`,
  filesInfo: () => call<FilesInfo>("GET", "/api/files/info"),
  theme: () => call<{ theme: CustomTheme | null; error?: string }>("GET", "/api/theme"),
  /** Upload one file (`name`: its path in a folder upload) into `batch` (a new one when absent), or a
   *  data file into the open project's folder (`into: "project"`, an uploaded project only). */
  upload: (file: Blob, name: string, opts: { batch?: string; into?: "project" } = {}) =>
    upload<UploadAnswer>(`/api/files/upload?name=${encodeURIComponent(name)}` +
      (opts.batch ? `&batch=${opts.batch}` : "") + (opts.into ? `&into=${opts.into}` : ""), file),
  /** Open or import what an upload holds (`file`: one of several models or projects in it). */
  openUpload: (batch: string, file?: string) => call<Project>("POST", "/api/files/open", { batch, file }),
  /** The project as an XMILE 1.0 file: its text (`save` false), or written next to the project or at `path`. */
  exportXmile: (opts: { save?: boolean; path?: string } = {}) =>
    call<XmileAnswer>("POST", "/api/project/xmile", opts),
  /** The project as ModelingToolkit code (PySD.jl's write_mtk): its text (`save` false), or written into
   *  `<name>_mtk/` next to the project or into the folder `path`. */
  exportMtk: (opts: { save?: boolean; path?: string } = {}) =>
    call<MtkAnswer>("POST", "/api/project/mtk", opts),
  /** The project as a .zip (a link: the token goes in the query). */
  projectZipUrl: () => `/api/project/export?token=${encodeURIComponent(token())}`,
  listDir: (path?: string) =>
    call<{ path: string; parent?: string | null; entries: { name: string; dir: boolean }[] }>(
      "GET", `/api/fs/list?path=${encodeURIComponent(path ?? "")}`),
};

export interface Subscription {
  /** stop listening */
  close: () => void;
}

/** No message (events or the engine's 15 s pings) for this long: the stream is dead, reconnect. */
export const STALE_MS = 45_000;
/** Back on the page (tablet woken up) and no message for this long: reconnect at once. */
export const VISIBLE_STALE_MS = 20_000;

/**
 * Subscribe to the engine's event stream. `onOpen(reconnected)` runs every time the stream
 * (re)connects: after a reconnect, events may have been missed, so the caller re-fetches.
 * EventSource retries by itself after a network error; when it gives up (CLOSED, e.g. the
 * engine answered an error) a new one is made, with back-off. A stream can also die without
 * an error (a sleeping tablet, a proxy that lost the engine): a watchdog makes a new one when
 * nothing, not even a ping, came for STALE_MS, or VISIBLE_STALE_MS when the page comes back.
 */
export function subscribe(onEvent: (e: ServerEvent) => void, onOpen?: (reconnected: boolean) => void): Subscription {
  let es: EventSource | null = null;
  let opened = false;
  let closed = false;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let delay = 1000;
  let last = Date.now();
  const start = () => {
    if (closed) return;
    clearTimeout(retry);
    es?.close();
    last = Date.now();
    const me = new EventSource(`/api/events?token=${encodeURIComponent(token())}`);
    es = me;
    me.onopen = () => {
      if (es !== me) return;
      delay = 1000;
      last = Date.now();
      const again = opened;
      opened = true;
      onOpen?.(again);
    };
    me.onerror = () => {
      if (closed || es !== me || me.readyState !== EventSource.CLOSED) return;   // the browser retries
      me.close();
      retry = setTimeout(start, delay);
      delay = Math.min(delay * 2, 30000);
    };
    for (const type of ["ops", "project", "diagnostics", "run", "ping"]) {
      me.addEventListener(type, (m) => {
        if (es !== me) return;
        last = Date.now();
        let data: ServerEvent;
        try { data = JSON.parse((m as MessageEvent).data); } catch { return; }
        onEvent(data);
      });
    }
  };
  const watchdog = setInterval(() => { if (Date.now() - last > STALE_MS) start(); }, 5000);
  const onVisible = () => {
    if (document.visibilityState === "visible" && Date.now() - last > VISIBLE_STALE_MS) start();
  };
  document.addEventListener("visibilitychange", onVisible);
  start();
  return {
    close: () => {
      closed = true;
      clearTimeout(retry);
      clearInterval(watchdog);
      document.removeEventListener("visibilitychange", onVisible);
      es?.close();
    },
  };
}
