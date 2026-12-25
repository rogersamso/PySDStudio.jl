// Journeys through details that used to go wrong: a lens keeps the map's selection and shares its
// keys; Ctrl+Enter in an equation saves it and runs; the Inspector's Delete all removes the pipes
// and links too; a tank's value is never crossed by its fill line; rounding noise shows as 0.
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Page } from "playwright";
import { closeBrowser, engineProject, openApp, resetEngine } from "./helpers";

let page: Page;
type V = { id: string; equation?: string };
const ids = async (): Promise<string[]> => (await engineProject()).doc.variables.map((v: V) => v.id);
const node = (id: string, where = ".sf-map") => page.locator(`${where} .react-flow__node[data-id="${id}"]`);
const tool = () => page.locator(".app-toolbar [aria-pressed=true]").getAttribute("title");
const doneRuns = () => page.locator(".res-runs li .res-status.done").count();
const inspectorName = () => page.locator(".app-side").getByLabel("name", { exact: true }).inputValue();

async function selectNode(id: string, add = false) {
  await node(id).waitFor();
  await node(id).click({ modifiers: add ? ["ControlOrMeta"] : [] });
  await expect.poll(() => node(id).getAttribute("class")).toContain("selected");
}

async function run() {
  const n = await doneRuns();
  await page.getByTestId("run-button").first().click();
  await expect.poll(doneRuns, { timeout: 10_000 }).toBeGreaterThan(n);
}

/** Put the time cursor at a share `f` (0…1) of the run. */
async function timeAt(f: number) {
  await page.locator(".sf-timebar input[type=range]").evaluate((el: HTMLInputElement, f: number) => {
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    set.call(el, String(Math.round(Number(el.min) + f * (Number(el.max) - Number(el.min)))));
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  }, f);
}

beforeEach(async () => { await resetEngine("teacup"); page = await openApp(); });
afterEach(async () => { await page.context().close(); });
afterAll(async () => { await closeBrowser(); });

describe("editing details", () => {
  it("a lens keeps the map's selection, and its keys mean what they mean on the map", async () => {
    await selectNode("teacup_temperature");
    await page.getByRole("button", { name: /^Lenses/ }).click();
    const lens = page.getByRole("dialog", { name: "Lens" });
    await lens.waitFor();
    await page.waitForTimeout(300);
    expect(await node("teacup_temperature").getAttribute("class")).toContain("selected");
    expect(await inspectorName()).toBe("teacup_temperature");
    await lens.getByRole("button", { name: /What drives this/ }).click();
    await expect.poll(() => lens.locator(".react-flow__node").count(), { timeout: 15_000 }).toBeGreaterThan(1);
    expect(await node("teacup_temperature").getAttribute("class")).toContain("selected");
    expect(await inspectorName()).toBe("teacup_temperature");

    // tool keys from the lens's diagram, as on the map
    await lens.locator(".react-flow__pane").click({ position: { x: 5, y: 5 } });
    await page.keyboard.press("f");
    expect(await tool()).toBe("Flow (F)");
    await page.keyboard.press("Escape");
    expect(await tool()).toBe("Select (V)");

    // a variable selected in the lens is selected on the map too
    const inLens = node("characteristic_time", ".sf-lens-window");
    await inLens.click();
    await expect.poll(() => node("characteristic_time").getAttribute("class")).toContain("selected");
    // Delete on one of the lens's own buttons does nothing…
    await lens.getByRole("button", { name: /What drives this/ }).focus();
    await page.keyboard.press("Delete");
    await page.waitForTimeout(300);
    expect(await ids()).toContain("characteristic_time");
    // …in its diagram it deletes the selected variable, as on the map; Ctrl+Z brings it back
    await inLens.click();
    await page.keyboard.press("Delete");
    await expect.poll(ids).not.toContain("characteristic_time");
    await page.keyboard.press("ControlOrMeta+z");
    await expect.poll(ids).toContain("characteristic_time");
  });

  it("Ctrl+Enter in an equation saves it and runs the model (no new line)", async () => {
    await selectNode("heat_loss_to_room");
    const eq = page.locator('.app-side .cm-content[aria-label="equation"]').first();
    await eq.click();
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.type("(teacup_temperature - room_temperature) / characteristic_time / 2");
    const n = await doneRuns();
    await page.keyboard.press("ControlOrMeta+Enter");
    await expect.poll(async () => (await engineProject()).doc.variables.find((v: V) => v.id === "heat_loss_to_room").equation)
      .toBe("(teacup_temperature - room_temperature) / characteristic_time / 2");
    await expect.poll(doneRuns, { timeout: 10_000 }).toBeGreaterThan(n);
    expect(await eq.locator(".cm-line").count()).toBe(1);
  });

  it("Ctrl+Enter in a side panel field saves it first: the run has the new value", async () => {
    await page.locator(".app-side").getByRole("tab", { name: "Model" }).click();
    const stop = page.locator(".app-side").getByLabel("stop", { exact: true });
    await stop.fill("20");
    const n = await doneRuns();
    await stop.press("ControlOrMeta+Enter");
    await expect.poll(doneRuns, { timeout: 10_000 }).toBeGreaterThan(n);
    expect((await engineProject()).doc.time.stop).toBe(20);
    await expect.poll(() => page.locator(".sf-timebar b").innerText()).toMatch(/^20 /);
  });

  it("Ctrl+Enter does nothing in a file dialog", async () => {
    await page.getByTitle("Save as…").click();
    const dialog = page.getByRole("dialog", { name: "Save as" });
    await dialog.locator(".fd-name input").press("ControlOrMeta+Enter");
    await page.waitForTimeout(400);
    expect(await page.locator(".res-runs li").count()).toBe(0);
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "detached" });
  });

  it("the Inspector's Delete all removes the variables with their pipes, clouds and links", async () => {
    await selectNode("heat_loss_to_room");
    await selectNode("characteristic_time", true);
    const side = page.locator(".app-side");
    await side.getByText("2 variables").waitFor();
    await side.getByRole("button", { name: /Delete all/ }).click();
    await expect.poll(ids).toEqual(expect.not.arrayContaining(["heat_loss_to_room", "characteristic_time"]));
    const L = (await engineProject()).layout;
    const gone = (k: string) => k.includes("heat_loss_to_room") || k.includes("characteristic_time");
    expect(Object.keys(L.nodes).filter(gone)).toEqual([]);
    expect(Object.keys(L.flows).filter(gone)).toEqual([]);
    expect(Object.keys(L.clouds).filter(gone)).toEqual([]);
    expect(Object.keys(L.links).filter(gone)).toEqual([]);
    await side.getByText("Select a variable on the map to edit it.").waitFor();
    // one undo step brings both back, drawn as before
    await page.keyboard.press("ControlOrMeta+z");
    await expect.poll(ids).toEqual(expect.arrayContaining(["heat_loss_to_room", "characteristic_time"]));
    await node("heat_loss_to_room").waitFor();
  });

  it("a tank's value is never crossed by its fill line, whatever the level", async () => {
    await run();
    const tank = node("teacup_temperature");
    for (const f of [0, 0.03, 0.1, 0.2, 0.35, 0.5, 0.75, 1]) {
      await timeAt(f);
      await page.waitForTimeout(350);   // the fill's height eases in .25 s
      const r = await tank.evaluate((el) => {
        const v = el.querySelector(".sf-tank-value")!.getBoundingClientRect();
        const fill = el.querySelector(".sf-tank-fill")!.getBoundingClientRect();
        return { mode: el.querySelector(".sf-tank-value")!.className, top: v.top, bottom: v.bottom, fill: fill.top, name: el.querySelector(".sf-tank-name")!.getBoundingClientRect().bottom };
      });
      if (r.mode.includes(" in")) expect(r.fill, `t=${f}`).toBeLessThanOrEqual(r.top);
      else if (r.mode.includes("above")) expect(r.fill, `t=${f}`).toBeGreaterThanOrEqual(r.bottom);
      else expect(r.mode, `t=${f}`).toContain("pill");   // on its own background
      expect(r.top, `t=${f}: under the name`).toBeGreaterThanOrEqual(r.name);
    }
  });

  it("rounding noise shows as 0 on the map and in the table", async () => {
    await selectNode("heat_loss_to_room");
    const eq = page.locator('.app-side .cm-content[aria-label="equation"]').first();
    await eq.click();
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.type("0.1 + 0.2 - 0.3");    // 5.55e-17 in floating point
    await page.keyboard.press("Enter");
    await expect.poll(async () => (await engineProject()).doc.variables.find((v: V) => v.id === "heat_loss_to_room").equation)
      .toBe("0.1 + 0.2 - 0.3");
    await run();
    await expect.poll(() => node("heat_loss_to_room").locator(".sf-flow-value").innerText()).toBe("0");
    await page.getByRole("tab", { name: "Table", exact: true }).click();
    const table = page.getByTestId("results-table");
    const col = await table.locator("thead th").allInnerTexts();
    const k = col.findIndex((c) => c.startsWith("heat_loss_to_room"));
    expect(k).toBeGreaterThan(0);
    const cells = await table.locator(`tbody tr td:nth-child(${k + 1})`).allInnerTexts();
    expect(cells.length).toBeGreaterThan(1);
    expect(new Set(cells)).toEqual(new Set(["0"]));
  });
});
