// The inspector over every kind of variable of the `features` fixture: what it shows and the
// operations its fields send.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
vi.mock("../api/client", () => import("../test/api"));
import { useProject } from "../store/project";
import { seed, spySend, v } from "../test/fixtures";
import { blurEquation, typeEquation } from "../test/cm";
import { Inspector } from "./Inspector";
import { deleteOps } from "../canvas/keys";
import type { Op, Variable } from "../doc/types";

const type = (el: HTMLElement, value: string) => {
  fireEvent.focus(el);
  fireEvent.change(el, { target: { value } });
  fireEvent.blur(el);
};
const upd = (id: string, set: Partial<Variable>): Op[] => [{ op: "updateVariable", id, set }];
/** Change a variable in the store, as an engine patch would. */
function patch(id: string, set: Partial<Variable>) {
  useProject.setState((s) => {
    const variables = s.project!.doc.variables.map((x) => (x.id === id ? { ...x, ...set } : x));
    return { project: { ...s.project!, doc: { ...s.project!.doc, variables } }, vars: new Map(variables.map((x) => [x.id, x])) };
  });
}

beforeEach(() => vi.resetAllMocks());

describe("Inspector without a single variable", () => {
  it("no model", () => {
    useProject.setState({ project: null });
    render(<Inspector />);
    expect(screen.getByText("No model open.")).toBeTruthy();
  });

  it("nothing selected: a searchable list of variables", () => {
    seed("features");
    render(<Inspector />);
    const find = screen.getByLabelText("find variable");
    fireEvent.change(find, { target: { value: "AVERAGE_INC" } });
    expect(screen.getAllByRole("listitem").length).toBeLessThan(10);
    fireEvent.keyDown(find, { key: "Enter" });
    expect(useProject.getState().selection).toEqual(["average_income"]);
  });

  it("a click in the list selects; errors are marked", () => {
    seed("features");
    const { container } = render(<Inspector />);
    expect(container.querySelector(".err-dot")).toBeTruthy();
    fireEvent.click(screen.getByText("births"));
    expect(useProject.getState().selection).toEqual(["births"]);
  });

  it("several selected: move them to a component, select one, delete all", () => {
    seed("features", ["births", "deaths"]);
    const calls = spySend();
    render(<Inspector />);
    expect(screen.getByText("2 variables")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("move to component"), { target: { value: "retailer_c" } });
    expect(calls.at(-1)).toEqual([{ op: "moveToComponent", ids: ["births", "deaths"], component: "retailer_c" }]);
    fireEvent.click(screen.getByText(/Delete all/));
    expect(calls.at(-1)).toEqual(deleteOps(["births", "deaths"]));
    fireEvent.click(screen.getByText("deaths"));
    expect(useProject.getState().selection).toEqual(["deaths"]);
  });
});

describe("Inspector header and properties", () => {
  it("renames (then selects the new id), refuses taken or invalid names", async () => {
    seed("features", ["average_income"]);
    const send = vi.fn(async (ops: Op[]) => {
      const op = ops[0] as { op: string; newName: string };
      if (op.op === "renameVariable") patch("average_income", { id: op.newName, name: op.newName } as Partial<Variable>);
      return null;
    });
    useProject.setState({ send });
    render(<Inspector />);
    const name = screen.getByLabelText("name");
    type(name, "total_income");
    type(name, "2x");
    expect(send).not.toHaveBeenCalled();
    type(name, "mean_income");
    await vi.waitFor(() => expect(useProject.getState().selection).toEqual(["mean_income"]));
    expect(send.mock.calls[0][0]).toEqual([{ op: "renameVariable", id: "average_income", newName: "mean_income" }]);
  });

  it("kind within its group, operator badges, dims badge, diagnostics", () => {
    seed("features", ["broken"]);
    const calls = spySend();
    const { unmount } = render(<Inspector />);
    expect(screen.getByText("Unknown name: population_total")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("kind"), { target: { value: "flow" } });
    expect(calls.at(-1)).toEqual(upd("broken", { kind: "flow" }));
    unmount();
    useProject.getState().select(["average_income"]);
    render(<Inspector />);
    expect(screen.getByText("smooth")).toBeTruthy();
  });

  it("unit, dimensions, component, title, description, limits", () => {
    seed("features", ["cost"]);
    const calls = spySend();
    render(<Inspector />);
    expect(screen.getByText("[region, tech]")).toBeTruthy();
    type(screen.getByLabelText("unit"), "EUR/MW");
    expect(calls.at(-1)).toEqual(upd("cost", { unit: "EUR/MW" }));
    fireEvent.click(screen.getByTitle("Move left"));
    expect(calls.at(-1)).toEqual(upd("cost", { dims: ["tech", "region"] }));
    fireEvent.click(screen.getByTitle("Remove tech"));
    expect(calls.at(-1)).toEqual(upd("cost", { dims: ["region"] }));
    fireEvent.change(screen.getByLabelText("add dimension"), { target: { value: "coast" } });
    expect(calls.at(-1)).toEqual(upd("cost", { dims: ["region", "tech", "coast"] }));
    fireEvent.change(screen.getByLabelText("component"), { target: { value: "retailer_c" } });
    expect(calls.at(-1)).toEqual([{ op: "moveToComponent", ids: ["cost"], component: "retailer_c" }]);
    type(screen.getByLabelText("title"), "Cost");
    expect(calls.at(-1)).toEqual(upd("cost", { title: "Cost" }));
    type(screen.getByLabelText("description"), "per MW");
    expect(calls.at(-1)).toEqual(upd("cost", { description: "per MW" }));
    type(screen.getByLabelText("min"), "0");
    expect(calls.at(-1)).toEqual(upd("cost", { limits: [0, null] }));
    // the engine hasn't confirmed min yet (spySend): the step keeps it, so filling the fields in a row works
    type(screen.getByLabelText("max"), "10");
    expect(calls.at(-1)).toEqual(upd("cost", { limits: [0, 10] }));
    type(screen.getByLabelText("step"), "0.5");
    expect(calls.at(-1)).toEqual(upd("cost", { limits: [0, 10, 0.5] }));
    expect((screen.getByLabelText("min") as HTMLInputElement).value).toBe("0");      // not flashing back to empty
    // the document changing a field (an undo, another tab) wins over what was typed there
    act(() => useProject.getState().load({ ...useProject.getState().project!, doc: { ...useProject.getState().project!.doc,
      variables: useProject.getState().project!.doc.variables.map((x) => (x.id === "cost" ? { ...x, limits: [5, null] } : x)) } }));
    act(() => useProject.getState().select(["cost"]));
    expect((screen.getByLabelText("min") as HTMLInputElement).value).toBe("5");
  });

  it("clearing every limit removes them; a scalar says so", () => {
    seed("features", ["birth_rate"]);
    const calls = spySend();
    render(<Inspector />);
    expect(screen.getByText("scalar")).toBeTruthy();
    type(screen.getByLabelText("max"), "");
    expect(calls.at(-1)).toEqual(upd("birth_rate", { limits: [0, null, 0.001] }));
    patch("birth_rate", { limits: [null, 5] });
    type(screen.getByLabelText("max"), "");
    expect(calls.at(-1)).toEqual(upd("birth_rate", { limits: null as never }));
  });

  it("metadata other than operators, uses and used by", () => {
    seed("features", ["average_income"]);
    patch("average_income", { deps: ["total_income", "ghost"], extra: { operators: ["smooth"], source: "x" } });
    patch("income_growth", { deps: ["average_income"] });
    const calls = spySend();
    render(<Inspector />);
    const val = screen.getByLabelText("value of source");
    type(val, "y");
    expect(calls.at(-1)).toEqual(upd("average_income", { extra: { operators: ["smooth"], source: "y" } }));
    fireEvent.click(screen.getByText("ghost"));                          // unknown: nothing
    fireEvent.click(screen.getByText("total_income"));
    expect(useProject.getState().selection).toEqual(["total_income"]);
  });

  it("used by: a click selects the user", () => {
    seed("features", ["total_income"]);
    patch("average_income", { deps: ["total_income"] });
    render(<Inspector />);
    expect(screen.getByText("nothing")).toBeTruthy();
    fireEvent.click(within(screen.getByText("Used by").nextElementSibling as HTMLElement).getByText("average_income"));
    expect(useProject.getState().selection).toEqual(["average_income"]);
  });

  it("delete button", () => {
    seed("features", ["broken"]);
    const calls = spySend();
    render(<Inspector />);
    fireEvent.click(screen.getByTitle("Delete variable"));
    expect(calls.at(-1)).toEqual(deleteOps(["broken"]));
  });
});

describe("Inspector equations", () => {
  it("an auxiliary's equation commits on Enter", () => {
    seed("features", ["average_income"]);
    const calls = spySend();
    render(<Inspector />);
    typeEquation("equation", "total_income / 2");
    expect(calls.at(-1)).toEqual(upd("average_income", { equation: "total_income / 2" }));
  });

  it("an initial says it's computed once", () => {
    seed("features", ["reference_income"]);
    render(<Inspector />);
    expect(screen.getByText(/Computed once/)).toBeTruthy();
  });

  it("partial equations: defined by parts, add one for the rest, edit/remove/add parts", async () => {
    seed("features", ["births"]);
    const calls = spySend();
    render(<Inspector />);
    expect(screen.getByText(/Defined by the partial equations/)).toBeTruthy();
    fireEvent.click(screen.getByText("add one for the rest"));
    expect(calls.at(-1)).toEqual(upd("births", { equation: "0" }));
    const parts = v("births").parts!;
    fireEvent.click(screen.getAllByTitle("Remove this partial equation")[1]);
    expect(calls.at(-1)).toEqual(upd("births", { parts: [parts[0]] }));
    fireEvent.click(screen.getByText("+ partial equation"));
    expect(calls.at(-1)).toEqual(upd("births", { parts: [...parts, { selector: "region = At(:south)", equation: "0" }] }));
    typeEquation(`equation for ${parts[0].selector}`, "1");
    expect(calls.at(-1)).toEqual(upd("births", { parts: [{ ...parts[0], equation: "1" }, parts[1]] }));
  });

  it("removing the last part clears them; an equation for the rest can be emptied", async () => {
    seed("features", ["births"]);
    patch("births", { parts: [{ selector: "region = At(:north)", equation: "1" }], equation: "2" });
    const calls = spySend();
    render(<Inspector />);
    typeEquation("equation", "");
    expect(calls.at(-1)).toEqual(upd("births", { equation: null as never }));
    fireEvent.click(screen.getByTitle("Remove this partial equation"));
    expect(calls.at(-1)).toEqual(upd("births", { parts: null as never }));
  });

  it("selector builder: dimension, Not, elements, conditions, raw text", () => {
    seed("features", ["cost"]);
    patch("cost", { kind: "auxiliary", equation: "1", parts: [{ selector: "region = At(:north)", equation: "1" }] });
    const calls = spySend();
    render(<Inspector />);
    const part = () => (calls.at(-1)![0] as { set: { parts: { selector: string }[] } }).set.parts[0].selector;
    fireEvent.click(screen.getByTitle("All elements but these (Not)"));
    expect(part()).toBe("region = Not(At(:north))");
    fireEvent.click(screen.getByText(":south"));
    expect(part()).toBe("region = At([:north, :south])");
    fireEvent.click(screen.getByText(":north"));                          // the only one: kept
    expect(calls.length).toBe(2);
    fireEvent.change(screen.getByLabelText("dimension"), { target: { value: "tech" } });
    expect(part()).toBe("tech = At(:solar)");
    fireEvent.click(screen.getByText("+ condition"));
    expect(part()).toBe("region = At(:north), tech = At(:solar)");
    fireEvent.click(screen.getByTitle("Remove this condition"));
    expect(part()).toBe("");
    fireEvent.click(screen.getByText("edit as text"));
    type(screen.getByLabelText("selector"), "region = At(:east)");
    expect(part()).toBe("region = At(:east)");
    fireEvent.click(screen.getByText("builder"));
    expect(screen.getByLabelText("dimension")).toBeTruthy();
  });

  it("an unparsable selector is edited as text", () => {
    seed("features", ["births"]);
    patch("births", { parts: [{ selector: "region = something(odd)", equation: "1" }] });
    render(<Inspector />);
    expect(screen.getByLabelText("selector")).toBeTruthy();
    expect(screen.queryByText("builder")).toBeNull();
  });
});

describe("Inspector stocks", () => {
  it("initial value, flows in and out, rate preview, non-negative", () => {
    seed("features", ["population"]);
    const calls = spySend();
    render(<Inspector />);
    expect(screen.getByText(/∂t\(population\) ~ births - deaths/)).toBeTruthy();
    typeEquation("initial value", "initial_population * 2");
    expect(calls.at(-1)).toEqual(upd("population", { initialValue: "initial_population * 2" }));
    fireEvent.click(screen.getByTitle("Disconnect births"));
    expect(calls.at(-1)).toEqual([{ op: "disconnectFlow", stock: "population", flow: "births" }]);
    fireEvent.change(screen.getByLabelText("add inflow"), { target: { value: "retailer.shipments" } });
    expect(calls.at(-1)).toEqual([{ op: "connectFlow", stock: "population", flow: "retailer.shipments", direction: "in" }]);
    fireEvent.click(screen.getByLabelText("nonnegative"));
    expect(calls.at(-1)).toEqual(upd("population", { nonnegative: null as never }));
    fireEvent.click(screen.getAllByText("deaths")[0]);
    expect(useProject.getState().selection).toEqual(["deaths"]);
  });

  it("a stock without flows has a rate", () => {
    seed("features", ["population"]);
    patch("population", { inflows: [], outflows: [], rate: "1" });
    const calls = spySend();
    render(<Inspector />);
    typeEquation("rate", "");
    expect(calls.at(-1)).toEqual(upd("population", { rate: null as never }));
  });

  it("a namespaced variable: id, component inputs/outputs and the input default", () => {
    seed("features", ["retailer.incoming_orders"]);
    const calls = spySend();
    render(<Inspector />);
    expect(screen.getByText("retailer.incoming_orders")).toBeTruthy();
    fireEvent.click(screen.getByLabelText(/output/));
    expect(calls.at(-1)).toEqual(upd("retailer.incoming_orders", { output: true }));
    fireEvent.click(screen.getByLabelText(/input$/));
    expect(calls.at(-1)).toEqual(upd("retailer.incoming_orders", { input: null as never }));
    typeEquation("input default", "");
    expect(calls.at(-1)).toEqual(upd("retailer.incoming_orders", { inputDefault: null as never }));
  });
});

describe("Inspector parameters", () => {
  it("a number: expression mode", () => {
    seed("features", ["birth_rate"]);
    const calls = spySend();
    render(<Inspector />);
    typeEquation("value", "0.03");
    expect(calls.at(-1)).toEqual(upd("birth_rate", { value: "0.03" }));
  });

  it("an array: a grid, cell edits rewrite the literal; keys move between cells", () => {
    seed("features", ["initial_population"]);
    const calls = spySend();
    render(<Inspector />);
    const north = screen.getByLabelText("north") as HTMLInputElement;
    fireEvent.keyDown(north, { key: "ArrowDown" });
    expect(document.activeElement).toBe(screen.getByLabelText("south"));
    fireEvent.keyDown(screen.getByLabelText("south"), { key: "ArrowUp" });
    fireEvent.keyDown(screen.getByLabelText("east"), { key: "Enter" });
    north.value = "120";
    fireEvent.blur(north);
    expect(calls.at(-1)).toEqual(upd("initial_population", { value: "[120, 200, 150]" }));
    const south = screen.getByLabelText("south") as HTMLInputElement;
    south.value = "9";
    fireEvent.keyDown(south, { key: "Escape" });
    expect(south.value).toBe("200");
  });

  it("a 2-D grid; a wrong shape is pointed out", () => {
    seed("features", ["cost"]);
    patch("cost", { value: "[1 2; 3 4]" });
    const calls = spySend();
    render(<Inspector />);
    expect(screen.getByText(/shape doesn't match/)).toBeTruthy();
    const cell = screen.getByLabelText("east, wind") as HTMLInputElement;
    cell.value = "8";
    fireEvent.blur(cell);
    expect(calls.at(-1)![0]).toMatchObject({ set: { value: "[1 2; 3 4; 0 8]" } });
  });

  it("a scalar fills the grid; switching to Excel writes a constant()", () => {
    seed("features", ["initial_population"]);
    patch("initial_population", { value: "5" });
    const calls = spySend();
    render(<Inspector />);
    fireEvent.click(screen.getByRole("radio", { name: "Grid" }));
    expect((screen.getByLabelText("east") as HTMLInputElement).value).toBe("5");
    fireEvent.click(screen.getByRole("radio", { name: "Excel" }));
    expect(calls.at(-1)).toEqual(upd("initial_population", { value: 'constant(scenario, "B2")' }));
  });

  it("an Excel constant: sheet, cells, transpose", () => {
    seed("features", ["capacity"]);
    const calls = spySend();
    render(<Inspector />);
    type(screen.getByLabelText("cells"), "C2:C4");
    expect(calls.at(-1)).toEqual(upd("capacity", { value: 'constant(scenario, "C2:C4")' }));
    fireEvent.click(screen.getByRole("checkbox", { name: "" }));
    expect((calls.at(-1)![0] as { set: { value: string } }).set.value).toMatch(/transpose = true/);
    fireEvent.click(screen.getByRole("radio", { name: "Expression" }));
    expect(screen.getByLabelText("value")).toBeTruthy();
  });
});

describe("Inspector lookups and data", () => {
  it("lookup points, Excel and expression", () => {
    seed("features", ["life_expectancy"]);
    const calls = spySend();
    render(<Inspector />);
    expect(screen.getByRole("img", { name: /Lookup graph/ })).toBeTruthy();
    fireEvent.click(screen.getByRole("radio", { name: "Excel" }));
    expect(calls.at(-1)).toEqual(upd("life_expectancy", { value: 'lookup(scenario, "A1:A10", "B1:B10")' }));
    fireEvent.click(screen.getByRole("radio", { name: "Expression" }));
    typeEquation("lookup expression", "piecewise_linear(0 => 1)");
    expect(calls.at(-1)).toEqual(upd("life_expectancy", { value: "piecewise_linear(0 => 1)" }));
  });

  it("an Excel lookup: x and y cells; back to points", () => {
    seed("features", ["efficiency"]);
    const calls = spySend();
    render(<Inspector />);
    type(screen.getByLabelText("x cells"), "A1:A5");
    type(screen.getByLabelText("y cells"), "B1:B5");
    expect(calls.at(-1)).toEqual(upd("efficiency", { value: 'lookup(scenario, "A10:A20", "B1:B5")' }));
    fireEvent.click(screen.getByRole("radio", { name: "Points" }));
    expect(calls.at(-1)).toEqual(upd("efficiency", { value: "piecewise_linear(0 => 0, 1 => 1)" }));
  });

  it("data from Excel: time, values, method, sheet", () => {
    seed("features", ["demand_history"]);
    const calls = spySend();
    render(<Inspector />);
    expect(screen.getByRole("button", { name: "Edit input sheets…" })).toBeTruthy();
    type(screen.getByLabelText("time cells"), "A");
    type(screen.getByLabelText("value cells"), "B");
    fireEvent.change(screen.getByLabelText("method"), { target: { value: "interpolate" } });
    expect((calls.at(-1)![0] as { set: { value: string } }).set.value).toMatch(/^data\(scenario/);
    fireEvent.change(screen.getByLabelText("sheet"), { target: { value: "scenario" } });
    fireEvent.click(screen.getByRole("radio", { name: "Points" }));
    expect(calls.at(-1)).toEqual(upd("demand_history", { value: "piecewise_linear(0 => 0, 10 => 1)" }));
    fireEvent.click(screen.getByRole("radio", { name: "Parent run" }));
    expect(calls.at(-1)).toEqual(upd("demand_history", { value: "data(parents, :demand_history)" }));
  });

  it("data from a parent run, points and expression", () => {
    seed("features", ["world_price"]);
    const calls = spySend();
    const { unmount } = render(<Inspector />);
    type(screen.getByLabelText("parent name"), "oil_price");
    expect(calls.at(-1)).toEqual(upd("world_price", { value: "data(parents, :oil_price)" }));
    fireEvent.click(screen.getByRole("radio", { name: "Excel" }));
    expect((calls.at(-1)![0] as { set: { value: string } }).set.value).toMatch(/^data\(scenario, "A", "B"/);
    unmount();
    act(() => useProject.getState().select(["policy_path"]));
    render(<Inspector />);
    expect(screen.getByRole("img", { name: /Lookup graph/ })).toBeTruthy();
    // not read from Excel: a link to the input sheets
    const shown = vi.fn();
    window.addEventListener("pysdstudio:show-panel", shown);
    fireEvent.click(screen.getByRole("button", { name: "input sheets…" }));
    expect((shown.mock.calls[0][0] as CustomEvent).detail).toEqual({ tab: "inputs" });
    window.removeEventListener("pysdstudio:show-panel", shown);
    fireEvent.click(screen.getByRole("radio", { name: "Expression" }));
    typeEquation("data expression", "1");
    expect(calls.at(-1)).toEqual(upd("policy_path", { value: "1" }));
  });

  it("an unknown sheet is offered as is; no inputs: a hint", async () => {
    seed("features", ["capacity"]);
    patch("capacity", { value: 'constant(other, "B2")' });
    useProject.setState((s) => ({ project: { ...s.project!, doc: { ...s.project!.doc, inputs: [] } } }));
    render(<Inspector />);
    expect(screen.getByText(/No input sheets yet/)).toBeTruthy();
    // the Inputs tab, where a sheet gets its file and sheet name, is one click away
    const shown = vi.fn();
    window.addEventListener("pysdstudio:show-panel", shown);
    fireEvent.click(screen.getByRole("button", { name: "Add an input sheet…" }));
    expect((shown.mock.calls[0][0] as CustomEvent).detail).toEqual({ tab: "inputs" });
    window.removeEventListener("pysdstudio:show-panel", shown);
    expect((screen.getByLabelText("sheet") as HTMLSelectElement).value).toBe("other");
  });
});

describe("Inspector code editor commit on blur", () => {
  it("leaving the equation editor commits", async () => {
    seed("features", ["average_income"]);
    const calls = spySend();
    render(<Inspector />);
    await blurEquation("equation", "3");
    expect(calls.at(-1)).toEqual(upd("average_income", { equation: "3" }));
  });
});
