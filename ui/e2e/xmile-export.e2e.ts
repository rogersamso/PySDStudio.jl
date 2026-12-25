// Export → XMILE…: download the model as an XMILE file, read the warnings and jump to a variable
// that couldn't be exported; save the file next to a saved project.
import fs from "node:fs";
import path from "node:path";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import type { Page } from "playwright";
import { closeBrowser, env, openApp, resetEngine } from "./helpers";

const shots = process.env.E2E_SHOTS ?? path.resolve("test-results");
let page: Page;
afterEach(async () => { await page.context().close(); });
afterAll(async () => { await closeBrowser(); });

describe("Export → XMILE", () => {
  it("Download: the .xmile file comes to the browser; warnings name the variables, a click shows one", async () => {
    await resetEngine("features");
    page = await openApp();
    await page.getByTitle(/^Export → XMILE…/).click();
    const dialog = page.getByRole("dialog", { name: "Export to XMILE" });
    const [file] = await Promise.all([page.waitForEvent("download"),
      dialog.getByRole("button", { name: /Download features\.xmile/ }).click()]);
    expect(file.suggestedFilename()).toBe("features.xmile");
    const xml = fs.readFileSync((await file.path())!, "utf8");
    expect(xml).toContain("<xmile version=\"1.0\"");
    expect(xml).toContain("name=\"population\"");
    await dialog.getByRole("status").filter({ hasText: "not exported as they are" }).waitFor();
    const warnings = dialog.getByRole("list", { name: "Warnings" });
    expect(await warnings.locator("li").count()).toBe(2);
    await dialog.getByText(/notes? on how it was written/).click();
    await dialog.getByRole("list", { name: "Notes" }).getByText("XMILE has no save interval.").waitFor();
    await dialog.screenshot({ path: path.join(shots, "xmile-export.png") });               // the guide's picture
    await warnings.getByRole("button", { name: "production" }).click();
    await dialog.waitFor({ state: "detached" });
  });

  it("Save next to the project: written in the project's folder", async () => {
    await resetEngine("teacup");
    const folder = path.join(env().home, "saved", "teacup-xmile");
    const r = await fetch(`${env().engine}/api/project/save`, { method: "POST", headers: { "Content-Type": "application/json", "X-Client": "mcp" },
      body: JSON.stringify({ path: folder }) });
    expect(r.ok).toBe(true);
    page = await openApp();
    await page.getByTitle(/^Export → XMILE…/).click();
    const dialog = page.getByRole("dialog", { name: "Export to XMILE" });
    await dialog.getByRole("button", { name: "Save next to the project" }).click();
    await dialog.getByRole("status").filter({ hasText: "Everything was exported." }).waitFor();
    expect(await dialog.getByRole("status").textContent()).toContain(`Written to ${folder}/teacup.xmile.`);
    expect(fs.readFileSync(path.join(folder, "teacup.xmile"), "utf8")).toContain("<vendor>PySDStudio</vendor>");
    await dialog.getByRole("button", { name: "Close", exact: true }).click();
    await dialog.waitFor({ state: "detached" });
  });
});
