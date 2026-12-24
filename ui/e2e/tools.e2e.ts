// Journey: the Initial and Data tools, by their buttons and keys; the data variable's link to the
// input sheets (Inputs tab).
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import type { Page } from "playwright";
import { closeBrowser, engineProject, openApp, resetEngine } from "./helpers";

let page: Page;
beforeEach(async () => { await resetEngine("teacup"); page = await openApp(); });
afterEach(async () => { await page.context().close(); });
afterAll(async () => { await closeBrowser(); });

const shots = process.env.E2E_SHOTS ?? path.resolve("test-results");
type V = { id: string; kind: string; value?: string; equation?: string };
const variable = async (id: string): Promise<V | undefined> =>
  (await engineProject()).doc.variables.find((v: V) => v.id === id);

/** Click an empty spot of the map at a fraction of its size, then name the new variable. */
async function addHere(page: Page, fx: number, fy: number, name: string) {
  const box = (await page.locator(".sf-map .react-flow__pane").boundingBox())!;
  await page.mouse.click(box.x + box.width * fx, box.y + box.height * fy);
  const rename = page.locator("input.sf-rename");
  await rename.waitFor();
  await rename.fill(name);
  await rename.press("Enter");
  await page.locator(`.react-flow__node[data-id="${name}"]`).waitFor();
}

describe("initial and data tools", () => {
  it("I and D add an initial and a data variable; the data one links to the input sheets", async () => {
    await page.locator('.react-flow__node[data-id="teacup_temperature"]').waitFor();
    await page.locator(".sf-map .react-flow__pane").click({ position: { x: 10, y: 10 } });   // keys go to the map

    await page.keyboard.press("i");
    expect(await page.getByTitle("Initial (computed once, at the start) (I)").getAttribute("aria-pressed")).toBe("true");
    await addHere(page, 0.2, 0.85, "start_temperature");
    await expect.poll(() => variable("start_temperature")).toMatchObject({ kind: "initial", equation: "0" });
    expect(await page.locator('.react-flow__node[data-id="start_temperature"] .sf-pill.sf-initial').count()).toBe(1);

    await page.getByTitle("Data (a series in time) (D)").click();
    await addHere(page, 0.45, 0.85, "outside_temperature");
    await expect.poll(() => variable("outside_temperature")).toMatchObject({ kind: "data" });
    expect((await variable("outside_temperature"))!.value).toMatch(/^(data\(|piecewise_linear\()/);
    expect(await page.locator('.react-flow__node[data-id="outside_temperature"] .sf-pill.sf-data').count()).toBe(1);

    fs.mkdirSync(shots, { recursive: true });
    await page.locator(".app-canvas").screenshot({ path: path.join(shots, "tools-initial-data.png") });

    // the inspector shows the new data variable; its input sheets are one click away
    await page.locator('.react-flow__node[data-id="outside_temperature"]').click();
    const side = page.locator(".app-side");
    await side.getByText("A series in time").waitFor();
    await side.getByRole("button", { name: /input sheets…/i }).first().click();
    await side.getByRole("tab", { name: "Inputs", selected: true }).waitFor();
    await side.getByLabel("new input file").waitFor();

    // both are one undo step each
    await page.locator(".sf-map .react-flow__pane").click({ position: { x: 10, y: 10 } });
    await page.keyboard.press("ControlOrMeta+z");
    await expect.poll(() => variable("outside_temperature")).toBeUndefined();
    expect(await variable("start_temperature")).toBeTruthy();
  });
});
