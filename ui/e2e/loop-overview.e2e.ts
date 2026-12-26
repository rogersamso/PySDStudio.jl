// Journeys: a loop lens drawn as a circle with its polarity in the middle (and the other loops
// through its variable on request); the module overview arranged by the links between modules,
// bundled links at intermediate zoom, and Auto layout → Module overview. Takes the guide's pictures
// loop-lens.png, loop-lens-others.png, modules-overview.png (the guide's modules-far.png),
// modules-open.png and modules-bundles.png.
import { afterAll, afterEach, describe, expect, it } from "vitest";
import path from "node:path";
import type { Locator, Page } from "playwright";
import type { Project } from "../src/doc/types";
import { closeBrowser, engineProject, env, openApp, resetEngine, viewSettled } from "./helpers";

let page: Page;
afterEach(async () => { await page.context().close(); });
afterAll(async () => { await closeBrowser(); });

const shots = process.env.E2E_SHOTS ?? path.resolve("test-results");

interface Box { id: string; x: number; y: number; w: number; h: number }

/** The boxes of a lens's symbols, once they stop moving. */
async function lensBoxes(lens: Locator): Promise<Box[]> {
  const nodes = lens.locator(".react-flow__node");
  await expect.poll(() => nodes.count(), { timeout: 15_000 }).toBeGreaterThan(2);
  let last = "";
  for (let i = 0; i < 30; i++) {
    const now = JSON.stringify(await nodes.evaluateAll((els) => els.map((e) => e.getBoundingClientRect()).map((r) => [Math.round(r.x), Math.round(r.y)])));
    if (now === last) break;
    last = now;
    await page.waitForTimeout(150);
  }
  return nodes.evaluateAll((els) => els.map((e) => {
    const r = e.getBoundingClientRect();
    return { id: e.getAttribute("data-id") ?? "", x: r.x, y: r.y, w: r.width, h: r.height };
  }));
}

const overlapping = (bs: Box[]) => {
  const out: string[] = [];
  for (let i = 0; i < bs.length; i++) for (let j = i + 1; j < bs.length; j++) {
    const a = bs[i], b = bs[j];
    if (a.x + 1 < b.x + b.w && b.x + 1 < a.x + a.w && a.y + 1 < b.y + b.h && b.y + 1 < a.y + a.h) out.push(`${a.id}/${b.id}`);
  }
  return out;
};

const zoomOf = (p: Page) => p.evaluate(() => Number(/scale\(([\d.]+)\)/.exec((document.querySelector(".sf-map .react-flow__viewport") as HTMLElement).style.transform)?.[1]));

describe("loop lens", () => {
  it("workforce: a loop through hiring drawn round its polarity mark; the other loops on request", async () => {
    await resetEngine("workforce-import");
    page = await openApp();
    const hiring = page.locator('.sf-map .react-flow__node[data-id="hiring"]');
    await hiring.waitFor();
    await viewSettled(page);
    await hiring.click();
    await page.getByRole("button", { name: /^Lenses/ }).click();
    await page.getByRole("button", { name: /Loops through this/ }).click();
    await page.locator(".sf-loops li").first().click();
    const lens = page.getByRole("dialog", { name: "Lens" });
    const boxes = await lensBoxes(lens);
    expect(overlapping(boxes)).toEqual([]);
    // round, not a row: about as tall as wide
    const x0 = Math.min(...boxes.map((b) => b.x)), x1 = Math.max(...boxes.map((b) => b.x + b.w));
    const y0 = Math.min(...boxes.map((b) => b.y)), y1 = Math.max(...boxes.map((b) => b.y + b.h));
    expect(Math.max(x1 - x0, y1 - y0) / Math.min(x1 - x0, y1 - y0)).toBeLessThan(2.2);
    // the mark: R or B in the middle of the circle
    const mark = lens.locator(".sf-loop-mark");
    await mark.waitFor();
    expect(await mark.locator("text").textContent()).toMatch(/^[RB]$/);
    const m = (await mark.boundingBox())!;
    const cx = m.x + m.width / 2, cy = m.y + m.height / 2;
    expect(cx).toBeGreaterThan(x0); expect(cx).toBeLessThan(x1);
    expect(cy).toBeGreaterThan(y0); expect(cy).toBeLessThan(y1);
    expect(boxes.filter((b) => cx > b.x && cx < b.x + b.w && cy > b.y && cy < b.y + b.h)).toEqual([]);
    await page.waitForTimeout(400);
    await page.locator(".app-canvas").screenshot({ path: path.join(shots, "loop-lens.png") });

    // the other loops through hiring, round the selected one
    const n = boxes.length;
    await lens.getByLabel(/Other loops through hiring/).check();
    await expect.poll(async () => (await lensBoxes(lens)).length, { timeout: 15_000 }).toBeGreaterThan(n);
    expect(overlapping(await lensBoxes(lens))).toEqual([]);
    await expect.poll(() => lens.locator(".sf-loop-mark").count()).toBe(1);
    await page.waitForTimeout(400);
    await page.locator(".app-canvas").screenshot({ path: path.join(shots, "loop-lens-others.png") });
  });
});

describe("module overview", () => {
  it("modules-2000 opened without positions: modules arranged by their links, bundles at intermediate zoom", async () => {
    await resetEngine("modules-2000");
    page = await openApp();
    await expect.poll(async () => Object.keys(((await engineProject()) as Project).layout.regions).length, { timeout: 60_000 }).toBeGreaterThan(100);
    await viewSettled(page, 600, 8000);
    // zoomed out: the top modules as cards, one link per pair of cards
    await page.getByTitle("fit view").click();
    await viewSettled(page, 600, 6000);
    await expect.poll(() => page.locator(".sf-map .sf-region-node.collapsed").count(), { timeout: 15_000 }).toBeGreaterThanOrEqual(5);
    const pairs = await page.locator(".sf-map .react-flow__edge").evaluateAll((els) => els.map((e) => e.getAttribute("data-id") ?? "").filter((id) => id.startsWith("agg:")));
    expect(pairs.length).toBeGreaterThan(0);
    const unordered = pairs.map((id) => id.slice(4).split("->").sort().join(" "));
    expect(new Set(unordered).size).toBe(unordered.length);
    // the cards don't overlap
    const cards = await page.locator(".sf-map .sf-region-node.collapsed").evaluateAll((els) => els.map((e) => { const r = e.getBoundingClientRect(); return { id: e.textContent ?? "", x: r.x, y: r.y, w: r.width, h: r.height }; }));
    expect(overlapping(cards)).toEqual([]);
    await page.waitForTimeout(400);
    await page.locator(".app-canvas").screenshot({ path: path.join(shots, "modules-overview.png") });

    // zoom in to the intermediate zoom: variables drawn, the links between modules bundled
    for (let i = 0; i < 40 && (await zoomOf(page)) < 0.47; i++) { await page.getByTitle("zoom in").click(); await page.waitForTimeout(60); }
    for (let i = 0; i < 10 && (await zoomOf(page)) >= 0.7; i++) { await page.getByTitle("zoom out").click(); await page.waitForTimeout(60); }
    const z = await zoomOf(page);
    expect(z).toBeGreaterThanOrEqual(0.45);
    expect(z).toBeLessThan(0.7);
    await expect.poll(() => page.locator(".sf-map .sf-agg.bundle").count(), { timeout: 15_000 }).toBeGreaterThan(0);
    expect(await page.locator(".sf-map .sf-link.cross").count()).toBe(0);
    // zoomed in further: the links one by one again
    for (let i = 0; i < 5 && (await zoomOf(page)) < 0.75; i++) { await page.getByTitle("zoom in").click(); await page.waitForTimeout(60); }
    await expect.poll(() => page.locator(".sf-map .sf-agg.bundle").count(), { timeout: 15_000 }).toBe(0);
  });

  it("bundles drawn at intermediate zoom (the guide's picture)", async () => {
    await resetEngine("modules-2000");
    page = await openApp();
    await expect.poll(async () => Object.keys(((await engineProject()) as Project).layout.regions).length, { timeout: 60_000 }).toBeGreaterThan(100);
    await viewSettled(page, 600, 8000);
    // fly to the Energy module, then out to the intermediate zoom
    await page.locator('.sf-map .react-flow__node[data-id="region:group:Energy"]').dblclick({ force: true });
    await viewSettled(page, 600, 6000);
    for (let i = 0; i < 40 && (await zoomOf(page)) < 0.47; i++) { await page.getByTitle("zoom in").click(); await page.waitForTimeout(60); }
    // then out in small wheel steps to just above 45 %, where most of the module shows
    const map = (await page.locator(".sf-map").boundingBox())!;
    await page.mouse.move(map.x + map.width / 2, map.y + map.height / 2);
    for (let i = 0; i < 40 && (await zoomOf(page)) > 0.48; i++) { await page.mouse.wheel(0, 15); await page.waitForTimeout(80); }
    expect(await zoomOf(page)).toBeGreaterThanOrEqual(0.45);
    await expect.poll(() => page.locator(".sf-map .sf-agg.bundle").count(), { timeout: 15_000 }).toBeGreaterThan(0);
    await page.waitForTimeout(600);
    await page.locator(".app-canvas").screenshot({ path: path.join(shots, "modules-bundles.png") });
  });

  it("a submodule opens into its components as cards (the guide's picture)", async () => {
    await resetEngine("modules-2000");
    page = await openApp();
    await expect.poll(async () => Object.keys(((await engineProject()) as Project).layout.regions).length, { timeout: 60_000 }).toBeGreaterThan(100);
    await viewSettled(page, 600, 8000);
    // zoom straight to the submodule Carbon cycle (inside Climate)
    await page.locator('.sf-map .react-flow__node[data-id="region:group:Climate"]').dblclick({ force: true });
    await viewSettled(page, 600, 6000);
    await page.locator('.sf-map .react-flow__node[data-id="region:group:Climate/Carbon cycle"]').dblclick({ force: true });
    await viewSettled(page, 600, 6000);
    // its four components as cards, side by side, none over another
    const cards = page.locator(".sf-map .sf-region-node.collapsed", { hasText: /carbon.cycle/i });
    await expect.poll(() => cards.count(), { timeout: 15_000 }).toBeGreaterThanOrEqual(4);
    const boxes = await cards.evaluateAll((els) => els.map((e) => { const r = e.getBoundingClientRect(); return { id: e.textContent ?? "", x: r.x, y: r.y, w: r.width, h: r.height }; }));
    expect(overlapping(boxes)).toEqual([]);
    // the overview map off: it would hide a card
    const toggle = page.locator(".sf-minimap-toggle");
    if ((await toggle.getAttribute("aria-pressed")) === "true") await toggle.click();
    await page.waitForTimeout(600);
    await page.locator(".app-canvas").screenshot({ path: path.join(shots, "modules-open.png") });
  });

  it("a saved layout stays; Auto layout → Module overview arranges the regions, one undoable step", async () => {
    await resetEngine("components");
    page = await openApp();
    const placed = (q: Project) => Object.keys(q.layout.regions).length === 4 && q.doc.variables.every((v) => q.layout.nodes[v.id]);
    await expect.poll(async () => placed((await engineProject()) as Project), { timeout: 30_000 }).toBe(true);
    // opened again: nothing moves by itself
    const saved = ((await engineProject()) as Project).layout.regions;
    await page.context().close();
    page = await openApp();
    await page.locator('.sf-map .react-flow__node[data-id="region:factory"]').waitFor();
    await page.waitForTimeout(1500);
    expect(((await engineProject()) as Project).layout.regions).toEqual(saved);
    // swap the factory and the retailer (inside their module), then ask for the overview
    const p = (await engineProject()) as Project;
    const f = p.layout.regions.factory, r = p.layout.regions.retailer;
    const swapped = { factory: { ...f, x: r.x, y: r.y }, retailer: { ...r, x: f.x, y: f.y } };
    await fetch(`${env().engine}/api/ops`, {
      method: "POST", headers: { "Content-Type": "application/json", "X-Client": "mcp" },
      body: JSON.stringify({ ops: [{ op: "layout", set: { regions: swapped } }] }),
    });
    await expect.poll(async () => ((await engineProject()) as Project).layout.regions.factory.x).toBe(r.x);
    await page.waitForTimeout(800);
    const before = ((await engineProject()) as Project).layout;
    await page.getByRole("button", { name: "Auto layout" }).click();
    await page.getByRole("menuitem", { name: /Module overview/ }).click();
    await page.getByText(/Arranged 3 regions by their links/).waitFor();
    const after = ((await engineProject()) as Project).layout;
    expect(after.regions).not.toEqual(before.regions);
    // a region keeps its size, its variables move with it
    expect(after.regions.factory.w).toBe(before.regions.factory.w);
    const dx = after.regions.factory.x - before.regions.factory.x, dy = after.regions.factory.y - before.regions.factory.y;
    const fvs = p.doc.variables.filter((v) => v.component === "factory");
    expect(fvs.length).toBeGreaterThan(3);
    for (const v of fvs) expect([after.nodes[v.id].x - before.nodes[v.id].x, after.nodes[v.id].y - before.nodes[v.id].y]).toEqual([dx, dy]);
    // Ctrl+Z puts it back
    await page.locator(".sf-map .react-flow__pane").click({ position: { x: 5, y: 300 } });
    await page.keyboard.press("Control+z");
    await expect.poll(async () => ((await engineProject()) as Project).layout.regions.factory.x).toBe(before.regions.factory.x);
  });
});
