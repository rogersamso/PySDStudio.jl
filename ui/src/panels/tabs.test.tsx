// The side panel's model-level tabs: model settings, dimensions, inputs, units, code blocks,
// diagnostics, components; and the side panel itself (tabs, resize, follows the selection).
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
vi.mock("../api/client", () => import("../test/api"));
import { api } from "../api/client";
import { useProject } from "../store/project";
import { useUi } from "../shell/ui";
import { seed, spySend } from "../test/fixtures";
import { ModelTab } from "./ModelTab";
import { DimensionsTab } from "./DimensionsTab";
import { InputsTab, UnitsTab } from "./InputsUnitsTabs";
import { CodeTab } from "./CodeTab";
import { DiagnosticsTab } from "./DiagnosticsTab";
import { ComponentsTab } from "./ComponentsTab";
import { SidePanel } from "./SidePanel";

const type = (el: HTMLElement, value: string) => {
  fireEvent.focus(el);
  fireEvent.change(el, { target: { value } });
  fireEvent.blur(el);
};

beforeEach(() => {
  vi.resetAllMocks();
  useUi.setState({ sideTab: "inspector", check: null });
});

describe("ModelTab", () => {
  it("edits the time settings, unit and numerics", () => {
    seed("teacup");
    const calls = spySend();
    render(<ModelTab />);
    type(screen.getByLabelText("stop"), "50");
    expect(calls.at(-1)).toEqual([{ op: "setTime", time: { stop: 50 } }]);
    type(screen.getByLabelText("time unit"), "minute");
    type(screen.getByLabelText("time unit"), "hr");
    expect(calls.at(-1)).toEqual([{ op: "setTime", time: { unit: "hr" } }]);
    fireEvent.click(within(screen.getByRole("radiogroup", { name: "numerics" })).getByText("python"));
    expect(calls.at(-1)).toEqual([{ op: "setNumerics", numerics: "python" }]);
    expect(screen.getByText(/steps of Δt/)).toBeTruthy();
    expect(screen.getByText("not saved yet")).toBeTruthy();
  });

  it("a setting can come from a variable, and back to a number", () => {
    seed("features");
    const calls = spySend();
    render(<ModelTab />);
    fireEvent.click(within(screen.getByRole("radiogroup", { name: "stop kind" })).getByText("variable"));
    fireEvent.change(screen.getByLabelText("stop variable"), { target: { value: "final_time" } });
    expect(calls.at(-1)).toEqual([{ op: "setTime", time: { stop: "final_time" } }]);
  });

  it("switching a variable setting to a number sends a default", () => {
    const p = seed("features");
    useProject.setState({ project: { ...p, doc: { ...p.doc, time: { ...p.doc.time, start: "final_time", stop: "final_time", dt: "final_time" } } } });
    const calls = spySend();
    render(<ModelTab />);
    for (const k of ["start", "stop", "dt"]) fireEvent.click(within(screen.getByRole("radiogroup", { name: `${k} kind` })).getByText("number"));
    expect(calls).toEqual([[{ op: "setTime", time: { start: 0 } }], [{ op: "setTime", time: { stop: 100 } }], [{ op: "setTime", time: { dt: 1 } }]]);
  });

  it("renders nothing without a project", () => {
    useProject.setState({ project: null });
    const { container } = render(<ModelTab />);
    expect(container.textContent).toBe("");
  });
});

describe("DimensionsTab", () => {
  it("lists dimensions, edits elements, subrange and description; deletes (asks when used)", () => {
    seed("features");
    const calls = spySend();
    render(<DimensionsTab />);
    fireEvent.click(screen.getAllByText("region")[0]);
    const els = screen.getByLabelText("elements");
    type(els, "north, south, north");
    expect(els.getAttribute("aria-invalid")).toBe("false");   // reverted after the invalid commit
    type(els, "north, south, east, west");
    expect(calls.at(-1)![0]).toMatchObject({ op: "setDimension", dimension: { name: "region", elements: ["north", "south", "east", "west"] } });
    type(screen.getByLabelText("description"), "Areas");
    expect(calls.at(-1)![0]).toMatchObject({ dimension: { description: "Areas" } });
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    fireEvent.click(screen.getByTitle("Delete region"));
    expect(confirm).toHaveBeenCalled();
    confirm.mockReturnValue(true);
    fireEvent.click(screen.getByTitle("Delete region"));
    expect(calls.at(-1)).toEqual([{ op: "deleteDimension", name: "region" }]);
    confirm.mockRestore();
  });

  it("warns about subrange elements not in the parent; can drop the subrange", () => {
    const p = seed("features");
    const coast = p.doc.dimensions.find((d) => d.name === "coast")!;
    useProject.setState({ project: { ...p, doc: { ...p.doc, dimensions: p.doc.dimensions.map((d) => d.name === "coast" ? { ...coast, subrangeOf: "region", elements: [...coast.elements, "moon"] } : d) } } });
    const calls = spySend();
    render(<DimensionsTab />);
    fireEvent.click(screen.getByText("coast"));
    expect(screen.getByText(/Not in region: moon/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText("subrange of"), { target: { value: "" } });
    expect(calls.at(-1)![0]).toMatchObject({ op: "setDimension" });
    expect((calls.at(-1)![0] as { dimension: object }).dimension).not.toHaveProperty("subrangeOf");
  });

  it("adds a dimension, and a subrange by picking the parent's elements", () => {
    seed("features");
    const calls = spySend();
    render(<DimensionsTab />);
    const add = screen.getByText(/Add dimension/);
    fireEvent.change(screen.getByLabelText("new dimension name"), { target: { value: "size" } });
    expect(add).toHaveProperty("disabled", true);
    fireEvent.change(screen.getByLabelText("new dimension elements"), { target: { value: "small large" } });
    fireEvent.click(add);
    expect(calls.at(-1)).toEqual([{ op: "setDimension", dimension: { name: "size", elements: ["small", "large"] } }]);
    fireEvent.change(screen.getByLabelText("new dimension name"), { target: { value: "north_only" } });
    fireEvent.change(screen.getByLabelText("new dimension parent"), { target: { value: "region" } });
    const region = useProject.getState().project!.doc.dimensions.find((d) => d.name === "region")!;
    const card = screen.getByText("New dimension").closest(".card") as HTMLElement;
    fireEvent.click(within(card).getByText(`:${region.elements[0]}`));
    fireEvent.click(within(card).getByText(`:${region.elements[1]}`));
    fireEvent.click(within(card).getByText(`:${region.elements[1]}`));
    fireEvent.click(add);
    expect(calls.at(-1)).toEqual([{ op: "setDimension", dimension: { name: "north_only", elements: [region.elements[0]], subrangeOf: "region" } }]);
  });

  it("says when there are none", () => {
    seed("components");
    render(<DimensionsTab />);
    expect(screen.getByText(/No dimensions/)).toBeTruthy();
  });
});

describe("InputsTab", () => {
  it("edits, renames (asks when used), deletes and adds input sheets", () => {
    const p = seed("features");
    const input = p.doc.inputs[0];
    const calls = spySend();
    render(<InputsTab />);
    type(screen.getByLabelText("file"), "other.xlsx");
    expect(calls.at(-1)).toEqual([{ op: "setInput", input: { ...input, file: "other.xlsx" } }]);
    type(screen.getByLabelText("sheet"), "S2");
    expect(calls.at(-1)).toEqual([{ op: "setInput", input: { ...input, sheet: "S2" } }]);
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    type(screen.getByLabelText("input name"), "scen2");
    expect(calls.length).toBe(2);
    confirm.mockReturnValue(true);
    type(screen.getByLabelText("input name"), "scen3");
    expect(calls.at(-1)).toEqual([{ op: "deleteInput", name: input.name }, { op: "setInput", input: { ...input, name: "scen3" } }]);
    fireEvent.click(screen.getByTitle(`Delete ${input.name}`));
    expect(calls.at(-1)).toEqual([{ op: "deleteInput", name: input.name }]);
    confirm.mockRestore();
    fireEvent.change(screen.getByLabelText("new input name"), { target: { value: "prices" } });
    fireEvent.change(screen.getByLabelText("new input file"), { target: { value: "p.xlsx" } });
    fireEvent.change(screen.getByLabelText("new input sheet"), { target: { value: "P" } });
    fireEvent.click(screen.getByText("Add"));
    expect(calls.at(-1)).toEqual([{ op: "setInput", input: { name: "prices", file: "p.xlsx", sheet: "P" } }]);
  });
});

describe("UnitsTab", () => {
  it("edits, deletes and adds custom units", () => {
    const p = seed("features");
    const u = p.doc.units[0];
    const calls = spySend();
    render(<UnitsTab />);
    type(screen.getAllByLabelText("unit name")[0], "People");
    expect(calls.at(-1)).toEqual([{ op: "setUnit", unit: { ...u, name: "People" } }]);
    type(screen.getAllByLabelText("definition")[0], "1");
    expect(calls.at(-1)).toEqual([{ op: "setUnit", unit: { ...u, definition: "1" } }]);
    fireEvent.click(screen.getByTitle(`Delete ${u.symbol}`));
    expect(calls.at(-1)).toEqual([{ op: "deleteUnit", symbol: u.symbol }]);
    fireEvent.change(screen.getByLabelText("new unit symbol"), { target: { value: "widget" } });
    fireEvent.click(screen.getByText("Add"));
    expect(calls.at(-1)).toEqual([{ op: "setUnit", unit: { symbol: "widget", name: "widget", definition: "" } }]);
  });
});

describe("CodeTab", () => {
  it("edits a block's file, deletes (asks), adds blocks with a free id", () => {
    const p = seed("features");
    const b = p.doc.code[0];
    const calls = spySend();
    render(<CodeTab />);
    expect(screen.getByLabelText(`code block ${b.id}`)).toBeTruthy();
    type(screen.getByLabelText("file"), "helpers.jl");
    expect(calls.at(-1)).toEqual([{ op: "setCode", block: { ...b, file: "helpers.jl" } }]);
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    fireEvent.click(screen.getByTitle("Delete block"));
    expect(calls.length).toBe(1);
    confirm.mockReturnValue(true);
    fireEvent.click(screen.getByTitle("Delete block"));
    expect(calls.at(-1)).toEqual([{ op: "deleteCode", id: b.id }]);
    confirm.mockRestore();
    fireEvent.change(screen.getByLabelText("new block file"), { target: { value: "" } });
    fireEvent.click(screen.getByText(/Add code block/));
    const op = calls.at(-1)![0] as { block: { id: string; file: string } };
    expect(op.block.file).toBe("code.jl");
    expect(p.doc.code.some((x) => x.id === op.block.id)).toBe(false);
  });

  it("a new block's id skips ids in use", () => {
    const p = seed("features");
    useProject.setState({ project: { ...p, doc: { ...p.doc, code: [{ id: "code2", file: "a.jl", source: "" }, { id: "code3", file: "b.jl", source: "" }] } } });
    const calls = spySend();
    render(<CodeTab />);
    fireEvent.click(screen.getByText(/Add code block/));
    expect((calls[0][0] as { block: { id: string } }).block.id).toBe("code4");
  });
});

describe("DiagnosticsTab", () => {
  it("lists problems by severity; a click selects the variable; Check model asks the engine", async () => {
    seed("features");
    vi.mocked(api.check).mockResolvedValueOnce({
      ok: false, global: [{ severity: "error", message: "cannot build", source: "build" }],
      diagnostics: { population: [{ severity: "info", message: "fyi", source: "units" }] },
    });
    render(<DiagnosticsTab />);
    fireEvent.click(screen.getByText(/Check model/));
    await screen.findByText("cannot build");
    expect(screen.getByText(/does not build/)).toBeTruthy();
    const items = screen.getAllByRole("listitem").filter((li) => li.className.includes("clickable"));
    expect(items[0].textContent).toContain("broken");
    expect(items.at(-1)!.textContent).toContain("fyi");
    fireEvent.click(items[0]);
    expect(useProject.getState().selection).toEqual(["broken"]);
    expect(useUi.getState().sideTab).toBe("inspector");
  });

  it("no problems", () => {
    seed("teacup");
    useUi.setState({ check: { at: 0, ok: true, global: [{ severity: "warning", message: "w", source: "units" }], byVar: {} } });
    render(<DiagnosticsTab />);
    expect(screen.getByText("No problems.")).toBeTruthy();
    expect(screen.getByText(/builds/)).toBeTruthy();
  });
});

describe("ComponentsTab", () => {
  it("edits a component: name, title, module, file, metadata, inputs and outputs", () => {
    seed("components");
    const calls = spySend();
    render(<ComponentsTab />);
    expect(screen.getByText("1 modules")).toBeTruthy();
    fireEvent.click(screen.getByText("Retailer"));
    type(screen.getByLabelText("component name"), "1bad");
    expect(calls).toEqual([]);
    type(screen.getByLabelText("component name"), "shop");
    expect(calls.at(-1)).toEqual([{ op: "updateComponent", id: "retailer", set: { name: "shop" } }]);
    type(screen.getByLabelText("component title"), "");
    type(screen.getByLabelText("component title"), "Shop");
    expect(calls.at(-1)).toEqual([{ op: "updateComponent", id: "retailer", set: { title: "Shop" } }]);
    const mod = screen.getByLabelText("module");
    fireEvent.change(mod, { target: { value: " Supply chain / Retail " } });
    fireEvent.keyDown(mod, { key: "Enter" });
    expect(calls.at(-1)).toEqual([{ op: "updateComponent", id: "retailer", set: { group: "Supply chain/Retail" } }]);
    fireEvent.change(mod, { target: { value: "" } });
    fireEvent.blur(mod);
    expect(calls.at(-1)).toEqual([{ op: "updateComponent", id: "retailer", set: { group: null } }]);
    type(screen.getByLabelText("file"), "shop.jl");
    expect(calls.at(-1)).toEqual([{ op: "updateComponent", id: "retailer", set: { file: "shop.jl" } }]);
    const nk = screen.getByLabelText("new key");
    fireEvent.change(nk, { target: { value: "owner" } });
    fireEvent.keyDown(nk, { key: "Enter" });
    expect(calls.at(-1)).toEqual([{ op: "updateComponent", id: "retailer", set: { metadata: { owner: "" } } }]);
    fireEvent.click(screen.getByLabelText("orders_in input"));            // already an input: unchecked
    expect(calls.at(-1)).toEqual([{ op: "updateVariable", id: "retailer.orders_in", set: { input: null } }]);
    fireEvent.click(screen.getByLabelText("target output"));
    expect(calls.at(-1)).toEqual([{ op: "updateVariable", id: "retailer.target", set: { output: true } }]);
    fireEvent.click(screen.getByLabelText("target input"));
    expect(calls.at(-1)).toEqual([{ op: "updateVariable", id: "retailer.target", set: { input: true } }]);
    fireEvent.click(screen.getByText("orders_in"));
    expect(useProject.getState().selection).toEqual(["retailer.orders_in"]);
  });

  it("deletes a component (with its variables or moving them), groups by title, adds one", () => {
    seed("components");
    const calls = spySend();
    render(<ComponentsTab />);
    fireEvent.click(screen.getByText("Factory"));
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    fireEvent.click(screen.getByText("Delete"));
    expect(calls.at(-1)).toEqual([{ op: "deleteComponent", id: "factory" }]);
    fireEvent.change(screen.getByLabelText("move variables to"), { target: { value: "retailer" } });
    fireEvent.click(screen.getByText("Delete"));
    expect(calls.at(-1)).toEqual([{ op: "deleteComponent", id: "factory", moveVariablesTo: "retailer" }]);
    confirm.mockRestore();
    fireEvent.click(screen.getByText("Group by title prefix"));
    expect(calls.at(-1)).toEqual([{ op: "groupByTitlePrefix" }]);
    fireEvent.change(screen.getByLabelText("new component id"), { target: { value: "bank_branch" } });
    fireEvent.click(screen.getByLabelText(/namespaced/));
    fireEvent.click(screen.getByText("Add"));
    expect(calls.at(-1)).toEqual([{ op: "addComponent", component: { id: "bank_branch", name: null, title: "bank branch", metadata: {} } }]);
  });

  it("an unnamed component says so and has no inputs/outputs table", () => {
    seed("teacup");
    render(<ComponentsTab />);
    expect(screen.getByText("unnamed")).toBeTruthy();
    fireEvent.click(screen.getByText("unnamed"));
    expect(screen.queryByText("Inputs / outputs")).toBeNull();
    expect(screen.getByText("Delete")).toHaveProperty("disabled", true);
  });
});

describe("SidePanel", () => {
  it("switches tabs, counts errors, shows the inspector on a selection and on request", () => {
    seed("features");
    render(<SidePanel />);
    expect(screen.getByRole("tab", { name: /Problems/ }).textContent).toMatch(/Problems\d/);
    for (const name of ["Model", "Dims", "Inputs", "Units", "Comps", "Code", "Problems"]) {
      fireEvent.click(screen.getByRole("tab", { name: new RegExp(`^${name}`) }));
      expect(screen.getByRole("tab", { name: new RegExp(`^${name}`) }).getAttribute("aria-selected")).toBe("true");
    }
    act(() => useProject.getState().select(["population"]));
    expect(useUi.getState().sideTab).toBe("inspector");
    act(() => useUi.getState().setSideTab("units"));
    act(() => { window.dispatchEvent(new CustomEvent("pysdstudio:show-panel", { detail: { tab: "model" } })); });
    expect(useUi.getState().sideTab).toBe("model");
    act(() => { window.dispatchEvent(new CustomEvent("pysdstudio:show-panel")); });
    expect(useUi.getState().sideTab).toBe("inspector");
  });

  it("resizes from its left edge and remembers the width", () => {
    seed("teacup");
    localStorage.setItem("pysdstudio-side-w", "400px");
    const { container } = render(<SidePanel />);
    expect(document.documentElement.style.getPropertyValue("--side-w")).toBe("400px");
    Object.defineProperty(window, "innerWidth", { value: 1600, configurable: true });
    const edge = container.querySelector(".side-resize")!;
    fireEvent.pointerDown(edge, { clientX: 1000 });
    fireEvent.pointerMove(window, { clientX: 900 });
    fireEvent.pointerUp(window);
    expect(localStorage.getItem("pysdstudio-side-w")).toBe(document.documentElement.style.getPropertyValue("--side-w"));
  });
});
