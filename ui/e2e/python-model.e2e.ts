// A Python PySD model (design.md §8): open the .py, see it read-only (banner, no edit tools,
// disabled inspector, edits refused), run it, convert it to PySD.jl and compare the runs.
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import path from "node:path";
import type { Page } from "playwright";
import { closeBrowser, engineProject, env, openApp, resetEngine } from "./helpers";

const shots = process.env.E2E_SHOTS ?? path.resolve("test-results");
let page: Page;
beforeEach(async () => { await resetEngine("teacup"); page = await openApp(); });
afterEach(async () => { await page.context().close(); });
afterAll(async () => { await closeBrowser(); });

async function openPy(page: Page, dir: string) {
  await page.getByTitle(/^Open…/).click();
  const dialog = page.getByRole("dialog", { name: "Open a model" });
  const folder = page.getByLabel("Folder", { exact: true });
  await folder.fill(`${env().home}/${dir}`);
  await folder.press("Enter");
  await dialog.getByRole("option", { name: "teacup.py" }).dblclick();
  await dialog.waitFor({ state: "detached" });
  await page.getByRole("region", { name: "Read-only model" }).waitFor();
}

describe("Python PySD models", () => {
  it("open read-only, run, convert and compare the runs", async () => {
    await openPy(page, "pymodels");
    expect((await engineProject()).backend).toBe("python");
    const banner = page.getByRole("region", { name: "Read-only model" });
    expect(await banner.innerText()).toContain("teacup.py is a Python PySD model");
    // the map shows it; drawing tools are off
    await page.locator('.react-flow__node[data-id="teacup_temperature"]').waitFor();
    expect(await page.getByTitle(/^Stock \(S\)/).isDisabled()).toBe(true);
    await page.keyboard.press("s");
    expect(await page.getByTitle(/^Select/).getAttribute("aria-pressed")).toBe("true");
    // the inspector shows the variable, its fields disabled
    await page.locator('.react-flow__node[data-id="heat_loss_to_room"]').click();
    await expect.poll(() => page.getByLabel("name", { exact: true }).isDisabled()).toBe(true);
    expect(await page.locator(".eq-editor .cm-content").first().getAttribute("contenteditable")).toBe("false");
    expect(await page.locator(".eq-editor").first().innerText()).toContain("teacup_temperature - room_temperature");
    await page.screenshot({ path: path.join(shots, "python-model.png") });     // the guide's picture
    // Delete is refused, with the reason
    await page.locator('.react-flow__node[data-id="heat_loss_to_room"]').click();
    await page.keyboard.press("Delete");
    await page.getByRole("alert").filter({ hasText: "read-only" }).waitFor();
    expect((await engineProject()).doc.variables.some((v: { id: string }) => v.id === "heat_loss_to_room")).toBe(true);
    await page.getByRole("alert").click();
    // run it (with Python PySD)
    await page.locator(".tb-run button").first().click();
    // (the run's name is in a text field: found by its Python tag)
    const pyRow = page.locator(".res-runs li", { has: page.getByTitle("Run with Python PySD") });
    await pyRow.locator(".res-status.done").waitFor();
    expect(await pyRow.getByLabel("run name").inputValue()).toMatch(/\(Python\)$/);
    // convert: the PySD.jl model opens, the Python run stays
    await banner.getByRole("button", { name: "Convert to PySD.jl" }).click();
    await banner.waitFor({ state: "detached" });
    await expect.poll(async () => (await engineProject()).backend ?? "julia").toBe("julia");
    expect(await page.getByTitle(/^Stock \(S\)/).isDisabled()).toBe(false);
    await page.locator(".tb-run button").first().click();
    await expect.poll(() => page.locator(".res-runs li .res-status.done").count()).toBe(2);
    // compare: tick the Python run; the plot draws both
    await pyRow.getByRole("checkbox", { name: "compare" }).check();
    await page.locator(".res-active", { hasText: "1 compared" }).waitFor();
  });

  it("without the original model: converts the Python code, and says what is left to do", async () => {
    await openPy(page, "pyonly");
    const why = page.getByTestId("ro-why");
    expect(await why.innerText()).toContain("teacup.mdl");
    await page.getByRole("button", { name: "Convert to PySD.jl" }).click();
    const notice = page.getByRole("status", { name: "Conversion" });
    await notice.waitFor();
    expect(await notice.innerText()).toContain("Converted from the Python code of teacup.py: 1 of 7 variables needs attention");
    expect((await engineProject()).backend ?? "julia").toBe("julia");
    await page.screenshot({ path: path.join(shots, "python-convert.png") });     // the guide's picture
    // the variable to finish: a link to it; the inspector shows the placeholder and its error
    await notice.getByRole("button", { name: "heat_loss_to_room" }).click();
    await expect.poll(() => page.getByLabel("name", { exact: true }).inputValue()).toBe("heat_loss_to_room");
    expect(await page.locator(".eq-editor").first().innerText()).toContain('python"');
    await notice.getByRole("button", { name: "Dismiss" }).click();
    await notice.waitFor({ state: "detached" });
  });
});
