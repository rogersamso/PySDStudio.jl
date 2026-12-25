// Shared by the end-to-end tests: one browser per file, a fresh page per test, the engine reset
// to a fixture before each journey.
import { chromium, type Browser, type BrowserContextOptions, type Locator, type Page } from "playwright";
import path from "node:path";
import { expect, inject } from "vitest";

export const env = () => inject("e2e");

let browser: Browser | null = null;

/** The pages opened in the current test (e2e/setup.ts keeps a picture of them when it fails). */
export const openPages = new Set<Page>();
/** Each page's console messages (kept with the pictures of a failed journey). */
export const consoleOf = new WeakMap<Page, string[]>();

export async function openApp(options: BrowserContextOptions = {}): Promise<Page> {
  // pages of later contexts count as background windows on some machines (CI): Chromium then stops
  // their animation frames, React Flow never measures the nodes and they stay hidden
  browser ??= await chromium.launch({
    args: ["--disable-renderer-backgrounding", "--disable-backgrounding-occluded-windows", "--disable-background-timer-throttling"],
  });
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 }, ...options });
  const page = await ctx.newPage();
  openPages.add(page);
  const log: string[] = [];
  consoleOf.set(page, log);
  page.on("console", (m) => { if (log.length < 200) log.push(`${m.type()}: ${m.text()}`); });
  // E2E_CPU_THROTTLE=6: a CPU that many times slower (CI machines are slower than a desktop)
  const slow = Number(process.env.E2E_CPU_THROTTLE ?? 0);
  if (slow > 1) await (await ctx.newCDPSession(page)).send("Emulation.setCPUThrottlingRate", { rate: slow });
  page.on("pageerror", (e) => { throw e; });
  await page.goto(env().app);
  await page.getByRole("toolbar", { name: "Main toolbar" }).waitFor();
  await viewSettled(page);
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

/** Wait until the map's view stops moving (it fits the model, then again once regions are measured),
 *  so that a point taken from a node's box is still on the node when the test uses it. */
export async function viewSettled(page: Page, quiet = 400, max = 3000) {
  const t0 = Date.now();
  let last = "", since = Date.now();
  while (Date.now() - t0 < max) {
    const now = await page.evaluate(() => document.querySelector(".react-flow__viewport")?.getAttribute("style") ?? "");
    if (now !== last) { last = now; since = Date.now(); }
    else if (Date.now() - since >= quiet) return;
    await page.waitForTimeout(50);
  }
}

/** Type a folder into a file dialog's Folder field and go there. Waits for the dialog's first
 *  listing (it writes the starting folder into the field: arriving in the middle of a fill it
 *  would leave both paths in the field), then checks the field holds exactly `dir`. */
export async function goToFolder(scope: Page | Locator, dir: string) {
  const folder = scope.getByLabel("Folder", { exact: true });
  await expect.poll(() => folder.inputValue()).not.toBe("");
  await expect.poll(async () => { await folder.fill(dir); return folder.inputValue(); }).toBe(dir);
  await folder.press("Enter");
}
