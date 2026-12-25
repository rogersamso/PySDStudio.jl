// copy_variables, paste_fragment, duplicate_variables against the mock engine (teacup).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ChildProcess } from "node:child_process";
import { connectClient, startMock, stopMock } from "./helpers.js";

let URL = "";
let mock: ChildProcess;
let c: Awaited<ReturnType<typeof connectClient>>;
const project = async () => (await fetch(`${URL}/api/project`)).json();
const ids = async () => (await project()).doc.variables.map((v: { id: string }) => v.id) as string[];

beforeAll(async () => {
  ({ child: mock, url: URL } = await startMock());
  c = await connectClient(URL);
});
afterAll(async () => {
  await c?.close();
  stopMock(mock);
});

describe("copy and paste tools", () => {
  it("copy_variables gives a fragment that paste_fragment adds, renamed, as one undo step", async () => {
    const r = await c.call("copy_variables", { ids: ["heat_loss_to_room", "characteristic_time"] });
    expect(r.isError).toBe(false);
    expect(r.text).toMatch(/Fragment with 2 variables/);
    const json = r.text.slice(r.text.indexOf("{"));
    expect(JSON.parse(json).format).toBe("pysdstudio-fragment/1");
    const p = await c.call("paste_fragment", { fragment: json });
    expect(p.isError).toBe(false);
    expect(p.text).toMatch(/Added: heat_loss_to_room_2, characteristic_time_2/);
    expect(p.text).toMatch(/Renamed \(names were taken\): heat_loss_to_room → heat_loss_to_room_2/);
    const v = (await project()).doc.variables.find((x: { id: string }) => x.id === "heat_loss_to_room_2");
    expect(v.equation).toBe("(teacup_temperature - room_temperature) / characteristic_time_2");
    await c.call("undo");
    expect(await ids()).not.toContain("heat_loss_to_room_2");
    // as an object, into a given component
    const q = await c.call("paste_fragment", { fragment: JSON.parse(json), component: "teacup_view" });
    expect(q.text).toMatch(/Added: heat_loss_to_room_2/);
    await c.call("undo");
  });

  it("duplicate_variables copies whole components too; names the model lacks are reported", async () => {
    let r = await c.call("duplicate_variables", { components: ["teacup_view"] });
    expect(r.isError).toBe(false);
    expect(r.text).toMatch(/new components: teacup_view_2/);
    await c.call("undo");
    // into a new model: the names it uses are missing there
    const frag = await c.call("copy_variables", { ids: ["heat_loss_to_room"] });
    await c.call("new_model", { name: "other" });
    r = await c.call("paste_fragment", { fragment: frag.text.slice(frag.text.indexOf("{")) });
    expect(r.text).toMatch(/Added: heat_loss_to_room\./);
    expect(r.text).toMatch(/warning: `heat_loss_to_room` uses `teacup_temperature`, `room_temperature`, `characteristic_time`, not in this model/);
  });

  it("refuses what it can't copy or paste", async () => {
    expect((await c.call("copy_variables", {})).text).toMatch(/Give ids/);
    expect((await c.call("copy_variables", { ids: ["nope"] })).text).toMatch(/No variable "nope"/);
    expect((await c.call("duplicate_variables", { components: ["nope"] })).text).toMatch(/No component "nope"/);
    const bad = await c.call("paste_fragment", { fragment: "{not json" });
    expect(bad.isError).toBe(true);
    expect(bad.text).toMatch(/not JSON/);
    expect((await c.call("paste_fragment", { fragment: { format: "x" } })).isError).toBe(true);
  });
});
