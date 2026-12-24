// Journey: a new model, a stock and an outflow drawn on the map, equations typed in the
// inspector, a run, and the plot of the stock.
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import type { Page } from "playwright";
import { closeBrowser, engineProject, env, openApp, resetEngine } from "./helpers";

let page: Page;
beforeEach(async () => { await resetEngine("teacup"); });
afterAll(async () => { await page?.context().close(); await closeBrowser(); });

/** Type into an equation editor (CodeMirror) and commit with Enter. */
async function equation(page: Page, label: string, text: string) {
  const ed = page.locator(`.cm-content[aria-label="${label}"]`);
  await ed.click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type(text);
  await page.keyboard.press("Enter");
}

describe("build and run a model", () => {
  it("new model → stock and flow → equations → run → plot", async () => {
    page = await openApp();
    await page.getByTitle("New model").click();
    const dialog = page.getByRole("dialog", { name: "New model" });
    await dialog.locator("input").fill("decay");
    await dialog.getByRole("button", { name: "Create" }).click();
    await expect.poll(async () => (await engineProject()).name).toBe("decay");
    await page.locator(".tb-project", { hasText: "decay" }).waitFor();

    // a stock: Stock tool, click on the map, name it inline
    await page.getByTitle("Stock (S)").click();
    const pane = page.locator(".sf-map .react-flow__pane");
    const box = (await pane.boundingBox())!;
    await page.mouse.click(box.x + box.width * 0.35, box.y + box.height * 0.5);
    const rename = page.locator("input.sf-rename");
    await rename.waitFor();
    await rename.fill("population");
    await rename.press("Enter");
    const stock = page.locator('.react-flow__node[data-id="population"]');
    await stock.waitFor();

    // an outflow: Flow tool, drag from the stock into empty space (a cloud)
    await page.getByTitle("Flow (F)").click();
    const s = (await stock.boundingBox())!;
    await page.mouse.move(s.x + s.width / 2, s.y + s.height / 2);
    await page.mouse.down();
    await page.mouse.move(s.x + s.width / 2 + 150, s.y + s.height / 2, { steps: 5 });
    await page.mouse.move(s.x + s.width / 2 + 300, s.y + s.height / 2, { steps: 5 });
    await page.mouse.up();
    await rename.waitFor();
    await rename.fill("deaths");
    await rename.press("Enter");
    await page.locator('.react-flow__node[data-id="deaths"]').waitFor();
    await expect.poll(async () => (await engineProject()).doc.variables.find((v: { id: string }) => v.id === "population")?.outflows).toEqual(["deaths"]);

    // equations: the flow is selected after drawing it; then the stock's initial value
    await page.locator('.react-flow__node[data-id="deaths"]').click();
    await equation(page, "equation", "population * 0.1");
    await stock.click();
    await equation(page, "initial value", "100");
    await expect.poll(async () => {
      const vs = (await engineProject()).doc.variables as { id: string; equation?: string; initialValue?: string }[];
      return [vs.find((v) => v.id === "deaths")?.equation, vs.find((v) => v.id === "population")?.initialValue];
    }).toEqual(["population * 0.1", "100"]);

    // run and plot
    await page.getByTestId("run-button").first().click();
    await page.locator(".res-runs li .res-status.done").first().waitFor();
    const plot = page.getByTestId("results-plot");
    await plot.waitFor();
    await expect.poll(async () => plot.locator(".u-legend").innerText()).toContain("population");
    await expect.poll(async () => page.locator('.react-flow__node[data-id="population"] .sf-tank-value').innerText()).toMatch(/\d/);

    // export: the CSV link is the long table; parsed back, it holds the run's values
    const row = page.locator(".res-runs li").first();
    const href = await row.getByText("CSV", { exact: true }).getAttribute("href");
    expect(href).toContain("layout=long");
    const csv = await (await page.request.get(new URL(href!, env().app).href)).text();
    const [header, ...lines] = csv.trim().split("\n");
    expect(header).toBe("variable,element,time,value");
    const runId = /runs\/([^/]+)\/export/.exec(href!)![1];
    const series = await (await fetch(`${env().engine}/api/runs/${runId}/series`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ids: ["population"] }) })).json();
    const pop = lines.filter((l) => l.startsWith("population,")).map((l) => Number(l.split(",")[3]));
    expect(pop).toEqual(series.series.population[""]);
    // the menu offers the wide CSV and Excel too
    await row.getByLabel("more export formats").click();
    expect(await row.getByRole("menuitem").allInnerTexts()).toEqual(["CSV", "CSV, wide", "Excel"]);
  });
});
