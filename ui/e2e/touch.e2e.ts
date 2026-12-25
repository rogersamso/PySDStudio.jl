// Touch screen smoke test (a tablet: hasTouch, coarse pointer): toolbar labels under the icons,
// a tap selects, a long-press opens a node's menu, the side panel starts collapsed on a narrow screen.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Page } from "playwright";
import { closeBrowser, openApp, resetEngine } from "./helpers";

let page: Page;
beforeAll(async () => {
  await resetEngine("teacup");
  page = await openApp({ viewport: { width: 1180, height: 820 }, hasTouch: true, isMobile: true });
});
afterAll(async () => { await page?.context().close(); await closeBrowser(); });

describe("touch", () => {
  it("shows short labels on the toolbar buttons, at least 44 px tall", async () => {
    const label = page.locator(".tb-btn .tb-touch", { hasText: "Stock" });
    expect(await label.isVisible()).toBe(true);
    const h = (await page.getByTitle("Stock (S)").boundingBox())!.height;
    expect(h).toBeGreaterThanOrEqual(44);
  });

  it("starts with the side panel collapsed on a narrow touch screen", async () => {
    expect(await page.locator(".app").getAttribute("class")).toContain("side-hidden");
  });

  it("a tap selects a variable; a long-press opens its menu", async () => {
    const node = page.locator('.react-flow__node[data-id="room_temperature"]');
    await node.waitFor();
    const b = (await node.boundingBox())!;
    await page.touchscreen.tap(b.x + b.width / 2, b.y + b.height / 2);
    await expect.poll(() => node.getAttribute("class")).toContain("selected");
    // long-press: a finger resting on the node (pointer events as a touch screen sends them)
    await node.dispatchEvent("pointerdown", { pointerType: "touch", pointerId: 7, isPrimary: true, clientX: b.x + b.width / 2, clientY: b.y + b.height / 2, bubbles: true });
    const menu = page.getByRole("menu", { name: "room temperature" });
    await menu.waitFor({ timeout: 3000 });
    await page.dispatchEvent("body", "pointerup", { pointerType: "touch", pointerId: 7, bubbles: true });
    expect(await menu.getByRole("menuitem").allInnerTexts()).toContain("Rename");
    await page.keyboard.press("Escape");
  });

  it("the overview map stays away while the model fits, is small when zoomed in, and can be switched off", async () => {
    const mini = page.locator(".react-flow__minimap");
    await page.getByTitle("fit view").click();
    await expect.poll(() => mini.count()).toBe(0);
    for (let i = 0; i < 4; i++) await page.getByTitle("zoom in").click();
    await mini.waitFor();
    const m = (await mini.boundingBox())!, map = (await page.locator(".sf-map").boundingBox())!;
    expect(m.width * m.height).toBeLessThan(0.03 * map.width * map.height);
    await page.getByTitle("Hide the overview map").click();
    await expect.poll(() => mini.count()).toBe(0);
    await page.getByTitle("Show the overview map").click();
    await mini.waitFor();
  });

  it("in portrait the page keeps the screen's width: the toolbar scrolls, nothing is zoomed out", async () => {
    const tall = await openApp({ viewport: { width: 800, height: 1280 }, hasTouch: true, isMobile: true });
    try {
      await tall.locator('.react-flow__node[data-id="room_temperature"]').waitFor();
      const m = await tall.evaluate(() => ({ w: innerWidth, h: document.querySelector(".app")!.getBoundingClientRect().height,
        bar: document.querySelector(".toolbar")!.scrollWidth }));
      expect(m.w).toBe(800);
      expect(m.h).toBe(1280);
      expect(m.bar).toBeGreaterThan(800);                       // more buttons than fit: they scroll
      // Run stays on screen, pinned to the toolbar's right edge, before and after scrolling the toolbar
      const run = tall.locator(".tb-run [data-testid=run-button]");
      const inSight = async () => { const r = (await run.boundingBox())!; return r.x >= 0 && r.x + r.width <= 800; };
      expect(await inSight()).toBe(true);
      await tall.locator(".toolbar").evaluate((e) => { e.scrollLeft = e.scrollWidth; });
      expect(await inSight()).toBe(true);
      await tall.locator(".toolbar").evaluate((e) => { e.scrollLeft = 0; });
      // the time cursor stays clear of the buttons at the bottom left
      await tall.getByTestId("run-button").last().tap();
      const bar = tall.locator(".sf-timebar");
      await bar.waitFor();
      const t = (await bar.boundingBox())!, b = (await tall.getByRole("button", { name: "Tidy overlaps" }).boundingBox())!;
      expect(t.y + t.height <= b.y || t.x >= b.x + b.width).toBe(true);
    } finally { await tall.context().close(); }
  });
});
