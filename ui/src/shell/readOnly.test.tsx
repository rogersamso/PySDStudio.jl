// A Python PySD model (design.md §8), read-only: the banner and Convert, the toolbar without edit
// tools, the side panel's fields disabled, the store refusing edits, copy/paste blocked. A
// ModelingToolkit model: edited in its code, within what its code can take.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
vi.mock("../api/client", () => import("../test/api"));
import { api } from "../api/client";
import { MTK_MESSAGE, READ_ONLY_MESSAGE, useProject } from "../store/project";
import { useTool } from "../canvas/tools";
import { useCanvas } from "../canvas/state";
import { copySelection, cutSelection, duplicateSelection, pasteFragment, installClipboard } from "../canvas/copyPaste";
import { fixture, seed } from "../test/fixtures";
import { isMtk, isReadOnly, isTranslated, type Fragment, type Project } from "../doc/types";
import { ConversionNotice, ReadOnlyBanner } from "./ReadOnlyBanner";
import { Toolbar } from "./Toolbar";
import { SidePanel } from "../panels/SidePanel";
import { lockFields, unlockFields } from "../panels/readOnlyFields";
import { installModelSwitch } from "./modelSwitch";
import { useUi } from "./ui";
import { RunsList } from "../results/RunsList";

beforeEach(() => {
  vi.resetAllMocks();
  useTool.setState({ tool: "select" });
  useUi.setState({ dialog: null, codeOpen: false, sideTab: "inspector" });
  vi.spyOn(window, "confirm").mockReturnValue(true);
});

const python = (over: Partial<Project["python"]> = {}) => {
  const p = seed("teacup-python");
  if (Object.keys(over).length) useProject.setState({ project: { ...p, python: { ...p.python!, ...over } } });
  return useProject.getState().project!;
};

describe("read-only (Python PySD) models", () => {
  it("isReadOnly: only backend python", () => {
    expect(isReadOnly(fixture("teacup-python"))).toBe(true);
    expect(isReadOnly(fixture("teacup"))).toBe(false);
    expect(isReadOnly(null)).toBe(false);
  });

  it("the banner explains, and converts when the original model is there", async () => {
    python();
    const converted = fixture("teacup");
    vi.mocked(api.convert).mockResolvedValueOnce(converted as never);
    render(<ReadOnlyBanner />);
    expect(screen.getByRole("region", { name: "Read-only model" }).textContent).toContain("teacup.py is a Python PySD model");
    const b = screen.getByRole("button", { name: "Convert to PySD.jl" });
    expect(b.getAttribute("title")).toContain("teacup.mdl");
    await act(async () => { fireEvent.click(b); });
    expect(api.convert).toHaveBeenCalled();
    expect(useProject.getState().project).toBe(converted);
    expect(useCanvas.getState().tidyAfterImport).toBe(true);
  });

  it("without the original model: converts the Python code; the notice lists what is left", async () => {
    python({ source: null });
    const converted = { ...fixture("teacup"), conversion: { from: "python", file: "/m/teacup.py", variables: 4,
      attention: ["heat_loss_to_room", "gone"] } };
    vi.mocked(api.convert).mockResolvedValueOnce(converted as never);
    render(<><ReadOnlyBanner /><ConversionNotice /></>);
    expect(screen.getByTestId("ro-why").textContent).toContain("teacup.mdl");
    const b = screen.getByRole("button", { name: "Convert to PySD.jl" });
    expect(b.getAttribute("title")).toContain("Python code of teacup.py");
    await act(async () => { fireEvent.click(b); });
    // the store keeps the conversion out of the project
    expect(useProject.getState().project).not.toHaveProperty("conversion");
    const notice = screen.getByRole("status", { name: "Conversion" });
    expect(notice.textContent).toContain("Converted from the Python code of teacup.py: 2 of 4 variables need attention");
    expect(notice.textContent).toContain("They hold the Python code");
    // a link per variable still in the model; it selects it in the inspector
    expect(screen.queryByRole("button", { name: "gone" })).toBeNull();
    useUi.setState({ sideTab: "code" });
    fireEvent.click(screen.getByRole("button", { name: "heat_loss_to_room" }));
    expect(useProject.getState().selection).toEqual(["heat_loss_to_room"]);
    expect(useUi.getState().sideTab).toBe("inspector");
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByRole("status", { name: "Conversion" })).toBeNull();
  });

  it("the conversion notice: from the source, everything converted, one left, many left, another model", () => {
    seed("teacup");
    const set = (c: object | null) => act(() => { useProject.getState().setConversion(c as never); });
    const { container } = render(<ConversionNotice />);
    expect(container.innerHTML).toBe("");
    set({ from: "source", file: "/m/teacup.mdl", variables: 4, attention: [] });
    expect(screen.getByRole("status").textContent).toContain("Translated again from teacup.mdl");
    set({ from: "python", file: "teacup.py", variables: 4, attention: [] });
    expect(screen.getByRole("status").textContent).toContain("all 4 variables");
    set({ from: "python", file: "teacup.py", variables: 1, attention: ["room_temperature"] });
    expect(screen.getByRole("status").textContent).toContain("1 of 1 variable needs attention. It holds");
    const many = Array.from({ length: 14 }, () => "room_temperature");
    set({ from: "python", file: "teacup.py", variables: 20, attention: many });
    expect(screen.getByRole("status").textContent).toContain("and 2 more (see Problems)");
    // opening another model drops it
    act(() => { useProject.getState().load(fixture("teacup")); });
    expect(useProject.getState().conversion).toBeNull();
    // and a read-only model shows the banner, not the notice
    set({ from: "python", file: "teacup.py", variables: 4, attention: [] });
    act(() => { useProject.getState().load(fixture("teacup-python")); });
    set({ from: "python", file: "teacup.py", variables: 4, attention: [] });
    expect(screen.queryByRole("status", { name: "Conversion" })).toBeNull();
  });

  it("a failed conversion shows the engine's reason; unsaved layout asks first", async () => {
    python();
    useProject.setState((s) => ({ project: { ...s.project!, dirty: true } }));
    vi.mocked(window.confirm).mockReturnValueOnce(false);
    render(<ReadOnlyBanner />);
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Convert to PySD.jl" })); });
    expect(api.convert).not.toHaveBeenCalled();
    vi.mocked(api.convert).mockRejectedValueOnce(new Error("PySD couldn't translate teacup.mdl"));
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Convert to PySD.jl" })); });
    expect(useProject.getState().error).toContain("couldn't translate");
    expect(screen.getByRole("button", { name: "Convert to PySD.jl" })).toHaveProperty("disabled", false);
  });

  it("no banner for a PySD.jl model", () => {
    seed("teacup");
    const { container } = render(<ReadOnlyBanner />);
    expect(container.innerHTML).toBe("");
  });

  it("the toolbar has no edit tools; the store keeps only select", () => {
    python();
    render(<Toolbar />);
    expect(screen.getByTitle(/^Stock/)).toHaveProperty("disabled", true);
    expect(screen.getByTitle(/^Select/)).toHaveProperty("disabled", false);
    expect(screen.getByTitle(/^Paste/)).toHaveProperty("disabled", true);
    expect(screen.getByTitle(/^Save as/)).toHaveProperty("disabled", true);
    expect(screen.getByTitle(/^Save the layout/)).toHaveProperty("disabled", false);
    expect(screen.getByTitle("Show the model's Python code")).toBeTruthy();
    act(() => useTool.getState().setTool("stock"));
    expect(useTool.getState().tool).toBe("select");
    seed("teacup");
    act(() => useTool.getState().setTool("stock"));
    expect(useTool.getState().tool).toBe("stock");
  });

  it("loading a Python model drops the drawing tool", () => {
    const off = installModelSwitch();
    seed("teacup");
    useTool.getState().setTool("flow");
    seed("teacup-python");
    expect(useTool.getState().tool).toBe("select");
    off();
  });

  it("the store refuses edits and lets layout, lenses and stories through", async () => {
    python();
    expect(await useProject.getState().send([{ op: "deleteVariable", id: "room_temperature" }])).toBeNull();
    expect(useProject.getState().error).toBe(READ_ONLY_MESSAGE);
    expect(api.ops).not.toHaveBeenCalled();
    vi.mocked(api.ops).mockResolvedValueOnce({ version: 99, applied: [], patch: {} });
    expect(await useProject.getState().send([{ op: "layout", set: {} }, { op: "setLenses", lenses: [] }])).not.toBeNull();
    expect(api.ops).toHaveBeenCalledTimes(1);
  });

  it("copy, cut, paste and duplicate are blocked", async () => {
    python(); useProject.setState({ selection: ["room_temperature"] });
    expect(await copySelection()).toBe(false);
    expect(await cutSelection()).toBe(false);
    expect(await duplicateSelection()).toBe(false);
    const f = { format: "pysdstudio-fragment/1", variables: [{ id: "x" }], components: [], dimensions: [], units: [], layout: {} } as unknown as Fragment;
    expect(await pasteFragment(f, { x: 0, y: 0 })).toBe(false);
    expect(useCanvas.getState().notice?.text ?? "").toContain("convert it to PySD.jl");
    // Ctrl+C on the map: nothing copied
    const off = installClipboard();
    const e = new Event("copy", { bubbles: true, cancelable: true }) as ClipboardEvent;
    Object.defineProperty(e, "clipboardData", { value: { setData: vi.fn() } });
    document.body.dispatchEvent(e);
    expect(e.defaultPrevented).toBe(true);
    expect((e.clipboardData as unknown as { setData: ReturnType<typeof vi.fn> }).setData).not.toHaveBeenCalled();
    off();
  });

  it("the side panel's fields are disabled, links to variables are not", async () => {
    python(); useProject.setState({ selection: ["heat_loss_to_room"] });
    render(<SidePanel />);
    expect(screen.getByRole("note").textContent).toContain("Python PySD model");
    await waitFor(() => expect(screen.getByLabelText("name")).toHaveProperty("disabled", true));
    expect(screen.getByLabelText("component")).toHaveProperty("disabled", true);
    const link = screen.getByRole("button", { name: "characteristic_time" });
    expect(link).toHaveProperty("disabled", false);
    // the equation editor is read-only
    expect(document.querySelector(".eq-editor .cm-content")?.getAttribute("contenteditable")).toBe("false");
    fireEvent.click(link);
    expect(useProject.getState().selection).toEqual(["characteristic_time"]);
    await waitFor(() => expect(screen.getByLabelText("name")).toHaveProperty("disabled", true));
  });

  it("lockFields / unlockFields: only what it disabled comes back", () => {
    const root = document.createElement("div");
    root.innerHTML = `<input id="a"><button id="b" disabled></button><button class="var-link" id="c"></button><select id="d"></select>`;
    lockFields(root);
    const q = (id: string) => root.querySelector<HTMLInputElement>("#" + id)!;
    expect([q("a").disabled, q("b").disabled, q("c").disabled, q("d").disabled]).toEqual([true, true, false, true]);
    unlockFields(root);
    expect([q("a").disabled, q("b").disabled, q("d").disabled]).toEqual([false, true, false]);
  });

  it("the runs list tags Python runs", () => {
    python();
    useProject.setState({ runs: [
      { id: "r1", name: "Run 1 (Python)", status: "done", createdAt: "1", params: {}, backend: "python" },
      { id: "r2", name: "Run 2", status: "done", createdAt: "2", params: {}, backend: "julia" },
    ] });
    render(<RunsList active="r2" />);
    expect(screen.getAllByTitle("Run with Python PySD")).toHaveLength(1);
  });
});

// A model of PySD's ModelingToolkit backend (design.md §8): read-only as a Python model; converted
// only from the .mdl/XMILE next to it.
const mtk = (source: string | null = "/m/teacup.mdl") => {
  const p = seed("teacup-python");
  const { python: _py, ...rest } = p;
  useProject.setState({ project: { ...rest, backend: "mtk",
    mtk: { file: "/m/teacup.jl", files: ["teacup.jl"], source, packages: ["ModelingToolkit", "PySD"] } } });
  return useProject.getState().project!;
};

describe("ModelingToolkit models", () => {
  it("not read-only: an MTK model, translated", () => {
    const p = mtk();
    expect(isReadOnly(p)).toBe(false);
    expect(isMtk(p)).toBe(true);
    expect(isTranslated(p)).toBe(true);
    expect(isTranslated(fixture("teacup"))).toBe(false);
  });

  it("the store sends the edits its code takes, refuses the others", async () => {
    mtk();
    vi.mocked(api.ops).mockResolvedValue({ version: 0, patch: {} } as never);
    await useProject.getState().send([{ op: "updateVariable", id: "room_temperature", set: { equation: "72" } }]);
    expect(api.ops).toHaveBeenCalledTimes(1);
    const r = await useProject.getState().send([{ op: "setDimension", dimension: { name: "d", elements: ["a"] } } as never]);
    expect(r).toBeNull();
    expect(useProject.getState().error).toBe(MTK_MESSAGE);
    expect(api.ops).toHaveBeenCalledTimes(1);
  });

  it("the tools of what its code takes; no copy and paste, no XMILE", () => {
    mtk();
    useTool.getState().setTool("stock");
    expect(useTool.getState().tool).toBe("stock");
    useTool.getState().setTool("lookup");
    expect(useTool.getState().tool).toBe("select");
    render(<Toolbar />);
    expect((screen.getByTitle(/^Lookup/) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByTitle(/^Stock/) as HTMLButtonElement).disabled).toBe(false);
    expect((screen.getByTitle(/^Copy/) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByTitle(/^Export → XMILE/) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByTitle(/^Save \(/).getAttribute("title")).toContain("into the model's code");
  });

  it("the banner says what it is and converts from the original model", async () => {
    mtk();
    vi.mocked(api.convert).mockResolvedValueOnce(fixture("teacup") as never);
    render(<ReadOnlyBanner />);
    const region = screen.getByRole("region", { name: "ModelingToolkit model" });
    expect(region.textContent).toContain("teacup.jl is a ModelingToolkit model");
    expect(region.textContent).toContain("run_model");
    expect(region.textContent).toContain("writes your changes into its code");
    const b = screen.getByRole("button", { name: "Convert to PySD.jl" }) as HTMLButtonElement;
    expect(b.disabled).toBe(false);
    expect(b.getAttribute("title")).toContain("teacup.mdl");
    await act(async () => { fireEvent.click(b); });
    expect(api.convert).toHaveBeenCalled();
  });

  it("without the original model: no Convert, and why", () => {
    mtk(null);
    render(<ReadOnlyBanner />);
    expect((screen.getByRole("button", { name: "Convert to PySD.jl" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByTestId("ro-why").textContent).toContain("teacup.mdl");
    expect(screen.getByTestId("ro-why").textContent).toContain("translates that model again");
  });

  it("the runs list tags MTK runs", () => {
    mtk();
    useProject.setState({ runs: [
      { id: "r1", name: "Run 1 (MTK)", status: "done", createdAt: "1", params: {}, backend: "mtk" },
      { id: "r2", name: "Run 2", status: "done", createdAt: "2", params: {}, backend: "julia" },
    ] });
    render(<RunsList active="r2" />);
    expect(screen.getAllByText("MTK")).toHaveLength(1);
  });
});
