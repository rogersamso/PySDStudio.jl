// Export → ModelingToolkit…: the toolbar button opens the dialog (off for translated models); Download hands
// the .jl file to the browser; Save writes it next to the project and offers to open it; errors show.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
vi.mock("../api/client", () => import("../test/api"));
import { api, ApiError } from "../api/client";
import { useProject } from "../store/project";
import { seed } from "../test/fixtures";
import { Toolbar } from "./Toolbar";
import { MtkExportDialog } from "./MtkExportDialog";
import { useMtkExport } from "./mtkExport";

let created: Blob[] = [];
const anchorClick = HTMLAnchorElement.prototype.click;
beforeEach(() => {
  HTMLAnchorElement.prototype.click = () => {};      // jsdom can't navigate
  vi.resetAllMocks();
  useMtkExport.setState({ open: false });
  seed("teacup");
  created = [];
  URL.createObjectURL = vi.fn((b: Blob) => { created.push(b); return "blob:x"; }) as never;
  URL.revokeObjectURL = vi.fn();
});
afterEach(() => { HTMLAnchorElement.prototype.click = anchorClick; vi.restoreAllMocks(); });

const click = (name: string | RegExp) => act(async () => { fireEvent.click(screen.getByRole("button", { name })); });
const button = () => screen.getByTitle(/^Export → ModelingToolkit…/);

describe("Export → ModelingToolkit", () => {
  it("the toolbar button opens the dialog; it is off for a Python PySD or ModelingToolkit model and without a model", () => {
    render(<Toolbar />);
    fireEvent.click(button());
    expect(useMtkExport.getState().open).toBe(true);
    expect(screen.getByRole("dialog", { name: "Export to ModelingToolkit" })).toBeTruthy();
    act(() => { useProject.setState((s) => ({ project: { ...s.project!, backend: "python" } })); });
    expect(button().getAttribute("title")).toContain("convert it first");
    expect(button()).toHaveProperty("disabled", true);
    act(() => { useProject.setState((s) => ({ project: { ...s.project!, backend: "mtk" } })); });
    expect(button().getAttribute("title")).toContain("a ModelingToolkit model already");
    expect(button()).toHaveProperty("disabled", true);
    act(() => { useProject.setState({ project: null }); });
    expect(button()).toHaveProperty("disabled", true);
  });

  it("nothing shows while closed", () => {
    const { container } = render(<MtkExportDialog />);
    expect(container.innerHTML).toBe("");
  });

  it("Download: the .jl file goes to the browser", async () => {
    vi.mocked(api.exportMtk).mockResolvedValueOnce({ name: "teacup.jl", code: "# Model teacup\n" });
    useMtkExport.setState({ open: true });
    render(<MtkExportDialog />);
    await click(/Download teacup\.jl/);
    expect(api.exportMtk).toHaveBeenCalledWith({});
    expect(created).toHaveLength(1);
    expect(created[0].type).toBe("text/x-julia");
    expect(screen.getByRole("status").textContent).toBe("Downloaded teacup.jl.");
    expect(screen.queryByRole("button", { name: "Open the ModelingToolkit model" })).toBeNull();
  });

  it("Save next to the project: needs a folder; writes <name>_mtk/ and opens it on request", async () => {
    useMtkExport.setState({ open: true });
    const { unmount } = render(<MtkExportDialog />);
    const save = screen.getByRole("button", { name: "Save next to the project" });
    expect(save).toHaveProperty("disabled", true);
    expect(save.getAttribute("title")).toContain("Save the model first");
    unmount();
    useProject.setState((s) => ({ project: { ...s.project!, path: "/home/u/teacup", dirty: false } }));
    const file = "/home/u/teacup/teacup_mtk/teacup.jl";
    vi.mocked(api.exportMtk).mockResolvedValueOnce({ name: "teacup.jl", file });
    render(<MtkExportDialog />);
    expect(screen.getByRole("button", { name: "Save next to the project" }).getAttribute("title")).toBe(`Write ${file}`);
    await click("Save next to the project");
    expect(api.exportMtk).toHaveBeenCalledWith({ save: true });
    expect(created).toHaveLength(0);
    expect(screen.getByRole("status").textContent).toBe(`Written to ${file}.`);
    const mtk = { ...useProject.getState().project!, backend: "mtk" as const, path: "/home/u/teacup/teacup_mtk" };
    vi.mocked(api.open).mockResolvedValueOnce(mtk as never);
    await click("Open the ModelingToolkit model");
    expect(api.open).toHaveBeenCalledWith(file);
    expect(useProject.getState().project?.backend).toBe("mtk");
    expect(useMtkExport.getState().open).toBe(false);
  });

  it("opening it asks first when the model has unsaved changes, and stays when declined", async () => {
    useProject.setState((s) => ({ project: { ...s.project!, path: "/home/u/teacup", dirty: true } }));
    vi.mocked(api.exportMtk).mockResolvedValueOnce({ name: "teacup.jl", file: "/home/u/teacup/teacup_mtk/teacup.jl" });
    const ask = vi.spyOn(window, "confirm").mockReturnValue(false);
    useMtkExport.setState({ open: true });
    render(<MtkExportDialog />);
    await click("Save next to the project");
    await click("Open the ModelingToolkit model");
    expect(ask).toHaveBeenCalled();
    expect(api.open).not.toHaveBeenCalled();
    expect(useMtkExport.getState().open).toBe(true);
  });

  it("an error shows; Escape, the backdrop and Close close it", async () => {
    vi.mocked(api.exportMtk).mockRejectedValueOnce(new ApiError("can't be written as ModelingToolkit code: `previous` isn't written as ModelingToolkit code yet", 409));
    useMtkExport.setState({ open: true });
    const { container } = render(<MtkExportDialog />);
    await click(/Download/);
    expect(screen.getByRole("alert").textContent).toContain("`previous` isn't written");
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(useMtkExport.getState().open).toBe(false);
    act(() => useMtkExport.setState({ open: true }));
    fireEvent.mouseDown(container.querySelector(".modal-back")!);
    expect(useMtkExport.getState().open).toBe(false);
    act(() => useMtkExport.setState({ open: true }));
    await click("Close");
    expect(useMtkExport.getState().open).toBe(false);
    act(() => useMtkExport.setState({ open: true }));
    fireEvent.mouseDown(screen.getByRole("dialog"));
    expect(useMtkExport.getState().open).toBe(true);
  });
});
