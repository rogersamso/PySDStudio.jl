// Shared by the end-to-end tests: one browser per file, a fresh page per test, the engine reset
// to a fixture before each journey.
import { chromium, type Browser, type BrowserContextOptions, type Page } from "playwright";
import path from "node:path";
import { inject } from "vitest";

export const env = () => inject("e2e");

let browser: Browser | null = null;

/** The pages opened in the current test (e2e/setup.ts keeps a picture of them when it fails). */
export const openPages = new Set<Page>();

export async function openApp(options: BrowserContextOptions = {}): Promise<Page> {
  // pages of later contexts count as background windows on some machines (CI): Chromium then stops
  // their animation frames, React Flow never measures the nodes and they stay hidden
  browser ??= await chromium.launch({
    args: ["--disable-renderer-backgrounding", "--disable-backgrounding-occluded-windows", "--disable-background-timer-throttling"],
  });
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 }, ...options });
  const page = await ctx.newPage();
  openPages.add(page);
  page.on("pageerror", (e) => { throw e; });
  await page.goto(env().app);
  await page.getByRole("toolbar", { name: "Main toolbar" }).waitFor();
  return page;
}

export async function closeBrowser() {
  await browser?.close();
  browser = null;
}

/** Put the engine back on a fixture project (e.g. "teacup"). */
export async function resetEngine(fixture = "teacup") {
  const r = await fetch(`${env().engine}/api/project/open`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ path: path.join(env().fixtures, `${fixture}.project.json`) }),
  });
  if (!r.ok) throw new Error(`reset failed: ${r.status}`);
}

/** The engine's current project (straight from the mock). */
export async function engineProject() {
  return (await fetch(`${env().engine}/api/project`)).json();
}
