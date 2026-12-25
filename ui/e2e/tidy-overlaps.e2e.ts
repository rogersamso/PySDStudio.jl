// Journey: an imported diagram with overlapping symbols is tidied once (one undoable step, the
// layout kept); a hand-made layout is never moved by itself; "Tidy overlaps" on a selection.
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import type { Page } from "playwright";
import type { Project } from "../src/doc/types";
import { nodeSize } from "../src/canvas/geometry";
import { layoutMetrics } from "../src/canvas/layoutMetrics";
import { countOverlaps, overlapBoxes } from "../src/canvas/tidyOverlaps";
import { closeBrowser, engineProject, env, openApp, resetEngine, viewSettled } from "./helpers";

let page: Page;
beforeEach(async () => { await resetEngine("teacup"); page = await openApp(); });
afterEach(async () => { await page.context().close(); });
afterAll(async () => { await closeBrowser(); });

const shots = process.env.E2E_SHOTS ?? path.resolve("test-results");
const overlaps = (p: Project) => countOverlaps(overlapBoxes(p, new Map(p.doc.variables.map((v) => [v.id, v])), { all: true }));
const original = JSON.parse(fs.readFileSync(path.resolve("../test/fixtures/workforce-import.project.json"), "utf8")) as Project;

async function importSketch(page: Page) {
  await page.getByTitle(/^Import/).click();
  const dialog = page.getByRole("dialog", { name: /Import an \.mdl/ });
  const folder = page.getByLabel("Folder", { exact: true });
  await folder.fill(`${env().home}/sketches`);
  await folder.press("Enter");
  await dialog.getByRole("option", { name: "workforce.mdl" }).dblclick();
  await dialog.waitFor({ state: "detached" });
}

describe("tidy overlaps", () => {
  it("an import with overlaps: tidied once; undo shows the diagram as drawn, redo tidies again", async () => {
    expect(overlaps(original)).toBeGreaterThan(5);
    await importSketch(page);
    await page.getByRole("status").filter({ hasText: /The imported diagram had overlaps: moved \d+ symbols apart/ }).waitFor({ timeout: 20_000 });
    await expect.poll(async () => overlaps(await engineProject())).toBe(0);
    const tidied = (await engineProject()) as Project;
    // the author's layout is kept: every symbol stays near where it was drawn
    for (const [id, q] of Object.entries(tidied.layout.nodes)) {
      const o = original.layout.nodes[id];
      if (o) expect(Math.hypot(q.x - o.x, q.y - o.y)).toBeLessThan(120);
    }
    await page.waitForTimeout(500);
    await page.locator(".app-canvas").screenshot({ path: path.join(shots, "tidy-overlaps-after.png") });

    // one step: undo puts the diagram back as it was drawn
    await page.locator(".sf-map .react-flow__pane").click({ position: { x: 5, y: 5 } });
    await page.keyboard.press("ControlOrMeta+z");
    await expect.poll(async () => overlaps(await engineProject())).toBe(overlaps(original));
    const back = (await engineProject()) as Project;
    for (const [id, o] of Object.entries(original.layout.nodes)) expect([id, back.layout.nodes[id].x, back.layout.nodes[id].y]).toEqual([id, o.x, o.y]);
    await page.waitForTimeout(500);
    const hide = await page.addStyleTag({ content: ".sf-map-hint { display: none }" });   // the message is about the tidy
    await page.locator(".app-canvas").screenshot({ path: path.join(shots, "tidy-overlaps-before.png") });
    await hide.evaluate((el) => (el as Element).remove());
    // …and it isn't tidied again by itself
    await page.waitForTimeout(800);
    expect(overlaps(await engineProject())).toBe(overlaps(original));
    await page.keyboard.press("ControlOrMeta+Shift+z");
    await expect.poll(async () => overlaps(await engineProject())).toBe(0);
  });

  it("a hand-made layout stays as it is; Tidy overlaps on a selection moves only that", async () => {
    await page.locator('.react-flow__node[data-id="cup_volume"]').waitFor();
    await page.waitForTimeout(600);
    const before = (await engineProject()) as Project;
    // drag cup volume onto cooling effect: an overlap made by hand stays until asked
    const cup = page.locator('.react-flow__node[data-id="cup_volume"]');
    const cool = page.locator('.react-flow__node[data-id="cooling_effect"]');
    const a = (await cup.boundingBox())!, b = (await cool.boundingBox())!;
    await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
    await page.mouse.down();
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2 + 24, { steps: 8 });
    await page.mouse.up();
    await expect.poll(async () => overlaps(await engineProject())).toBeGreaterThan(overlaps(before));
    await page.waitForTimeout(600);
    const dragged = (await engineProject()) as Project;
    expect(overlaps(dragged)).toBeGreaterThan(0);
    // asked: Tidy overlaps with cup volume selected moves cup volume only
    await cup.click();
    await page.getByRole("button", { name: "Tidy overlaps" }).click();
    await page.getByRole("status").filter({ hasText: /Moved 1 symbol apart/ }).waitFor();
    await expect.poll(async () => overlaps(await engineProject())).toBe(0);
    const after = (await engineProject()) as Project;
    for (const id of Object.keys(before.layout.nodes)) {
      if (id !== "cup_volume") expect(after.layout.nodes[id]).toEqual(dragged.layout.nodes[id]);
    }
    // nothing left to do
    await page.getByRole("button", { name: "Tidy overlaps" }).click();
    await page.getByRole("status").filter({ hasText: "No overlaps here" }).waitFor();
  });

  it("a tank dragged onto its valve: Tidy overlaps moves it back beside the valve, level, and the pipe runs straight", async () => {
    const tank = page.locator('.react-flow__node[data-id="teacup_temperature"]');
    const valve = page.locator('.react-flow__node[data-id="heat_loss_to_room"]');
    await valve.waitFor();
    await viewSettled(page);
    const before = (await engineProject()) as Project;
    const a = (await tank.boundingBox())!, b = (await valve.boundingBox())!;
    await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
    await page.mouse.down();
    await page.mouse.move(b.x + b.width / 2 - 20, b.y + b.height / 2 + 6, { steps: 8 });
    await page.mouse.up();
    await expect.poll(async () => overlaps(await engineProject())).toBeGreaterThan(overlaps(before));
    await page.waitForTimeout(600);
    const dragged = (await engineProject()) as Project;
    await tank.click({ position: { x: 12, y: 12 } });   // (its middle is under the valve)
    await page.getByRole("button", { name: "Tidy overlaps" }).click();
    await page.getByRole("status").filter({ hasText: /Moved 1 symbol apart/ }).waitFor();
    await expect.poll(async () => overlaps(await engineProject())).toBe(0);
    const after = (await engineProject()) as Project;
    const t = after.layout.nodes.teacup_temperature, v = after.layout.nodes.heat_loss_to_room;
    // the valve stayed; the tank went back left of it (not above or below), as level as it was dropped
    expect(v).toEqual(dragged.layout.nodes.heat_loss_to_room);
    expect(t.y).toBe(dragged.layout.nodes.teacup_temperature.y);
    expect(t.x).toBeLessThan(v.x);
    // and the pipe doesn't go round the tank
    const vars = new Map(after.doc.variables.map((x) => [x.id, x]));
    const at = (id: string) => (id.startsWith("cloud:") ? after.layout.clouds[id.slice(6)] : after.layout.nodes[id]);
    const m = layoutMetrics(vars, [...vars.keys()], at, { size: (x) => nodeSize(x, after.layout.nodes[x.id]), pipe: (f) => after.layout.flows[f]?.points });
    expect(m.detours).toBe(0);
  });
});
