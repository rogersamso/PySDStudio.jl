// Upload from this device / download to it: a browser that isn't on the engine's machine (a
// tablet). Pick files and upload them, drop a file on the page, download the project and a run.
import fs from "node:fs";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Page } from "playwright";
import { closeBrowser, engineProject, env, openApp, resetEngine } from "./helpers";

let page: Page;
beforeEach(async () => { await resetEngine("teacup"); });
afterEach(async () => { await page.context().close(); });
afterAll(async () => { await closeBrowser(); });

const MDL = { name: "cups.mdl", mimeType: "text/plain", buffer: Buffer.from("{UTF-8}\n") };

describe("upload and download", () => {
  it("Upload: pick a model and a data file on a tablet; refused files say why; it opens", async () => {
    page = await openApp({ viewport: { width: 1180, height: 820 }, hasTouch: true, isMobile: true });
    await page.getByTitle(/^Upload from this device/).click();
    const dialog = page.getByRole("dialog", { name: "Upload from this device" });
    const pick = dialog.getByRole("button", { name: "Choose files…" });
    expect((await pick.boundingBox())!.height).toBeGreaterThanOrEqual(40);           // a finger's target
    await dialog.getByTestId("upload-files").setInputFiles([
      MDL, { name: "inputs.csv", mimeType: "text/csv", buffer: Buffer.from("a,b\n1,2\n") },
      { name: "run.sh", mimeType: "text/plain", buffer: Buffer.from("echo") },
    ]);
    await dialog.getByText("not a model, DSL or data file").waitFor();
    await dialog.getByRole("button", { name: "Upload and open" }).click();
    await dialog.waitFor({ state: "detached" });
    await page.locator(".tb-project", { hasText: "cups" }).waitFor();
    const p = await engineProject();
    expect(p.name).toBe("cups");
    expect(p.path.startsWith(`${env().home}/.pysdstudio/uploads/`)).toBe(true);
    const folder = p.path.replace(/\/\.import\/cups$/, "");
    expect(fs.readFileSync(`${folder}/inputs.csv`, "utf8")).toBe("a,b\n1,2\n");
    expect(fs.existsSync(`${folder}/run.sh`)).toBe(false);
  });

  it("Upload: a file dropped on the page opens the dialog with it", async () => {
    page = await openApp();
    const dt = await page.evaluateHandle(() => {
      const d = new DataTransfer();
      d.items.add(new File(["{UTF-8}\n"], "dropped.mdl", { type: "text/plain" }));
      return d;
    });
    await page.dispatchEvent(".app-canvas", "dragover", { dataTransfer: dt });
    await page.dispatchEvent(".app-canvas", "drop", { dataTransfer: dt });
    const dialog = page.getByRole("dialog", { name: "Upload from this device" });
    await dialog.getByRole("list", { name: "Files" }).getByText("dropped.mdl").waitFor();
    await dialog.getByRole("button", { name: "Upload and open" }).click();
    await dialog.waitFor({ state: "detached" });
    await expect.poll(async () => (await engineProject()).name).toBe("dropped");
  });

  it("Open → From this device leads to the upload", async () => {
    page = await openApp();
    await page.getByTitle(/^Open…/).click();
    await page.getByRole("dialog", { name: "Open a model" }).getByRole("button", { name: "From this device…" }).click();
    await page.getByRole("dialog", { name: "Upload from this device" }).waitFor();
  });

  it("Download: the project as a .zip and a run's CSV, as plain links", async () => {
    page = await openApp();
    const n = await page.locator(".res-runs li .res-status.done").count();
    await page.getByTestId("run-button").first().click();
    await expect.poll(() => page.locator(".res-runs li .res-status.done").count(), { timeout: 10_000 }).toBeGreaterThan(n);
    await page.getByTitle(/^Download to this device/).click();
    const dialog = page.getByRole("dialog", { name: "Download to this device" });
    const zipLink = dialog.getByRole("link", { name: /teacup\.zip/ });
    expect(await zipLink.getAttribute("href")).toMatch(/^\/api\/project\/export\?token=/);
    const [zip] = await Promise.all([page.waitForEvent("download"), zipLink.click()]);
    expect(zip.suggestedFilename()).toBe("teacup.zip");
    const bytes = fs.readFileSync((await zip.path())!);
    expect(bytes.subarray(0, 2).toString()).toBe("PK");
    expect(bytes.includes(Buffer.from("teacup/teacup.studio.json"))).toBe(true);
    const [csv] = await Promise.all([page.waitForEvent("download"),
      dialog.getByRole("list", { name: "Runs" }).getByRole("link", { name: "CSV", exact: true }).first().click()]);
    expect(csv.suggestedFilename()).toMatch(/\.csv$/);
    expect(fs.readFileSync((await csv.path())!, "utf8").split("\n")[0]).toContain("variable");
  });
});
