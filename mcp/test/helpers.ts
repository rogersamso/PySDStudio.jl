import { spawn, type ChildProcess } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { Engine } from "../src/engine.js";
import { createServer } from "../src/tools.js";

const here = path.dirname(fileURLToPath(import.meta.url));
export const MOCK = path.resolve(here, "../../ui/mock/engine.mjs");

/** Start the mock engine on `port` (0: any free port); resolves with its URL once it listens.
 *  Kill with stopMock (by PID). */
export async function startMock(port = 0): Promise<{ child: ChildProcess; url: string }> {
  const child = spawn(process.execPath, [MOCK], { env: { ...process.env, PORT: String(port), MOCK_RUN_MS: "60" }, stdio: ["ignore", "pipe", "pipe"] });
  const url = await new Promise<string>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error("mock engine did not start")), 5000);
    child.stdout!.on("data", (d) => {
      const m = /mock engine on (http:\/\/\S+)/.exec(String(d));
      if (m) { clearTimeout(t); resolve(m[1]); }
    });
    child.on("exit", (code) => reject(new Error(`mock engine exited ${code}`)));
  });
  return { child, url };
}

export function stopMock(child: ChildProcess | undefined) {
  if (child?.pid) process.kill(child.pid, "SIGTERM");
}

export async function connectClient(url: string) {
  const server = createServer(new Engine({ url, token: "test" }), { pollMs: 20 });
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test", version: "0" });
  await Promise.all([server.connect(a), client.connect(b)]);
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const r = await client.callTool({ name, arguments: args });
    const content = r.content as { type: string; text: string }[];
    return { text: content.map((c) => c.text).join("\n"), isError: !!r.isError };
  };
  return { client, call, close: () => client.close() };
}
