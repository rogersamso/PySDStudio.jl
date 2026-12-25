// Journey: automatic layout. A model without positions is laid out by itself (two phases, in web
// workers) and stays clean; "Auto layout" of the whole map is one undoable step; a variable added
// without a position (as an AI assistant adds one) is placed next to its neighbours, nothing else
// moves, and the model stays clean.
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import path from "node:path";
import type { Page } from "playwright";
import type { Project, Variable } from "../src/doc/types";
import { layoutMetrics } from "../src/canvas/layoutMetrics";
import { countOverlaps, overlapBoxes } from "../src/canvas/tidyOverlaps";
import { closeBrowser, engineProject, env, openApp, resetEngine, viewSettled } from "./helpers";

let page: Page;
afterEach(async () => { await page.context().close(); });
afterAll(async () => { await closeBrowser(); });

const shots = process.env.E2E_SHOTS ?? path.resolve("test-results");
const varsOf = (p: Project) => new Map(p.doc.variables.map((v) => [v.id, v] as [string, Variable]));
const overlaps = (p: Project) => countOverlaps(overlapBoxes(p, varsOf(p), { all: true }));
const placedAll = (p: Project) => p.doc.variables.every((v) => p.layout.nodes[v.id]);

async function ops(body: unknown) {
  const r = await fetch(`${env().engine}/api/ops`, { method: "POST", headers: { "Content-Type": "application/json", "X-Client": "mcp" }, body: JSON.stringify(body) });
  if (!r.ok) throw new Error(`ops failed: ${r.status}`);
}

describe("auto layout", () => {
  beforeEach(async () => { await resetEngine("components"); page = await openApp(); });

  it("a model without positions is laid out by itself: no overlaps, stocks level, still clean", async () => {
    await expect.poll(async () => placedAll(await engineProject()), { timeout: 30_000 }).toBe(true);
    const p = (await engineProject()) as Project;
    expect(p.dirty).toBe(false);
    expect(overlaps(p)).toBe(0);
    const vars = varsOf(p);
    for (const c of p.doc.components) {
      const ids = p.doc.variables.filter((v) => v.component === c.id).map((v) => v.id);
      const m = layoutMetrics(vars, ids, (id) => p.layout.nodes[id] ?? p.layout.clouds[id.replace(/^cloud:/, "")]);
      expect(m.aligned).toBe(m.chains);
    }
    // zoom in to the variables: in each component the stock and its flows in a row, the rest around them
    await page.locator('.react-flow__node[data-id="region:factory"]').dblclick({ force: true });
    await page.locator('.react-flow__node[data-id="factory.production"]').waitFor();
    await page.keyboard.press("Escape");                  // (the double click may land on a name: no renaming)
    await page.locator(".sf-map .react-flow__pane").click({ position: { x: 5, y: 300 } });
    await page.waitForTimeout(800);
    await page.locator(".app-canvas").screenshot({ path: path.join(shots, "auto-layout-new-model.png") });
  });
});

describe("auto layout on request", () => {
  beforeEach(async () => { await resetEngine("workforce-import"); page = await openApp(); });

  it("Whole map: one undoable step, every variable laid out again", async () => {
    await page.locator('.react-flow__node[data-id="rookies"]').waitFor();
    await page.waitForTimeout(600);
    const before = (await engineProject()) as Project;
    await page.locator(".app-canvas").screenshot({ path: path.join(shots, "auto-layout-before.png") });
    await page.getByRole("button", { name: "Auto layout" }).click();
    await page.getByRole("menuitem", { name: "Whole map" }).click();
    await page.getByRole("status").filter({ hasText: /Laid out 25 variables/ }).waitFor({ timeout: 30_000 });
    const after = (await engineProject()) as Project;
    expect(after.dirty).toBe(true);
    expect(overlaps(after)).toBe(0);
    expect(after.layout.nodes.experts.y).toBe(after.layout.nodes.rookies.y);       // the chain is level
    await page.getByRole("button", { name: "Fit View" }).click();
    await page.waitForTimeout(600);
    const hide = await page.addStyleTag({ content: ".sf-map-hint { display: none }" });
    await page.locator(".app-canvas").screenshot({ path: path.join(shots, "auto-layout-after.png") });
    await hide.evaluate((el) => (el as Element).remove());
    // one step back
    await page.locator(".sf-map .react-flow__pane").click({ position: { x: 5, y: 5 } });
    await page.keyboard.press("ControlOrMeta+z");
    await expect.poll(async () => ((await engineProject()) as Project).layout.nodes.rookies).toEqual(before.layout.nodes.rookies);
  });

  it("a variable added without a position goes next to its neighbours; nothing else moves", async () => {
    await page.locator('.react-flow__node[data-id="rookies"]').waitFor();
    await page.waitForTimeout(600);
    const before = (await engineProject()) as Project;
    await ops({ ops: [{ op: "addVariable", variable: { id: "hiring_delay", name: "hiring_delay", component: before.doc.components[0].id,
      kind: "auxiliary", dims: [], unit: "", equation: "maturation_time * 2" } }] });
    await expect.poll(async () => !!((await engineProject()) as Project).layout.nodes.hiring_delay, { timeout: 20_000 }).toBe(true);
    const after = (await engineProject()) as Project;
    for (const [id, q] of Object.entries(before.layout.nodes)) expect(after.layout.nodes[id]).toEqual(q);
    const q = after.layout.nodes.hiring_delay, m = after.layout.nodes.maturation_time;
    expect(Math.hypot(q.x - m.x, q.y - m.y)).toBeLessThan(250);
    // the new box overlaps nothing (the imported sketch's own overlaps aside)
    const boxes = overlapBoxes(after, varsOf(after), { all: true });
    const mine = boxes.find((b) => b.id === "hiring_delay")!;
    for (const b of boxes) if (b !== mine && b.group === mine.group) {
      expect(Math.abs(b.x - mine.x) * 2 >= b.w + mine.w || Math.abs(b.y - mine.y) * 2 >= b.h + mine.h).toBe(true);
    }
  });
});

describe("a small model on a small screen", () => {
  beforeEach(async () => { await resetEngine("workforce-import"); page = await openApp({ viewport: { width: 1093, height: 614 } }); });

  it("opens with its variables drawn, never as a lone card (a laptop at 125 %)", async () => {
    await page.locator('.react-flow__node[data-id="rookies"]').waitFor();
    // laid out again, the model is taller than the map can show at the zoom that draws variables
    await page.getByRole("button", { name: "Auto layout" }).click();
    await page.getByRole("menuitem", { name: "Whole map" }).click();
    await page.getByRole("status").filter({ hasText: /Laid out 25 variables/ }).waitFor({ timeout: 30_000 });
    await page.reload();
    await page.getByRole("toolbar", { name: "Main toolbar" }).waitFor();
    await viewSettled(page);
    const zoom = await page.evaluate(() => Number(/scale\(([\d.]+)\)/.exec((document.querySelector(".react-flow__viewport") as HTMLElement).style.transform)?.[1]));
    expect(zoom).toBeGreaterThanOrEqual(0.45);
    expect(await page.locator(".sf-island-card").count()).toBe(0);
    await page.locator('.react-flow__node[data-id="hiring"]').waitFor();
    await page.locator(".app-canvas").screenshot({ path: path.join(shots, "small-screen-open.png") });
  });
});
