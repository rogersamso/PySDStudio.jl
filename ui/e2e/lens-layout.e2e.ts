// Journey: lenses are laid out by the two-phase layout (in a web worker): what drives a variable,
// its loops; no two symbols of a lens overlap. Takes the guide's lens picture (lens.png).
import { afterAll, afterEach, describe, expect, it } from "vitest";
import path from "node:path";
import type { Locator, Page } from "playwright";
import { closeBrowser, openApp, resetEngine, viewSettled } from "./helpers";

let page: Page;
afterEach(async () => { await page.context().close(); });
afterAll(async () => { await closeBrowser(); });

const shots = process.env.E2E_SHOTS ?? path.resolve("test-results");

/** The boxes of a lens's symbols, once they stop moving. */
async function lensBoxes(lens: Locator) {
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

const overlapping = (bs: { id: string; x: number; y: number; w: number; h: number }[]) => {
  const out: string[] = [];
  for (let i = 0; i < bs.length; i++) for (let j = i + 1; j < bs.length; j++) {
    const a = bs[i], b = bs[j];
    if (a.x + 1 < b.x + b.w && b.x + 1 < a.x + a.w && a.y + 1 < b.y + b.h && b.y + 1 < a.y + a.h) out.push(`${a.id}/${b.id}`);
  }
  return out;
};

describe("lens layout", () => {
  it("teacup: what drives the heat loss, nothing on top of anything", async () => {
    await resetEngine("teacup");
    page = await openApp();
    const valve = page.locator('.sf-map .react-flow__node[data-id="heat_loss_to_room"]');
    await valve.waitFor();
    await viewSettled(page);
    await valve.click();
    await page.getByRole("button", { name: /^Lenses/ }).click();
    await page.getByRole("button", { name: /What drives this/ }).click();
    const lens = page.getByRole("dialog", { name: "Lens" });
    const boxes = await lensBoxes(lens);
    expect(boxes.map((b) => b.id)).toContain("heat_loss_to_room");
    expect(overlapping(boxes)).toEqual([]);
    await page.waitForTimeout(400);
    await page.locator(".app-canvas").screenshot({ path: path.join(shots, "lens.png") });
  });

  it("workforce: what drives hiring and a loop through it, laid out without overlaps", async () => {
    await resetEngine("workforce-import");
    page = await openApp();
    const hiring = page.locator('.sf-map .react-flow__node[data-id="hiring"]');
    await hiring.waitFor();
    await viewSettled(page);
    await hiring.click();
    await page.getByRole("button", { name: /^Lenses/ }).click();
    await page.getByRole("button", { name: /What drives this/ }).click();
    const lens = page.getByRole("dialog", { name: "Lens" });
    expect(overlapping(await lensBoxes(lens))).toEqual([]);
    await page.getByRole("button", { name: /Loops through this/ }).click();
    await page.locator(".sf-loops li").first().click();
    expect(overlapping(await lensBoxes(lens))).toEqual([]);
  });
});
