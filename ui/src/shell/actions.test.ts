// Project actions: save / save as, open, import, new, undo/redo, delete, check, discard guard.
import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("../api/client", () => import("../test/api"));
import { api } from "../api/client";
import { useProject } from "../store/project";
import { seed, spySend } from "../test/fixtures";
import { checkModel, confirmDiscard, deleteSelection, importModel, newProject, openProject, redo, save, undo, writeProject } from "./actions";
import { useUi } from "./ui";
import { deleteOps } from "../canvas/keys";
import { useCanvas } from "../canvas/state";

beforeEach(() => {
  vi.resetAllMocks();
  useUi.setState({ dialog: null, check: null });
  useProject.setState({ error: null });
});

describe("save", () => {
  it("asks for a folder (Save as) when the model was never saved", async () => {
    seed("teacup");
    expect(await save()).toBe(false);
    expect(useUi.getState().dialog).toBe("saveAs");
    expect(api.save).not.toHaveBeenCalled();
  });

  it("commits the field being typed, then saves and marks the project clean", async () => {
    seed("teacup");
    useProject.setState((s) => ({ project: { ...s.project!, path: "/home/u/teacup", dirty: true } }));
    const input = document.createElement("input");
    document.body.appendChild(input);
    input.focus();
    const blurred = vi.fn();
    input.addEventListener("blur", blurred);
    vi.mocked(api.save).mockResolvedValueOnce({ path: "/home/u/teacup", name: "teacup", files: ["teacup.jl"] });
    expect(await save()).toBe(true);
    expect(blurred).toHaveBeenCalled();
    expect(api.save).toHaveBeenCalledWith(undefined, undefined);
    const p = useProject.getState().project!;
    expect(p.dirty).toBe(false);
    expect(useProject.getState().savedAt).not.toBeNull();
    input.remove();
  });

  it("Save as a new name renames the model", async () => {
    seed("teacup");
    vi.mocked(api.save).mockResolvedValueOnce({ path: "/home/u/cup2", name: "cup2", files: [] });
    expect(await save("/home/u/cup2", "cup2")).toBe(true);
    expect(api.save).toHaveBeenCalledWith("/home/u/cup2", "cup2");
    expect(useProject.getState().project!.name).toBe("cup2");
    expect(useProject.getState().project!.path).toBe("/home/u/cup2");
  });

  it("shows the engine's error and reports failure", async () => {
    seed("teacup");
    vi.mocked(api.save).mockRejectedValueOnce(new Error("name in use"));
    expect(await save("/x", "x")).toBe(false);
    expect(useProject.getState().error).toBe("name in use");
  });

  it("does nothing without a project", async () => {
    useProject.setState({ project: null });
    expect(await save()).toBe(false);
    await writeProject();                       // nothing to update, no crash
    expect(api.save).toHaveBeenCalledTimes(1);
  });
});

describe("open, import, new", () => {
  const p = () => seed("arrays");
  it("load the engine's answer", async () => {
    const proj = p();
    seed("teacup");
    vi.mocked(api.open).mockResolvedValueOnce(proj as never);
    useCanvas.setState({ tidyAfterImport: false });
    expect(await openProject("/m/arrays")).toBe(true);
    expect(useProject.getState().project!.name).toBe("arrays");
    expect(useCanvas.getState().tidyAfterImport).toBe(false);        // an open never moves a layout
    vi.mocked(api.import).mockResolvedValueOnce({ ...proj, name: "imported" } as never);
    expect(await importModel("/m/x.mdl", "/m/x")).toBe(true);
    expect(api.import).toHaveBeenCalledWith("/m/x.mdl", "/m/x");
    expect(useProject.getState().project!.name).toBe("imported");
    expect(useCanvas.getState().tidyAfterImport).toBe(true);         // the map removes the diagram's overlaps once
    useCanvas.setState({ tidyAfterImport: false });
    vi.mocked(api.newProject).mockResolvedValueOnce({ ...proj, name: "fresh" } as never);
    expect(await newProject("fresh")).toBe(true);
    expect(useProject.getState().project!.name).toBe("fresh");
  });
  it("report failure and show the error (the dialog stays open)", async () => {
    expect(await openProject("/nope")).toBe(false);
    expect(useProject.getState().error).toBe("not set");
    expect(await importModel("/nope.mdl")).toBe(false);
    expect(useCanvas.getState().tidyAfterImport).toBe(false);
    expect(await newProject("1bad")).toBe(false);
  });
});

describe("undo, redo", () => {
  it("call the engine and show errors", async () => {
    await undo();
    await redo();
    expect(api.undo).toHaveBeenCalled();
    expect(api.redo).toHaveBeenCalled();
    vi.mocked(api.undo).mockRejectedValueOnce(new Error("nothing to undo"));
    await undo();
    expect(useProject.getState().error).toBe("nothing to undo");
    vi.mocked(api.redo).mockRejectedValueOnce(new Error("nothing to redo"));
    await redo();
    expect(useProject.getState().error).toBe("nothing to redo");
  });
});

describe("deleteSelection", () => {
  it("sends the delete operations of the selection and clears it", async () => {
    seed("teacup", ["room_temperature"]);
    const calls = spySend();
    await deleteSelection();
    expect(calls).toEqual([deleteOps(["room_temperature"])]);
    expect(useProject.getState().selection).toEqual([]);
  });
  it("does nothing with an empty selection or nothing to delete", async () => {
    seed("teacup");
    const calls = spySend();
    await deleteSelection();
    useProject.setState({ selection: ["no_such_thing"] });
    await deleteSelection();
    expect(calls).toEqual([]);
  });
});

describe("checkModel", () => {
  it("keeps the engine's diagnostics for the panels", async () => {
    vi.mocked(api.check).mockResolvedValueOnce({
      ok: false, global: [{ severity: "error", message: "boom", source: "build" }],
      diagnostics: { x: [{ severity: "warning", message: "w", source: "units" }] },
    });
    await checkModel();
    const c = useUi.getState().check!;
    expect(c.ok).toBe(false);
    expect(c.global[0].message).toBe("boom");
    expect(c.byVar.x[0].message).toBe("w");
  });
  it("shows a failed check as an error", async () => {
    vi.mocked(api.check).mockRejectedValueOnce(new Error("engine down"));
    await checkModel();
    expect(useProject.getState().error).toBe("engine down");
  });
});

describe("confirmDiscard", () => {
  it("asks only when there are unsaved changes", () => {
    seed("teacup");
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    expect(confirmDiscard()).toBe(true);
    expect(confirm).not.toHaveBeenCalled();
    useProject.setState((s) => ({ project: { ...s.project!, dirty: true } }));
    expect(confirmDiscard()).toBe(false);
    confirm.mockReturnValue(true);
    expect(confirmDiscard()).toBe(true);
    confirm.mockRestore();
  });
});
