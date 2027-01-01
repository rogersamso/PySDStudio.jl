// A stand-in for src/api/client.ts in component tests:
//   vi.mock("../api/client", () => import("../test/api"));
// Every call is a vi.fn with a harmless default answer; tests override what they need with
// vi.mocked(api.x).mockResolvedValueOnce(...).
import { vi } from "vitest";
import type { Op } from "../doc/types";

export const clientId = "ui-test";
export const STALE_MS = 45_000;
export const VISIBLE_STALE_MS = 20_000;

export class ApiError extends Error {
  status: number;
  details?: unknown;
  constructor(message: string, status: number, details?: unknown) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

let version = 1000;

export const api = {
  health: vi.fn(async () => ({ ok: true, version: "0.1.0", pysd: "0.14.2" })),
  project: vi.fn(async (): Promise<never> => { throw new Error("no project"); }),
  newProject: vi.fn(async (_name: string): Promise<never> => { throw new Error("not set"); }),
  open: vi.fn(async (_path: string): Promise<never> => { throw new Error("not set"); }),
  import: vi.fn(async (_path: string, _into?: string): Promise<never> => { throw new Error("not set"); }),
  convert: vi.fn(async (): Promise<never> => { throw new Error("not set"); }),
  save: vi.fn(async (path?: string, name?: string) => ({ path: path ?? "/home/u/model", name: name ?? "model", files: [] as string[] })),
  code: vi.fn(async () => ({ files: {} as Record<string, string> })),
  ops: vi.fn(async (ops: Op[], _base?: number) => ({ version: ++version, applied: ops, patch: {} })),
  undo: vi.fn(async () => ({ version: ++version })),
  redo: vi.fn(async () => ({ version: ++version })),
  check: vi.fn(async (_units?: boolean) => ({ ok: true, diagnostics: {}, global: [] })),
  exprDeps: vi.fn(async (_expr: string, _component?: string) => ({ deps: [] as string[], unknown: [] as string[] })),
  functions: vi.fn(async () => []),
  run: vi.fn(async (_body: unknown) => ({ id: "r1" })),
  runs: vi.fn(async () => []),
  runInfo: vi.fn(async (_id: string): Promise<never> => { throw new Error("not set"); }),
  series: vi.fn(async (_id: string, _ids: string[]) => ({ time: [] as number[], series: {} })),
  deleteRun: vi.fn(async (_id: string) => ({ ok: true })),
  cancelRun: vi.fn(async (_id: string) => ({ status: "running" as const })),
  theme: vi.fn(async () => ({ theme: null })),
  exportUrl: (id: string, format: string, layout?: string) =>
    `/api/runs/${id}/export?format=${format}${layout ? `&layout=${layout}` : ""}&token=t`,
  filesInfo: vi.fn(async () => ({ workspace: "/home/u/.pysdstudio/uploads", limit: 100 * 2 ** 20,
    extensions: [".csv", ".itmx", ".jl", ".mdl", ".nc", ".stmx", ".studio.json", ".toml", ".xlsx", ".xmile", ".zip"] })),
  upload: vi.fn(async (_file: Blob, name: string, opts: { batch?: string; into?: "project" } = {}) =>
    ({ batch: opts.into ? null : (opts.batch ?? "0123456789abcdef"), folder: "/home/u/.pysdstudio/uploads/0123456789abcdef",
       files: [name], skipped: [] as string[] })),
  openUpload: vi.fn(async (_batch: string, _file?: string): Promise<never> => { throw new Error("not set"); }),
  projectZipUrl: () => "/api/project/export?token=t",
  exportXmile: vi.fn(async (_opts: { save?: boolean; path?: string } = {}) =>
    ({ name: "model.xmile", xmile: "<xmile/>", notes: [] as { severity: "warning" | "info"; message: string; variable?: string }[], warnings: 0 })),
  exportMtk: vi.fn(async (_opts: { save?: boolean; path?: string } = {}) =>
    ({ name: "model.jl", code: "# Model model\n" } as { name: string; code?: string; file?: string })),
  listDir: vi.fn(async (path?: string) => ({ path: path || "/home/u", entries: [] as { name: string; dir: boolean }[] })),
};

export const subscribe = vi.fn((_onEvent: unknown, _onOpen?: unknown) => ({ close: vi.fn() }));
