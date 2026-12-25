// Journey: copy, cut, paste and duplicate on the map, with the keyboard, the toolbar and the touch menu;
// a paste into another model (a new one, in a second tab) through the system clipboard.
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import type { Page } from "playwright";
import { closeBrowser, engineProject, env, openApp, resetEngine } from "./helpers";

let page: Page;
const shots = process.env.E2E_SHOTS ?? path.resolve("test-results");
type V = { id: string; kind: string; equation?: string; value?: string; outflows?: string[] };
const variable = async (id: string): Promise<V | undefined> => (await engineProject()).doc.variables.find((v: V) => v.id === id);
const ids = async (): Promise<string[]> => (await engineProject()).doc.variables.map((v: V) => v.id);
const node = (p: Page, id: string) => p.locator(`.react-flow__node[data-id="${id}"]`);

/** Open the app with the clipboard allowed (the dev server is http://127.0.0.1: a secure context). */
async function openWithClipboard(options = {}) {
  const p = await openApp(options);
  await p.context().grantPermissions(["clipboard-read", "clipboard-write"], { origin: env().app.replace(/\/$/, "") });
  return p;
}

async function selectNode(p: Page, id: string, add = false) {
  await node(p, id).waitFor();
  await node(p, id).click({ modifiers: add ? ["ControlOrMeta"] : [] });
  await expect.poll(() => node(p, id).getAttribute("class")).toContain("selected");
}

beforeEach(async () => { await resetEngine("teacup"); });
afterEach(async () => { await page?.context().close(); });
afterAll(async () => { await closeBrowser(); });

describe("copy and paste", () => {
  it("Ctrl+C / Ctrl+V within a model: renamed copies at the pointer, selected; Ctrl+Z takes them back", async () => {
    page = await openWithClipboard();
    await selectNode(page, "heat_loss_to_room");
    await selectNode(page, "characteristic_time", true);
    await page.keyboard.press("ControlOrMeta+c");
    // the system clipboard holds the fragment as text
    const text = await page.evaluate(() => navigator.clipboard.readText());
    expect(JSON.parse(text).format).toBe("pysdstudio-fragment/1");
    const pane = (await page.locator(".sf-map .react-flow__pane").boundingBox())!;
    await page.mouse.move(pane.x + pane.width * 0.5, pane.y + pane.height * 0.8);
    await page.keyboard.press("ControlOrMeta+v");
    await expect.poll(ids).toContain("heat_loss_to_room_2");
    expect((await variable("heat_loss_to_room_2"))!.equation).toBe("(teacup_temperature - room_temperature) / characteristic_time_2");
    await node(page, "heat_loss_to_room_2").waitFor();
    await expect.poll(() => node(page, "characteristic_time_2").getAttribute("class")).toContain("selected");
    // the flow's stock stayed behind: clouds at both ends
    await node(page, "cloud:heat_loss_to_room_2:source").waitFor();
    await page.locator(".sf-map-hint", { hasText: "Pasted 2 variables" }).waitFor();
    // pasted again at the same spot: next names, stepped aside
    await page.keyboard.press("ControlOrMeta+v");
    await expect.poll(ids).toContain("heat_loss_to_room_3");
    const L = (await engineProject()).layout.nodes;
    expect(L.characteristic_time_3.x - L.characteristic_time_2.x).toBe(30);
    fs.mkdirSync(shots, { recursive: true });
    await page.locator(".app-canvas").screenshot({ path: path.join(shots, "copy-paste.png") });
    // one undo step per paste
    await page.keyboard.press("ControlOrMeta+z");
    await expect.poll(ids).not.toContain("heat_loss_to_room_3");
    expect(await ids()).toContain("heat_loss_to_room_2");
  });

  it("Ctrl+X cuts (Ctrl+Z restores), Ctrl+D duplicates next to the original", async () => {
    page = await openWithClipboard();
    await selectNode(page, "cooling_effect");
    await page.keyboard.press("ControlOrMeta+x");
    await expect.poll(ids).not.toContain("cooling_effect");
    await page.keyboard.press("ControlOrMeta+z");
    await expect.poll(ids).toContain("cooling_effect");
    // the cut fragment is still on the clipboard: paste it back as a copy
    await page.getByTitle(/^Paste/).click();
    await expect.poll(ids).toContain("cooling_effect_2");

    await selectNode(page, "room_temperature");
    await page.keyboard.press("ControlOrMeta+d");
    await expect.poll(ids).toContain("room_temperature_2");
    const L = (await engineProject()).layout.nodes;
    expect(L.room_temperature_2).toMatchObject({ x: L.room_temperature.x + 30, y: L.room_temperature.y + 30 });
    await expect.poll(() => node(page, "room_temperature_2").getAttribute("class")).toContain("selected");
  });

  it("pastes into another model: a new model, in a second tab, from the system clipboard", async () => {
    page = await openWithClipboard();
    await selectNode(page, "heat_loss_to_room");
    await selectNode(page, "cup_volume", true);
    await page.getByTitle(/^Copy/).click();
    await page.locator(".sf-map-hint", { hasText: "Copied 2 variables" }).waitFor();
    await page.getByTitle("New model").click();
    const dialog = page.getByRole("dialog", { name: "New model" });
    await dialog.locator("input").fill("other");
    await dialog.getByRole("button", { name: "Create" }).click();
    await expect.poll(async () => (await engineProject()).name).toBe("other");
    // a second tab of the same browser: it shows the new model; paste there
    const tab = await page.context().newPage();
    await tab.goto(env().app);
    await tab.locator(".tb-project", { hasText: "other" }).waitFor();
    await tab.getByTitle(/^Paste/).click();
    await expect.poll(ids).toEqual(["heat_loss_to_room", "cup_volume"]);
    const p = await engineProject();
    // the dimension it needs came along; the names it uses that "other" lacks are reported
    expect(p.doc.dimensions.map((d: { name: string }) => d.name)).toEqual(["cup"]);
    await tab.locator(".sf-map-hint", { hasText: "not in this model" }).waitFor();
    await node(tab, "heat_loss_to_room").waitFor();
  });

  it("on a touch screen: a node's long-press menu copies and duplicates, the toolbar pastes", async () => {
    page = await openWithClipboard({ viewport: { width: 1180, height: 820 }, hasTouch: true, isMobile: true });
    const n = node(page, "room_temperature");
    await n.waitFor();
    const b = (await n.boundingBox())!;
    const longPress = async () => {
      await n.dispatchEvent("pointerdown", { pointerType: "touch", pointerId: 7, isPrimary: true, clientX: b.x + b.width / 2, clientY: b.y + b.height / 2, bubbles: true });
      const menu = page.getByRole("menu", { name: "room temperature" });
      await menu.waitFor({ timeout: 3000 });
      await page.dispatchEvent("body", "pointerup", { pointerType: "touch", pointerId: 7, bubbles: true });
      await page.waitForTimeout(200);          // the click of the lift is swallowed for 120 ms: then a tap
      return menu;
    };
    let menu = await longPress();
    await menu.getByRole("menuitem", { name: "Duplicate" }).tap();
    await expect.poll(ids).toContain("room_temperature_2");
    menu = await longPress();
    await menu.getByRole("menuitem", { name: "Copy" }).tap();
    await page.locator(".sf-map-hint", { hasText: "Copied 1 variable" }).waitFor();
    await page.locator(".tb-btn .tb-touch", { hasText: "Paste" }).tap();
    await expect.poll(ids).toContain("room_temperature_3");
  });
});
