// Copy and paste, the pure parts: fragments, reading them back, repeated pastes, the clipboard.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Project } from "../doc/types";
import { fixture } from "../test/fixtures";
import {
  FRAGMENT_FORMAT, PASTE_STEP, buildFragment, fragmentCentre, mentionsUnit, nextSpot, parseFragment, pending, readClipboard,
  recalled, remember, resetSpots, selectionMembers, writeClipboard,
} from "./clipboard";

describe("selectionMembers", () => {
  it("takes variables once and whole regions with their variables", () => {
    const p = fixture("teacup");
    expect(selectionMembers(p, ["room_temperature", "room_temperature", "nope"])).toEqual({ ids: ["room_temperature"], components: [] });
    const all = selectionMembers(p, ["region:teacup_view", "room_temperature"]);
    expect(all.components).toEqual(["teacup_view"]);
    expect(all.ids.length).toBe(p.doc.variables.length);
    // a view region (layout only) gives its variables, no component
    const a = fixture("arrays");
    const view = selectionMembers(a, ["region:view:Population"]);
    expect(view.components).toEqual([]);
    expect(view.ids.length).toBeGreaterThan(0);
    expect(view.ids.every((id) => a.layout.nodes[id]?.region === "view:Population")).toBe(true);
  });
});

describe("buildFragment", () => {
  it("keeps equations and layout, drops deps, leaves the stock behind as a cloud", () => {
    const p = fixture("teacup");
    p.doc.variables.find((v) => v.id === "heat_loss_to_room")!.deps = ["x"];
    p.layout.links["room_temperature->heat_loss_to_room"] = { bend: 0.2 };
    p.layout.links["smoothed_loss->room_temperature"] = { bend: 0.1 };
    const f = buildFragment(p, ["heat_loss_to_room", "room_temperature"])!;
    expect(f.format).toBe(FRAGMENT_FORMAT);
    expect(f.model).toBe("teacup");
    expect(f.variables.map((v) => v.id)).toEqual(["heat_loss_to_room", "room_temperature"]);
    expect(f.variables[0].deps).toBeUndefined();
    expect(f.variables[0].equation).toBe("(teacup_temperature - room_temperature) / characteristic_time");
    expect(f.layout.nodes.heat_loss_to_room).toEqual({ x: 620, y: 230 });
    expect(f.layout.flows.heat_loss_to_room).toEqual(p.layout.flows.heat_loss_to_room);
    expect(f.layout.clouds["heat_loss_to_room:source"]).toEqual({ x: 360, y: 230 });   // where the stock is
    expect(f.layout.clouds["heat_loss_to_room:sink"]).toEqual(p.layout.clouds["heat_loss_to_room:sink"]);
    expect(Object.keys(f.layout.links)).toEqual(["room_temperature->heat_loss_to_room"]);
    expect(f.components).toEqual([]);
  });

  it("a stock keeps only the flows copied with it", () => {
    const p = fixture("teacup");
    expect(buildFragment(p, ["teacup_temperature"])!.variables[0].outflows).toEqual([]);
    const f = buildFragment(p, ["teacup_temperature", "heat_loss_to_room"])!;
    expect(f.variables[0].outflows).toEqual(["heat_loss_to_room"]);
    expect(f.layout.clouds["heat_loss_to_room:source"]).toBeUndefined();
  });

  it("uses positions not yet saved, and a whole region", () => {
    const p = fixture("teacup");
    p.layout.regions.teacup_view = { x: 0, y: 0, w: 900, h: 500, title: "Teacup" };
    const f = buildFragment(p, ["region:teacup_view"], (id) => (id === "cup_volume" ? { x: 1, y: 2 } : undefined))!;
    expect(f.layout.nodes.cup_volume).toEqual({ x: 1, y: 2 });
    expect(f.components.map((c) => c.id)).toEqual(["teacup_view"]);
    expect(f.layout.regions.teacup_view).toEqual(p.layout.regions.teacup_view);
    // a variable with no position at all
    delete p.layout.nodes.cup_volume;
    expect(buildFragment(p, ["cup_volume"])!.layout.nodes).toEqual({});
  });

  it("brings the dimensions used, subrange parents first, and the custom units named", () => {
    const p: Project = fixture("teacup");
    p.doc.dimensions = [
      { name: "cup", elements: ["small", "big"] },
      { name: "tiny", elements: ["small"], subrangeOf: "cup" },
      { name: "unused", elements: ["x"] },
    ];
    p.doc.variables.find((v) => v.id === "cup_volume")!.dims = ["tiny"];
    p.doc.units = [{ symbol: "Cup", name: "Cup", definition: "" }, { symbol: "Mug", name: "Mug", definition: "" }];
    p.doc.variables.find((v) => v.id === "cup_volume")!.unit = "Cup/minute";
    const f = buildFragment(p, ["cup_volume"])!;
    expect(f.dimensions.map((d) => d.name)).toEqual(["cup", "tiny"]);
    expect(f.units.map((u) => u.symbol)).toEqual(["Cup"]);
    // two plain dimensions: by name
    p.doc.variables.find((v) => v.id === "cup_volume")!.dims = ["unused", "cup"];
    expect(buildFragment(p, ["cup_volume"])!.dimensions.map((d) => d.name)).toEqual(["cup", "unused"]);
  });

  it("nothing to copy: null", () => {
    expect(buildFragment(fixture("teacup"), ["nope"])).toBeNull();
  });

  it("units are matched as whole words", () => {
    expect(mentionsUnit("Widget/Day", "Day")).toBe(true);
    expect(mentionsUnit("Widgets", "Widget")).toBe(false);
    expect(mentionsUnit("m^2", "m")).toBe(true);
    expect(mentionsUnit("1/(Widget*Day)", "Widget")).toBe(true);
  });
});

describe("parseFragment", () => {
  it("reads a fragment back; anything else is null", () => {
    const f = buildFragment(fixture("teacup"), ["room_temperature"])!;
    expect(parseFragment(JSON.stringify(f))).toEqual(f);
    expect(parseFragment("  " + JSON.stringify(f))).toEqual(f);
    expect(parseFragment(null)).toBeNull();
    expect(parseFragment("")).toBeNull();
    expect(parseFragment("population ~ births")).toBeNull();
    expect(parseFragment("{not json")).toBeNull();
    expect(parseFragment("{\"format\": \"other\", \"variables\": []}")).toBeNull();
    expect(parseFragment("{\"format\": \"pysdstudio-fragment/1\"}")).toBeNull();
    expect(parseFragment("null")).toBeNull();
    // missing parts get their empty defaults
    const bare = parseFragment(JSON.stringify({ format: FRAGMENT_FORMAT, variables: [] }))!;
    expect(bare).toEqual({ format: FRAGMENT_FORMAT, model: undefined, variables: [], components: [], dimensions: [], units: [],
      layout: { nodes: {}, flows: {}, clouds: {}, links: {}, regions: {} } });
  });

  it("the centre of a fragment's nodes", () => {
    const f = buildFragment(fixture("teacup"), ["room_temperature", "characteristic_time"])!;
    expect(fragmentCentre(f)).toEqual({ x: 550, y: 380 });
    expect(fragmentCentre({ ...f, layout: { ...f.layout, nodes: {} } })).toBeNull();
  });
});

describe("nextSpot", () => {
  beforeEach(() => resetSpots());
  it("steps aside on repeats at the same spot, starts over elsewhere or for other content", () => {
    const at = { x: 100, y: 100 };
    expect(nextSpot("a", at)).toEqual(at);
    expect(nextSpot("a", at)).toEqual({ x: 100 + PASTE_STEP, y: 100 + PASTE_STEP });
    expect(nextSpot("a", { x: 100.5, y: 100 })).toEqual({ x: 101 + 2 * PASTE_STEP, y: 100 + 2 * PASTE_STEP });
    expect(nextSpot("b", at)).toEqual(at);
    expect(nextSpot("b", { x: 300, y: 0 })).toEqual({ x: 300, y: 0 });
    // Duplicate: aside from the first one
    expect(nextSpot("c", at, 1)).toEqual({ x: 130, y: 130 });
    expect(nextSpot("c", at, 1)).toEqual({ x: 160, y: 160 });
  });
  it("counts a spot a few pixels away (a view refitted between two pastes) as the same", () => {
    expect(nextSpot("a", { x: 100, y: 100 })).toEqual({ x: 100, y: 100 });
    expect(nextSpot("a", { x: 106, y: 105 })).toEqual({ x: 106 + PASTE_STEP, y: 105 + PASTE_STEP });
    expect(nextSpot("a", { x: 130, y: 105 })).toEqual({ x: 130, y: 105 });   // farther: starts over
  });
});

describe("the clipboard", () => {
  const nav = navigator as unknown as { clipboard?: unknown };
  const saved = nav.clipboard;
  afterEach(() => {
    Object.defineProperty(navigator, "clipboard", { value: saved, configurable: true });
    localStorage.clear();
    vi.restoreAllMocks();
  });
  const setClipboard = (c: unknown) => Object.defineProperty(navigator, "clipboard", { value: c, configurable: true });

  it("remembers the last copy in the app and the browser storage", () => {
    remember("one");
    expect(recalled()).toBe("one");
    expect(localStorage.getItem("pysdstudio-clipboard")).toBe("one");
    localStorage.clear();
    expect(recalled()).toBe("one");             // this tab's memory
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => { throw new Error("denied"); });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("full"); });
    remember("two");
    expect(recalled()).toBe("two");
  });

  it("writes with the Clipboard API when it may", async () => {
    const writeText = vi.fn(async () => {});
    setClipboard({ writeText });
    expect(await writeClipboard("hello")).toBe(true);
    expect(writeText).toHaveBeenCalledWith("hello");
    expect(recalled()).toBe("hello");
  });

  it("falls back to the copy event of execCommand, then to the app's copy", async () => {
    setClipboard({ writeText: vi.fn(async () => { throw new Error("not allowed"); }) });
    // a copy listener takes the pending text (as copyPaste.ts does)
    const exec = vi.fn(() => { pending.text = null; return true; });
    Object.defineProperty(document, "execCommand", { value: exec, configurable: true });
    expect(await writeClipboard("a")).toBe(true);
    expect(pending.text).toBeNull();
    // nobody took it: only the app has it
    exec.mockImplementation(() => true);
    expect(await writeClipboard("b")).toBe(false);
    expect(recalled()).toBe("b");
    exec.mockImplementation(() => { throw new Error("no"); });
    setClipboard(undefined);
    expect(await writeClipboard("c")).toBe(false);
    expect(pending.text).toBeNull();
  });

  it("reads a fragment from the system clipboard, else the app's copy", async () => {
    const f = JSON.stringify(buildFragment(fixture("teacup"), ["room_temperature"]));
    setClipboard({ readText: vi.fn(async () => f) });
    expect(await readClipboard()).toBe(f);
    remember("mine");
    setClipboard({ readText: vi.fn(async () => "some other text") });
    expect(await readClipboard()).toBe("mine");
    setClipboard({ readText: vi.fn(async () => { throw new Error("denied"); }) });
    expect(await readClipboard()).toBe("mine");
    setClipboard(undefined);
    expect(await readClipboard()).toBe("mine");
  });
});
