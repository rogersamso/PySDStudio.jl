// Copy, cut, paste and duplicate: the actions (buttons, menus) and the keyboard's clipboard events.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("../api/client", () => import("../test/api"));
import type { Fragment, Op, OpsAnswer, PasteResult } from "../doc/types";
import { useProject } from "../store/project";
import { seed } from "../test/fixtures";
import { useCanvas } from "./state";
import { deleteOps } from "./keys";
import { parseFragment, pending, recalled, remember, resetSpots } from "./clipboard";
import {
  copySelection, copyText, cutOps, cutSelection, duplicateSelection, installClipboard, pasteClipboard, pasteFragment, pasteSummary,
  pasteText, registerMap, selectionFragment,
} from "./copyPaste";

let calls: Op[][];
let answer: PasteResult | null;
const said = () => useCanvas.getState().notice?.text;

function spy() {
  calls = [];
  const send = vi.fn(async (ops: Op[]): Promise<OpsAnswer | null> => {
    calls.push(ops);
    return { version: 1, applied: ops, patch: {}, results: ops.map((o) => (o.op === "paste" ? answer : null)) };
  });
  useProject.setState({ send });
  return send;
}

const nav = navigator as unknown as { clipboard?: unknown };
const savedClipboard = nav.clipboard;
const setClipboard = (c: unknown) => Object.defineProperty(navigator, "clipboard", { value: c, configurable: true });

beforeEach(() => {
  seed("teacup");
  spy();
  answer = { ids: ["room_temperature_2"], components: [], renamed: { room_temperature: "room_temperature_2" }, notes: [] };
  useCanvas.setState({ notice: null, placed: {} });
  resetSpots();
  localStorage.clear();
  setClipboard(undefined);
});
afterEach(() => { setClipboard(savedClipboard); });

describe("copy", () => {
  it("builds the selection's fragment, with positions placed but not saved", () => {
    expect(copyText([])).toBeNull();
    useProject.getState().select(["room_temperature"]);
    useCanvas.setState({ placed: { room_temperature: { x: 5, y: 6 } } });
    const f = selectionFragment()!;
    expect(f.variables.map((v) => v.id)).toEqual(["room_temperature"]);
    expect(f.layout.nodes.room_temperature).toEqual({ x: 5, y: 6 });
    expect(parseFragment(copyText())).toEqual(f);
    useProject.setState({ project: null });
    expect(selectionFragment()).toBeNull();
  });

  it("a button copies to the clipboard (the app's copy when the system's can't)", async () => {
    const writeText = vi.fn(async (_text: string) => {});
    setClipboard({ writeText });
    useProject.getState().select(["room_temperature", "characteristic_time"]);
    expect(await copySelection()).toBe(true);
    expect(parseFragment(writeText.mock.calls[0][0])!.variables).toHaveLength(2);
    expect(said()).toBe("Copied 2 variables");
    setClipboard(undefined);
    expect(await copySelection(["room_temperature"])).toBe(true);
    expect(parseFragment(recalled())!.variables).toHaveLength(1);
    expect(said()).toBe("Copied 1 variable");
    expect(await copySelection([])).toBe(false);
    expect(said()).toMatch(/Select something to copy/);
  });
});

describe("cut", () => {
  it("copies, then deletes with the delete operations (a region with its variables)", async () => {
    useProject.getState().select(["room_temperature"]);
    expect(await cutSelection()).toBe(true);
    expect(calls[0]).toEqual(deleteOps(["room_temperature"]));
    expect(useProject.getState().selection).toEqual([]);
    expect(parseFragment(recalled())!.variables[0].id).toBe("room_temperature");
    expect(said()).toBe("Cut 1 variable");
    // a whole region: its variables first, then the component
    const ops = cutOps(["region:teacup_view"]);
    expect(ops.filter((o) => o.op === "deleteVariable")).toHaveLength(useProject.getState().project!.doc.variables.length);
    expect(ops.some((o) => o.op === "deleteComponent" && o.id === "teacup_view")).toBe(true);
    expect(useProject.getState().error).toBeNull();
    expect(await cutSelection([])).toBe(false);
    expect(said()).toMatch(/Select something to cut/);
    useProject.setState({ project: null });
    expect(cutOps(["room_temperature"])).toEqual([]);
  });

  it("keeps the selection when the engine refuses", async () => {
    useProject.setState({ send: vi.fn(async () => null) });
    useProject.getState().select(["room_temperature"]);
    await cutSelection();
    expect(useProject.getState().selection).toEqual(["room_temperature"]);
  });
});

describe("paste", () => {
  const frag = (): Fragment => selectionFragment(["room_temperature", "characteristic_time"])!;

  it("sends one paste op at the map's anchor and target, selects what came, says what happened", async () => {
    const off = registerMap({ anchor: (w) => (w === "pointer" ? { x: 10, y: 20 } : { x: 500, y: 500 }), target: () => ({ component: "teacup_view", region: "view:A" }) });
    answer = { ids: ["a_2", "b"], components: ["c_2"], renamed: { a: "a_2" }, notes: [{ severity: "warning", message: "`b` uses `z`, not in this model" }] };
    expect(await pasteFragment(frag(), "pointer")).toBe(true);
    expect(calls[0]).toEqual([{ op: "paste", fragment: frag(), component: "teacup_view", region: "view:A", at: { x: 10, y: 20 } }]);
    expect(useProject.getState().selection).toEqual(["a_2", "b", "region:c_2"]);
    expect(said()).toBe("Pasted 2 variables in 1 new region; renamed a → a_2; `b` uses `z`, not in this model");
    // again at the same spot: aside
    await pasteFragment(frag(), "pointer");
    expect((calls[1][0] as Extract<Op, { op: "paste" }>).at).toEqual({ x: 40, y: 50 });
    // the centre of the view; a given point
    await pasteFragment(frag(), "centre");
    expect((calls[2][0] as Extract<Op, { op: "paste" }>).at).toEqual({ x: 500, y: 500 });
    await pasteFragment(frag(), { x: 7, y: 8 });
    expect((calls[3][0] as Extract<Op, { op: "paste" }>).at).toEqual({ x: 7, y: 8 });
    off();
  });

  it("without the map: where the fragment was, the engine's default component", async () => {
    await pasteFragment(frag(), "pointer");
    expect(calls[0][0]).toEqual({ op: "paste", fragment: frag(), at: { x: 550, y: 380 } });
    // no positions at all: no `at` (the engine places it, the map lays it out)
    const f = { ...frag(), layout: { ...frag().layout, nodes: {} } };
    await pasteFragment(f, "pointer");
    expect(calls[1][0]).toEqual({ op: "paste", fragment: f });
  });

  it("nothing to paste, no project, refused", async () => {
    expect(await pasteFragment({ ...frag(), variables: [] }, "centre")).toBe(false);
    expect(said()).toBe("Nothing to paste");
    useProject.setState({ send: vi.fn(async () => null) });
    expect(await pasteFragment(frag(), "centre")).toBe(false);
    useProject.setState({ project: null });
    expect(await pasteFragment(frag(), "centre")).toBe(false);
  });

  it("text that isn't a fragment is refused with a message", async () => {
    expect(await pasteText("hello", "centre")).toBe(false);
    expect(said()).toMatch(/no model fragment/);
    expect(calls).toHaveLength(0);
  });

  it("a button pastes the system clipboard, else the app's copy", async () => {
    setClipboard({ readText: vi.fn(async () => JSON.stringify(frag())) });
    expect(await pasteClipboard()).toBe(true);
    setClipboard(undefined);
    remember(JSON.stringify(frag()));
    expect(await pasteClipboard({ x: 1, y: 1 })).toBe(true);
    expect(calls).toHaveLength(2);
  });

  it("the summary lists a few renames and notes", () => {
    const renamed = Object.fromEntries(["a", "b", "c", "d", "e"].map((x) => [x, x + "_2"]));
    const notes = ["n1", "n2", "n3", "n4"].map((message) => ({ severity: "info" as const, message }));
    expect(pasteSummary({ ids: ["x"], components: [], renamed, notes }))
      .toBe("Pasted 1 variable; renamed a → a_2, b → b_2, c → c_2 and 2 more; n1; n2; 2 more notes");
  });

  it("a Duplicate names its copies instead of calling them renamed", () => {
    const none = { ids: ["a"], components: [], renamed: {}, notes: [] };
    expect(pasteSummary({ ...none, renamed: { birth_rate: "birth_rate_2" } }, "Duplicated")).toBe("Duplicated birth_rate → birth_rate_2");
    expect(pasteSummary(none, "Duplicated")).toBe("Duplicated 1 variable");
    // a region duplicated: its new name, the variables renamed inside it
    expect(pasteSummary({ ids: ["a_2", "b"], components: ["c_2"], renamed: { a: "a_2" }, notes: [] }, "Duplicated"))
      .toBe("Duplicated 2 variables in 1 new region; renamed a → a_2");
  });
});

describe("duplicate", () => {
  it("pastes the selection next to itself, never on top, without the clipboard", async () => {
    remember("mine");
    useProject.getState().select(["room_temperature", "characteristic_time"]);
    expect(await duplicateSelection()).toBe(true);
    expect((calls[0][0] as Extract<Op, { op: "paste" }>).at).toEqual({ x: 580, y: 410 });
    expect(useProject.getState().selection).toEqual(["room_temperature_2"]);    // the copy is selected
    expect(said()).toMatch(/^Duplicated /);
    await duplicateSelection(["room_temperature", "characteristic_time"]);
    expect((calls[1][0] as Extract<Op, { op: "paste" }>).at).toEqual({ x: 610, y: 440 });
    expect(recalled()).toBe("mine");
    expect(await duplicateSelection([])).toBe(false);
    expect(said()).toMatch(/Select something to duplicate/);
  });
});

describe("Ctrl/Cmd+C, X, V: clipboard events", () => {
  let off: () => void;
  beforeEach(() => { off = installClipboard(); });
  afterEach(() => { off(); document.body.innerHTML = ""; });

  /** A clipboard event as the browser sends it, with a clipboardData we can read. */
  function fire(type: "copy" | "cut" | "paste", target: EventTarget = document.body, text = "") {
    const store: Record<string, string> = { "text/plain": text };
    const e = new Event(type, { bubbles: true, cancelable: true }) as ClipboardEvent;
    Object.defineProperty(e, "clipboardData", { value: { setData: (k: string, v: string) => { store[k] = v; }, getData: (k: string) => store[k] ?? "" } });
    target.dispatchEvent(e);
    return { e, data: () => store["text/plain"] };
  }

  it("copy puts the selection's fragment on the clipboard", () => {
    useProject.getState().select(["room_temperature"]);
    const { e, data } = fire("copy");
    expect(e.defaultPrevented).toBe(true);
    expect(parseFragment(data())!.variables[0].id).toBe("room_temperature");
    expect(parseFragment(recalled())).not.toBeNull();
    expect(said()).toBe("Copied 1 variable");
  });

  it("nothing selected, typing, a panel, selected text: the browser's own copy", () => {
    expect(fire("copy").e.defaultPrevented).toBe(false);
    useProject.getState().select(["room_temperature"]);
    const input = document.createElement("input");
    document.body.appendChild(input);
    expect(fire("copy", input).e.defaultPrevented).toBe(false);
    const side = document.createElement("div");
    side.className = "app-side";
    const b = document.createElement("button");
    side.appendChild(b);
    document.body.appendChild(side);
    expect(fire("copy", b).e.defaultPrevented).toBe(false);
    const sel = vi.spyOn(document, "getSelection").mockReturnValue({ isCollapsed: false, toString: () => "some text" } as Selection);
    expect(fire("copy").e.defaultPrevented).toBe(false);
    sel.mockRestore();
  });

  it("a button's execCommand copy writes the pending text", () => {
    pending.text = "pending!";
    const { e, data } = fire("copy");
    expect(e.defaultPrevented).toBe(true);
    expect(data()).toBe("pending!");
    expect(pending.text).toBeNull();
  });

  it("cut copies and deletes", async () => {
    useProject.getState().select(["room_temperature"]);
    const { data } = fire("cut");
    expect(parseFragment(data())).not.toBeNull();
    await vi.waitFor(() => expect(calls[0]).toEqual(deleteOps(["room_temperature"])));
    expect(said()).toBe("Cut 1 variable");
  });

  it("paste sends the clipboard's fragment, at the pointer", async () => {
    const off2 = registerMap({ anchor: () => ({ x: 1, y: 2 }), target: () => ({}) });
    const text = copyText(["room_temperature"])!;
    const { e } = fire("paste", document.body, text);
    expect(e.defaultPrevented).toBe(true);
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0][0]).toMatchObject({ op: "paste", at: { x: 1, y: 2 } });
    // an empty clipboard (an image, say): the app's last copy
    remember(text);
    fire("paste", document.body, "");
    await vi.waitFor(() => expect(calls).toHaveLength(2));
    // other text: a message, nothing sent
    fire("paste", document.body, "hello");
    await vi.waitFor(() => expect(said()).toMatch(/no model fragment/));
    expect(calls).toHaveLength(2);
    off2();
  });

  it("paste is left alone while typing, and without a project", () => {
    const input = document.createElement("textarea");
    document.body.appendChild(input);
    expect(fire("paste", input, copyText(["room_temperature"])!).e.defaultPrevented).toBe(false);
    useProject.setState({ project: null });
    expect(fire("paste", document.body, "x").e.defaultPrevented).toBe(false);
  });
});
