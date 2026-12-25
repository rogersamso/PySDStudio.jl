// A Python PySD model (design.md §8), read-only: the banner and Convert, the toolbar without edit
// tools, the side panel's fields disabled, the store refusing edits, copy/paste blocked.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
vi.mock("../api/client", () => import("../test/api"));
import { api } from "../api/client";
import { READ_ONLY_MESSAGE, useProject } from "../store/project";
import { useTool } from "../canvas/tools";
import { useCanvas } from "../canvas/state";
import { copySelection, cutSelection, duplicateSelection, pasteFragment, installClipboard } from "../canvas/copyPaste";
import { fixture, seed } from "../test/fixtures";
import { isReadOnly, type Fragment, type Project } from "../doc/types";
import { ReadOnlyBanner } from "./ReadOnlyBanner";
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

  it("without the original model: says why it can't convert", () => {
    python({ source: null });
    render(<ReadOnlyBanner />);
    expect(screen.queryByRole("button", { name: "Convert to PySD.jl" })).toBeNull();
    expect(screen.getByTestId("ro-why").textContent).toContain("teacup.mdl");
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
