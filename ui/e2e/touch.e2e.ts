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
  });
});
