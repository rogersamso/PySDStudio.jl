// The demo of docs/src/dev/demo.md, step by step on the mock engine, so a change that breaks a step
// shows in CI: teacup (run, time cursor, slider, code, a typo and its fix), a model drawn from
// scratch (with a Duplicate), an .mdl import tidied, a lens, export, save and reopen, focus mode, the theme, the
// overview map. The mock stands in for the engine: no Julia, no Python.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Page } from "playwright";
import { closeBrowser, engineProject, env, openApp, resetEngine } from "./helpers";

let page: Page;
beforeAll(async () => {
  await resetEngine("teacup");
  page = await openApp({ viewport: { width: 1600, height: 900 } });
});
afterAll(async () => { await page?.context().close(); await closeBrowser(); });

type Var = { id: string; equation?: string; initialValue?: string; value?: string; unit?: string; limits?: unknown };
const vars = async (): Promise<Var[]> => (await engineProject()).doc.variables;
const node = (id: string) => page.locator(`.react-flow__node[data-id="${id}"]`);
const center = async (id: string) => { const b = (await node(id).boundingBox())!; return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; };
const doneRuns = () => page.locator(".res-runs li .res-status.done").count();

/** Type into an equation editor (CodeMirror) and commit with Enter. */
async function equation(label: string, text: string) {
  await page.locator(`.cm-content[aria-label="${label}"]`).first().click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type(text);
  await page.keyboard.press("Enter");
}
async function field(label: string, text: string) {
  const f = page.getByLabel(label, { exact: true }).first();
  await f.fill(text);
  await f.press("Enter");
}
async function drag(a: { x: number; y: number }, b: { x: number; y: number }) {
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2, { steps: 5 });
  await page.mouse.move(b.x, b.y, { steps: 5 });
  await page.mouse.up();
}
async function nameIt(name: string) {
  const r = page.locator("input.sf-rename");
  await r.waitFor();
  await r.fill(name);
  await r.press("Enter");
  await node(name).waitFor();
}
async function run() {
  const n = await doneRuns();
  await page.getByTestId("run-button").first().click();
  await expect.poll(doneRuns, { timeout: 10_000 }).toBeGreaterThan(n);
}

describe("demo flow", () => {
  it("1. teacup: run, plot, tanks, time cursor", async () => {
    await node("teacup_temperature").waitFor();
    await page.getByText("No results yet: click Run").waitFor();
    await run();
    await expect.poll(() => page.getByTestId("results-plot").locator(".u-legend").innerText()).toContain("teacup_temperature");
    await expect.poll(() => node("teacup_temperature").locator(".sf-tank-value").innerText()).toMatch(/\d/);
    const t = page.getByLabel("time", { exact: true });
    await t.fill("0");
    await expect.poll(() => page.locator(".sf-timebar b").innerText()).toMatch(/^0 /);
  });

  it("2. a slider starts a run, compared with the first one", async () => {
    await page.getByRole("tab", { name: "Sliders" }).click();
    const slider = page.locator(".res-slider", { hasText: "Characteristic Time" }).locator("input[type=range]");
    await slider.focus();
    const n = await doneRuns();
    await page.keyboard.press("ArrowRight");
    await expect.poll(doneRuns).toBeGreaterThan(n);
    await expect.poll(() => page.locator(".res-runs li input[aria-label='run name']").first().inputValue()).toBe("Sliders");
    await page.locator(".res-runs li").nth(1).getByLabel("compare").check();
    await expect.poll(() => page.locator(".res-active").innerText()).toMatch(/\+ 1 compared/);
    await page.getByRole("tab", { name: "Variables" }).click();
  });

  it("3. the code view shows the model as Julia", async () => {
    await page.getByTitle("Show the generated DSL code").click();
    await page.getByRole("button", { name: /teacup_view\.jl/ }).or(page.getByText("teacup_view.jl")).first().click();
    await expect.poll(() => page.locator(".codeview .cm-content").innerText()).toContain("@equations");
    await page.getByTitle("Show the generated DSL code").click();
  });

  it("4. a typo: a warning while typing, one message when the run fails, then fixed", async () => {
    await node("heat_loss_to_room").click();
    await equation("equation", "(teacup_temperature - room_temperatur) / characteristic_time");
    await page.locator(".cm-lintRange-error").first().waitFor();       // the unknown name is underlined
    await page.getByTestId("run-button").first().click();
    const err = page.getByTestId("run-error");
    await err.first().waitFor();
    expect(await err.count()).toBe(1);                               // the results panel's, not the toolbar's too
    expect(await err.innerText()).toMatch(/failed/);
    await err.getByLabel("close").click();
    await equation("equation", "(teacup_temperature - room_temperature) / characteristic_time");
    await run();
    expect(await page.getByTestId("run-error").count()).toBe(0);
    // Check model: the Problems tab says when it was checked (until another model is opened)
    await page.getByRole("tab", { name: /^Problems/ }).click();
    await page.getByRole("button", { name: /Check model/ }).click();
    await page.getByText(/^Checked .*: builds$/).waitFor();
    await page.getByRole("tab", { name: "Inspector" }).click();
  });

  it("5. a model from scratch: stock, flows, parameters, a link, equations, units, run", async () => {
    page.once("dialog", (d) => void d.accept());                     // "continue without saving?"
    await page.getByTitle("New model").click();
    const dialog = page.getByRole("dialog", { name: "New model" });
    await dialog.locator("input").fill("population");
    await dialog.getByRole("button", { name: "Create" }).click();
    await page.locator(".tb-project", { hasText: "population" }).waitFor();
    await expect.poll(async () => (await page.request.get(`${env().engine}/api/runs`).then((r) => r.json())).length).toBe(0);
    await page.getByText("No results yet: click Run").waitFor();      // the teacup's runs went with it

    const pane = (await page.locator(".sf-map .react-flow__pane").boundingBox())!;
    const mid = { x: pane.x + pane.width * 0.45, y: pane.y + pane.height * 0.4 };
    await page.getByTitle("Stock (S)").click();
    await page.mouse.click(mid.x, mid.y);
    await nameIt("population");
    const s = await center("population");
    await page.getByTitle("Flow (F)").click();
    await drag({ x: s.x - 300, y: s.y }, s);
    await nameIt("births");
    await page.getByTitle("Flow (F)").click();
    await drag(s, { x: s.x + 300, y: s.y });
    await nameIt("deaths");
    await page.getByTitle("Parameter (P)").click();
    await page.mouse.click(s.x - 150, s.y + 120);
    await nameIt("birth_rate");
    // the second parameter: Duplicate (Ctrl+D) the first, rename the copy, drag it under deaths
    await node("birth_rate").click();
    await page.keyboard.press("ControlOrMeta+d");
    await node("birth_rate_2").waitFor();
    await page.getByRole("status").filter({ hasText: "Duplicated birth_rate → birth_rate_2" }).waitFor();
    await expect.poll(() => node("birth_rate_2").getAttribute("class")).toContain("selected");
    await page.keyboard.press("F2");
    await nameIt("lifetime");
    await drag(await center("lifetime"), { x: s.x + 150, y: s.y + 120 });
    // the Link tool writes the dependency into the equation
    await page.getByTitle("Link (L)").click();
    await drag(await center("birth_rate"), await center("births"));
    await expect.poll(async () => (await vars()).find((v) => v.id === "births")?.equation).toBe("0 + birth_rate");

    await node("births").click();
    await equation("equation", "population * birth_rate");
    await node("deaths").click();
    await equation("equation", "population / lifetime");
    await node("population").click();
    await equation("initial value", "1000");
    await field("unit", "people");
    await node("birth_rate").click();
    await equation("value", "0.03");
    await field("unit", "1/yr");
    await field("min", "0");
    await field("max", "0.1");
    await node("lifetime").click();
    await equation("value", "70");
    await field("unit", "yr");
    await expect.poll(async () => (await vars()).map((v) => [v.id, v.equation ?? v.initialValue ?? v.value, v.unit]).sort()).toEqual([
      ["birth_rate", "0.03", "1/yr"], ["births", "population * birth_rate", ""], ["deaths", "population / lifetime", ""],
      ["lifetime", "70", "yr"], ["population", "1000", "people"]]);
    expect((await vars()).find((v) => v.id === "birth_rate")?.limits).toEqual([0, 0.1]);   // both limits typed in a row stick
    await run();
    await node("population").click();                                   // the plot follows the selection
    await expect.poll(() => page.getByTestId("results-plot").locator(".u-legend").innerText()).toContain("population");
    expect(await page.locator(".res-runs li input[aria-label='run name']").first().inputValue()).toBe("Run 1");
    // nothing left over from teacup: no run compared, the time cursor at the end, no check result
    expect(await page.locator(".res-active").innerText()).toBe("Run 1");
    expect(await page.getByLabel("time", { exact: true }).evaluate((e) => (e as HTMLInputElement).value === (e as HTMLInputElement).max)).toBe(true);
    await page.getByRole("tab", { name: /^Problems/ }).click();
    await page.getByText("Builds the model and checks units.").waitFor();
    await page.getByRole("tab", { name: "Inspector" }).click();
  });

  it("6. an .mdl import: tidied once, the whole diagram in view, Ctrl+Z shows it as drawn", async () => {
    page.once("dialog", (d) => void d.accept());
    await page.getByTitle(/^Import/).click();
    const dialog = page.getByRole("dialog", { name: /Import an \.mdl/ });
    const folder = dialog.getByLabel("Folder", { exact: true });
    await folder.fill(`${env().home}/sketches`);
    await folder.press("Enter");
    await dialog.getByRole("option", { name: "workforce.mdl" }).click();
    await dialog.getByRole("button", { name: "Import" }).click();
    await dialog.waitFor({ state: "detached" });
    await page.getByRole("status").filter({ hasText: /The imported diagram had overlaps/ }).waitFor({ timeout: 20_000 });
    const map = (await page.locator(".sf-map").boundingBox())!;
    await expect.poll(async () => (await page.locator(".sf-map .react-flow__node").evaluateAll((els) =>
      els.map((e) => { const r = e.getBoundingClientRect(); return [r.left, r.top, r.right, r.bottom]; })))
      .every(([l, t, r, b]) => l >= map.x - 2 && t >= map.y - 2 && r <= map.x + map.width + 2 && b <= map.y + map.height + 2), { timeout: 10_000 }).toBe(true);
    await page.locator(".sf-map .react-flow__pane").click({ position: { x: 5, y: 5 } });
    const v0 = (await engineProject()).version;
    await page.keyboard.press("ControlOrMeta+z");
    await expect.poll(async () => (await engineProject()).version).toBeGreaterThan(v0);
    await page.keyboard.press("ControlOrMeta+Shift+z");
    await run();
  });

  it("6b. another model opened: a message about the map of the previous one goes", async () => {
    await node("hiring").click();
    await page.getByRole("button", { name: "Tidy overlaps" }).click();
    await page.locator(".sf-map-hint").waitFor();
    page.once("dialog", (d) => void d.accept());                     // "continue without saving?"
    await page.getByTitle(/^Open…/).click();
    const open = page.getByRole("dialog", { name: "Open a model" });
    const folder = open.getByLabel("Folder", { exact: true });
    await folder.fill(`${env().home}/models/arrays`);
    await folder.press("Enter");
    await open.getByRole("button", { name: /Open this folder/ }).click();
    await open.waitFor({ state: "detached" });
    await page.locator(".tb-project", { hasText: "arrays" }).waitFor();
    expect(await page.locator(".sf-map-hint").count()).toBe(0);
    await resetEngine("workforce-import");                              // back to the import for the lens
    await page.locator(".tb-project", { hasText: /workforce/ }).waitFor();
    await node("hiring").waitFor();
    await run();
  });

  it("7. a lens: what drives a variable", async () => {
    await node("hiring").click();
    await page.getByRole("button", { name: /^Lenses/ }).click();
    await page.getByRole("button", { name: /What drives this/ }).click();
    const lens = page.getByRole("dialog", { name: "Lens" });
    await expect.poll(() => lens.locator(".react-flow__node").count(), { timeout: 15_000 }).toBeGreaterThan(2);   // laid out by ELK
    await page.getByRole("button", { name: /Loops through this/ }).click();
    await page.getByText(/loops? through hiring/).waitFor();
    await lens.getByTitle("Close").click();
    await lens.waitFor({ state: "detached" });
  });

  it("8. export: the CSV link is the long table", async () => {
    const href = await page.locator(".res-runs li").first().getByText("CSV", { exact: true }).getAttribute("href");
    expect(href).toContain("layout=long");
    const csv = await (await page.request.get(new URL(href!, env().app).href)).text();
    expect(csv.split("\n")[0]).toBe("variable,element,time,value");
  });

  it("9. save as, reopen: the layout is kept", async () => {
    await page.getByTitle("Save as…").click();
    const dialog = page.getByRole("dialog", { name: "Save as" });
    const folder = dialog.getByLabel("Folder", { exact: true });
    await folder.fill(`${env().home}/saved`);
    await folder.press("Enter");
    await dialog.locator(".fd-name input").fill("demo_workforce");
    await dialog.getByRole("button", { name: "Save here" }).click();
    await dialog.waitFor({ state: "detached" });
    await expect.poll(() => page.getByTestId("save-state").innerText()).toMatch(/^saved/);
    const before = (await engineProject()).layout.nodes.hiring;
    await page.getByTitle(/^Open…/).click();
    const open = page.getByRole("dialog", { name: "Open a model" });
    await open.getByLabel("Folder", { exact: true }).fill(`${env().home}/saved/demo_workforce`);
    await open.getByLabel("Folder", { exact: true }).press("Enter");
    await open.getByRole("button", { name: /Open this folder/ }).click();
    await open.waitFor({ state: "detached" });
    await node("hiring").waitFor();
    expect((await engineProject()).layout.nodes.hiring).toEqual(before);
  });

  it("10. focus mode, the theme, the overview map", async () => {
    await page.getByTitle(/^Focus map/).click();
    await expect.poll(() => page.locator(".app").getAttribute("class")).toContain("focus");
    await page.getByTitle(/^Focus map/).click();
    const theme = page.getByRole("button", { name: /^theme:/ });
    while ((await theme.innerText()) !== "theme: dark") await theme.click();
    expect(await page.evaluate(() => document.documentElement.dataset.theme)).toBe("dark");
    while ((await theme.innerText()) !== "theme: light") await theme.click();
    expect(await page.evaluate(() => document.documentElement.dataset.theme)).toBe("light");
    // Auto layout → Whole map, then the view fits the model: all in view, so no overview
    await page.getByRole("button", { name: "Auto layout" }).click();
    await page.getByRole("menuitem", { name: /Whole map/ }).click();
    await page.locator(".sf-map-hint", { hasText: /Laid out \d+ variables/ }).waitFor();
    await page.getByTitle("fit view").click();
    await expect.poll(() => page.locator(".react-flow__minimap").count()).toBe(0);
    for (let i = 0; i < 4; i++) await page.getByTitle("zoom in").click();
    await page.locator(".react-flow__minimap").waitFor();
  });
});
