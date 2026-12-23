// HTTP client for the PySDStudio engine (docs/src/dev/design.md §5).
// Connection: PYSDSTUDIO_URL + PYSDSTUDIO_TOKEN, else ~/.pysdstudio/server.json {url, token, pid}.
// Resolved on every request, so a restarted engine (new port/token) is picked up.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const START_HINT = "start it with `julia -e 'using PySDStudio; studio()'` (it writes ~/.pysdstudio/server.json)";

export class EngineError extends Error {
  status: number;
  details?: unknown;
  constructor(message: string, status: number, details?: unknown) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

export interface Connection { url: string; token: string }

function pidAlive(pid: unknown): boolean {
  if (typeof pid !== "number") return true;          // unknown: try anyway
  try { process.kill(pid, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code === "EPERM"; }
}

/** Where to find the engine. Throws EngineError (status 0) with a start hint if nothing is configured. */
export function resolveConnection(env: NodeJS.ProcessEnv = process.env): Connection {
  if (env.PYSDSTUDIO_URL) return { url: env.PYSDSTUDIO_URL.replace(/\/+$/, ""), token: env.PYSDSTUDIO_TOKEN ?? "" };
  const file = env.PYSDSTUDIO_SERVER_FILE ?? path.join(os.homedir(), ".pysdstudio", "server.json");
  let info: { url?: string; token?: string; pid?: number };
  try {
    info = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    throw new EngineError(`PySDStudio is not running (no ${file}): ${START_HINT}.`, 0);
  }
  if (!info.url) throw new EngineError(`${file} has no url: restart PySDStudio (${START_HINT}).`, 0);
  if (!pidAlive(info.pid)) {
    throw new EngineError(`PySDStudio is not running (process ${info.pid} from ${file} is gone): ${START_HINT}.`, 0);
  }
  return { url: info.url.replace(/\/+$/, ""), token: info.token ?? "" };
}

export class Engine {
  constructor(private connection?: Connection | (() => Connection)) {}

  private conn(): Connection {
    if (!this.connection) return resolveConnection();
    return typeof this.connection === "function" ? this.connection() : this.connection;
  }

  async request<T>(method: string, p: string, body?: unknown): Promise<T> {
    const { url, token } = this.conn();
    let res: Response;
    try {
      res = await fetch(url + p, {
        method,
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}`, "X-Client": "mcp" },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch (e) {
      throw new EngineError(`Cannot reach PySDStudio at ${url} (${(e as Error).cause ?? (e as Error).message}): is it running? ${START_HINT}.`, 0);
    }
    const text = await res.text();
    let data: unknown = null;
    try { data = text ? JSON.parse(text) : null; } catch { data = text; }
    if (!res.ok) {
      const d = data as { error?: string; details?: unknown } | string | null;
      const msg = typeof d === "object" && d?.error ? d.error : typeof d === "string" && d ? d : res.statusText;
      if (res.status === 401 || res.status === 403) {
        throw new EngineError(`PySDStudio refused the token (${res.status}): restart the MCP server or check PYSDSTUDIO_TOKEN / ~/.pysdstudio/server.json. ${msg}`, res.status);
      }
      throw new EngineError(msg, res.status, typeof d === "object" ? d?.details : undefined);
    }
    return data as T;
  }

  get<T>(p: string) { return this.request<T>("GET", p); }
  post<T>(p: string, body: unknown = {}) { return this.request<T>("POST", p, body); }
  del<T>(p: string) { return this.request<T>("DELETE", p); }
}
