// Journeys through the file dialogs: open a project folder, save under a new name, import an
// .mdl model. The mock engine browses a temporary HOME (e2e/global-setup.ts).
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Page } from "playwright";
import { closeBrowser, engineProject, env, openApp, resetEngine } from "./helpers";

let page: Page;
beforeEach(async () => { await resetEngine("teacup"); page = await openApp(); });
afterEach(async () => { await page.context().close(); });
afterAll(async () => { await closeBrowser(); });

/** Browse the dialog's folder field to `dir` (under the temporary HOME). */
async function goTo(page: Page, dir: string) {
  const folder = page.getByLabel("Folder", { exact: true });
  await folder.fill(dir);
  await folder.press("Enter");
}

describe("file dialogs", () => {
  it("Open: a project folder, by its main .jl file", async () => {
    await page.getByTitle(/^Open…/).click();
    const dialog = page.getByRole("dialog", { name: "Open a model" });
    await goTo(page, `${env().home}/models`);
    await dialog.getByRole("option", { name: "arrays" }).click();          // a folder opens on one click
    await dialog.getByRole("option", { name: "arrays.jl" }).dblclick();
    await dialog.waitFor({ state: "detached" });
    await page.locator(".tb-project", { hasText: "arrays" }).waitFor();
    expect((await engineProject()).name).toBe("arrays");
    expect(await page.locator(".react-flow__node").count()).toBeGreaterThan(0);
  });

  it("Open: a model without positions is placed and stays clean (also after undo)", async () => {
    await page.getByTitle(/^Open…/).click();
    const dialog = page.getByRole("dialog", { name: "Open a model" });
    await goTo(page, `${env().home}/models/unplaced`);
    await dialog.getByRole("option", { name: "unplaced.jl" }).dblclick();
    await dialog.waitFor({ state: "detached" });
    // the map places every variable and the engine keeps the positions…
    await expect.poll(async () => Object.keys((await engineProject()).layout.nodes).length, { timeout: 20_000 }).toBeGreaterThan(3);
    await page.locator('.react-flow__node[data-id="teacup_temperature"]').waitFor();
    // …and fits the view to the laid-out model
    const map = (await page.locator(".sf-map").boundingBox())!;
    await expect.poll(async () => (await page.locator(".sf-map .react-flow__node").evaluateAll((els) =>
      els.map((e) => { const r = e.getBoundingClientRect(); return [r.left, r.top, r.right, r.bottom]; })))
      .every(([l, t, r, b]) => l >= map.x - 2 && t >= map.y - 2 && r <= map.x + map.width + 2 && b <= map.y + map.height + 2), { timeout: 5_000 }).toBe(true);
    // …without counting as an edit
    expect((await engineProject()).dirty).toBe(false);
    await expect.poll(() => page.getByTestId("save-state").innerText()).toBe("saved");
    await page.locator(".sf-map .react-flow__pane").click({ position: { x: 20, y: 20 } });
    await page.keyboard.press("ControlOrMeta+z");                   // nothing to undo
    await page.waitForTimeout(300);
    const after = await engineProject();
    expect(after.dirty).toBe(false);
    expect(Object.keys(after.layout.nodes).length).toBeGreaterThan(3);
    expect(await page.getByTestId("save-state").innerText()).toBe("saved");
  });

  it("Save as: a new folder and model name; the status bar shows where", async () => {
    await page.getByTitle("Save as…").click();
    const dialog = page.getByRole("dialog", { name: "Save as" });
    await goTo(page, `${env().home}/saved`);
    const name = dialog.locator(".fd-name input");
    await name.fill("2cups");
    expect(await dialog.getByRole("button", { name: "Save here" }).isDisabled()).toBe(true);
    await name.fill("cups");
    await dialog.getByText(/renamed from teacup to cups/).waitFor();
    await dialog.getByRole("button", { name: "Save here" }).click();
    await dialog.waitFor({ state: "detached" });
    await expect.poll(async () => (await engineProject()).path).toBe(`${env().home}/saved/cups`);
    expect((await engineProject()).name).toBe("cups");
    await page.locator(".tb-project", { hasText: "cups" }).waitFor();
    await expect.poll(() => page.getByTestId("save-state").innerText()).toMatch(/^saved/);
    expect(await page.title()).toBe("cups — PySDStudio");
  });

  it("Import: only model files are listed; the imported model opens", async () => {
    await page.getByTitle(/^Import/).click();
    const dialog = page.getByRole("dialog", { name: /Import an \.mdl/ });
    await goTo(page, `${env().home}/imports`);
    await dialog.getByRole("option", { name: "teacup.mdl" }).waitFor();
    expect(await dialog.getByRole("option").allInnerTexts()).toEqual(["teacup.mdl"]);   // not the .project.json
    await dialog.getByRole("option", { name: "teacup.mdl" }).click();
    await dialog.getByRole("button", { name: "Import" }).click();
    await dialog.waitFor({ state: "detached" });
    await page.locator('.react-flow__node[data-id="teacup_temperature"]').waitFor();
  });

  it("Escape closes a dialog without doing anything", async () => {
    await page.getByTitle("New model").click();
    await page.keyboard.press("Escape");
    await page.getByRole("dialog").waitFor({ state: "detached" });
    expect((await engineProject()).name).toBe("teacup");
  });
});
