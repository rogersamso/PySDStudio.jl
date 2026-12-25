// The status bar's save state follows undo and redo: back at the model as it was opened or last
// saved, it no longer says "unsaved changes".
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Page } from "playwright";
import { closeBrowser, engineProject, env, openApp, resetEngine } from "./helpers";

let page: Page;
beforeEach(async () => { await resetEngine("teacup"); page = await openApp(); });
afterEach(async () => { await page.context().close(); });
afterAll(async () => { await closeBrowser(); });

const state = () => page.getByTestId("save-state").innerText();
const ids = () => page.locator(".sf-map .react-flow__node").evaluateAll((els) => els.map((e) => e.getAttribute("data-id")));

async function deleteVariable(id: string) {
  await page.locator(`.sf-map .react-flow__node[data-id="${id}"]`).click();
  await page.keyboard.press("Delete");
  await expect.poll(ids).not.toContain(id);
}

describe("save state through undo and redo", () => {
  it("undo back to the opened or saved model is clean; redo or undo past it is not", async () => {
    // opened (never saved): clean, "not saved"
    await expect.poll(state).toBe("not saved");
    await deleteVariable("characteristic_time");
    await expect.poll(state).toBe("unsaved changes");
    await page.keyboard.press("ControlOrMeta+z");
    await expect.poll(ids).toContain("characteristic_time");
    await expect.poll(state).toBe("not saved");
    expect((await engineProject()).dirty).toBe(false);
    expect(await page.locator(".tb-project .dirty-dot").count()).toBe(0);
    await page.keyboard.press("ControlOrMeta+Shift+z");                // redo: the edit again
    await expect.poll(ids).not.toContain("characteristic_time");
    await expect.poll(state).toBe("unsaved changes");

    // saved (by another client: the engine's save event), then one more edit
    const r = await fetch(`${env().engine}/api/project/save`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ path: `${env().home}/saved/teacup` }),
    });
    expect(r.ok).toBe(true);
    await expect.poll(state).toMatch(/^saved/);
    await deleteVariable("cup_volume");
    await expect.poll(state).toBe("unsaved changes");
    await page.keyboard.press("ControlOrMeta+z");                      // back to the saved model
    await expect.poll(ids).toContain("cup_volume");
    await expect.poll(state).toMatch(/^saved/);
    expect(await page.title()).toBe("teacup — PySDStudio");
    await page.keyboard.press("ControlOrMeta+z");                      // past the save: unsaved
    await expect.poll(ids).toContain("characteristic_time");
    await expect.poll(state).toBe("unsaved changes");
    expect((await engineProject()).path).toBe(`${env().home}/saved/teacup`);
  });
});
