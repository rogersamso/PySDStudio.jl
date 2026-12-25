// Upload/download helpers: which files can go, what an upload opens, dropped folders, the page drop.
import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("../api/client", () => import("../test/api"));
import { api, ApiError } from "../api/client";
import { useProject } from "../store/project";
import { useCanvas } from "../canvas/state";
import { fixture, seed } from "../test/fixtures";
import { useUi } from "./ui";
import {
  DEFAULT_INFO, droppedFiles, formatSize, inside, installDropUpload, isDataFile, isModelFile, openUploaded, opensModel,
  pickedFiles, sortOut, uploadFiles, useTransfer, type Picked,
} from "./transfer";

const WS = "/home/u/.pysdstudio/uploads";
const info = { ...DEFAULT_INFO, workspace: WS, limit: 1000 };
const pick = (path: string, size = 10): Picked => ({ file: new File(["x".repeat(size)], path.split("/").at(-1)!), path });

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(api.upload).mockImplementation(async (_f, name, opts = {}) =>
    ({ batch: opts.into ? null : (opts.batch ?? "0123456789abcdef"), folder: `${WS}/0123456789abcdef`, files: [name], skipped: [] }));
  useTransfer.setState({ mode: null, dropped: [] });
  useUi.setState({ dialog: null });
  useCanvas.getState().setTidyAfterImport(false);
  seed("teacup");
});

describe("which files go", () => {
  it("types, sizes and hidden files", () => {
    const { ok, refused } = sortOut([pick("m.mdl"), pick("p/p.jl"), pick("p/p.studio.json"), pick("d.xlsx"), pick("a.zip"),
      pick("run.sh"), pick("x.json"), pick("big.csv", 1001), pick("p/.DS_Store"), pick("__MACOSX/p/._p.jl")], info);
    expect(ok.map((f) => f.path)).toEqual(["m.mdl", "p/p.jl", "p/p.studio.json", "d.xlsx", "a.zip"]);
    expect(refused).toEqual([
      { path: "run.sh", why: "not a model, DSL or data file" }, { path: "x.json", why: "not a model, DSL or data file" },
      { path: "big.csv", why: "larger than 1000 B" },
    ]);
    expect(sortOut([pick("noext")], info).refused).toHaveLength(1);
  });
  it("a Python PySD model: the .py and the .json files PySD writes beside it", () => {
    const withPy = { ...info, extensions: [...info.extensions, ".py", ".json"] };
    const { ok, refused } = sortOut([pick("m.py"), pick("_subscripts_m.json"), pick("modules_m/_modules.json"),
      pick("modules_m/energy/coal.py"), pick("notes.json")], withPy);
    expect(ok.map((f) => f.path)).toEqual(["m.py", "_subscripts_m.json", "modules_m/_modules.json", "modules_m/energy/coal.py"]);
    expect(refused.map((r) => r.path)).toEqual(["notes.json"]);
    expect(opensModel([pick("m.py")])).toBe(true);
  });

  it("names, sizes, folders", () => {
    expect(opensModel([pick("d.csv"), pick("m.XMILE")])).toBe(true);
    expect(opensModel([pick("d.csv"), pick("e.nc")])).toBe(false);
    expect(opensModel([pick("p.zip")])).toBe(true);
    expect(isModelFile("a/b.stmx") && isDataFile("x.NC") && !isDataFile("x.jl")).toBe(true);
    expect([formatSize(12), formatSize(2048), formatSize(3 * 2 ** 20)]).toEqual(["12 B", "2 KB", "3.0 MB"]);
    expect(inside(`${WS}/ab/teacup`, WS)).toBe(true);
    expect(inside(`${WS}/`, `${WS}/`)).toBe(true);
    expect(inside(`${WS}x/teacup`, WS)).toBe(false);
    expect(inside(null, WS) || inside("/a", "")).toBe(false);
  });
  it("files from an input: a folder picker's paths", () => {
    const f = new File(["x"], "a.jl");
    Object.defineProperty(f, "webkitRelativePath", { value: "proj/a.jl" });
    const g = new File(["y"], "b.csv");
    const list = { 0: f, 1: g, length: 2, item: (i: number) => [f, g][i], [Symbol.iterator]: function* () { yield f; yield g; } };
    expect(pickedFiles(list as unknown as FileList).map((p) => p.path)).toEqual(["proj/a.jl", "b.csv"]);
    expect(pickedFiles(null)).toEqual([]);
  });
});

describe("uploadFiles", () => {
  it("a model: one batch, then it opens (an import tidies the diagram)", async () => {
    const p = fixture("arrays");
    vi.mocked(api.openUpload).mockResolvedValueOnce(p as never);
    const seen: string[] = [];
    const r = await uploadFiles([pick("arrays.mdl"), pick("inputs.xlsx")], info, (i, path) => seen.push(`${i}:${path}`));
    expect(r).toEqual({ kind: "opened", name: "arrays" });
    expect(seen).toEqual(["0:arrays.mdl", "1:inputs.xlsx"]);
    expect(vi.mocked(api.upload).mock.calls.map((c) => [c[1], c[2]])).toEqual([
      ["arrays.mdl", { batch: undefined }], ["inputs.xlsx", { batch: "0123456789abcdef" }]]);
    expect(api.openUpload).toHaveBeenCalledWith("0123456789abcdef", undefined);
    expect(useProject.getState().project?.name).toBe("arrays");
    expect(useCanvas.getState().tidyAfterImport).toBe(true);
  });
  it("a project folder opens as it is (no tidying)", async () => {
    vi.mocked(api.openUpload).mockResolvedValueOnce(fixture("teacup") as never);
    await uploadFiles([pick("teacup/teacup.jl"), pick("teacup/teacup.studio.json")], info);
    expect(useCanvas.getState().tidyAfterImport).toBe(false);
  });
  it("several models in it: the choices; then the one chosen opens", async () => {
    vi.mocked(api.openUpload).mockRejectedValueOnce(new ApiError("the upload holds several models: choose one", 400, ["a.mdl", "b.mdl"]));
    const r = await uploadFiles([pick("both.zip")], info);
    expect(r).toEqual({ kind: "choose", batch: "0123456789abcdef", choices: ["a.mdl", "b.mdl"], message: "the upload holds several models: choose one" });
    vi.mocked(api.openUpload).mockResolvedValueOnce(fixture("teacup") as never);
    expect(await openUploaded("0123456789abcdef", "b.mdl")).toEqual({ kind: "opened", name: "teacup" });
    expect(api.openUpload).toHaveBeenLastCalledWith("0123456789abcdef", "b.mdl");
    expect(useCanvas.getState().tidyAfterImport).toBe(true);
  });
  it("other errors reach the caller", async () => {
    vi.mocked(api.openUpload).mockRejectedValueOnce(new ApiError("no model in the upload", 400));
    await expect(uploadFiles([pick("x.jl")], info)).rejects.toThrow("no model in the upload");
    vi.mocked(api.upload).mockRejectedValueOnce(new ApiError("too large", 413));
    await expect(uploadFiles([pick("x.jl")], info)).rejects.toThrow("too large");
    await expect(uploadFiles([], info)).rejects.toThrow("no file");
  });
  it("data files: into an uploaded project's folder, else an upload of their own", async () => {
    const p = useProject.getState().project!;
    useProject.setState({ project: { ...p, path: `${WS}/0123456789abcdef/teacup` } });
    const r = await uploadFiles([pick("inputs.xlsx")], info);
    expect(r).toMatchObject({ kind: "data", intoProject: true, files: ["inputs.xlsx"] });
    expect(vi.mocked(api.upload).mock.calls[0][2]).toEqual({ into: "project" });
    useProject.setState({ project: { ...p, path: "/home/u/models/teacup" } });
    const r2 = await uploadFiles([pick("a.csv"), pick("b.csv")], info);
    expect(r2).toEqual({ kind: "data", intoProject: false, files: ["a.csv", "b.csv"], folder: `${WS}/0123456789abcdef` });
    expect(vi.mocked(api.upload).mock.calls[2][2]).toEqual({ batch: "0123456789abcdef" });
    expect(api.openUpload).not.toHaveBeenCalled();
  });
});

// a dropped folder, as Chromium gives it: entries read in pieces, then an empty piece
function fileEntry(path: string) {
  const name = path.split("/").at(-1)!;
  return { isFile: true, isDirectory: false, name, file: (ok: (f: File) => void) => ok(new File(["x"], name)) };
}
function dirEntry(name: string, children: object[]) {
  return {
    isFile: false, isDirectory: true, name,
    createReader: () => { let given = false; return { readEntries: (ok: (e: object[]) => void) => { ok(given ? [] : children); given = true; } }; },
  };
}

describe("drops", () => {
  it("a dropped folder: its files, with their paths", async () => {
    const dt = { items: [
      { kind: "file", webkitGetAsEntry: () => dirEntry("proj", [fileEntry("a.jl"), dirEntry("data", [fileEntry("d.csv")])]) },
      { kind: "file", webkitGetAsEntry: () => fileEntry("m.mdl") },
    ], files: [] };
    expect((await droppedFiles(dt as unknown as DataTransfer)).map((p) => p.path)).toEqual(["proj/a.jl", "proj/data/d.csv", "m.mdl"]);
  });
  it("a browser without entries: the plain files", async () => {
    const f = new File(["x"], "m.mdl");
    expect((await droppedFiles({ items: [], files: [f] } as unknown as DataTransfer)).map((p) => p.path)).toEqual(["m.mdl"]);
    expect(await droppedFiles({} as unknown as DataTransfer)).toEqual([]);
  });
  it("files dropped on the page open the upload dialog with them", async () => {
    const off = installDropUpload();
    const f = new File(["x"], "m.mdl");
    const ev = (type: string, types = ["Files"]) => {
      const e = new Event(type, { cancelable: true }) as DragEvent;
      Object.defineProperty(e, "dataTransfer", { value: { types, items: [], files: [f], dropEffect: "none" } });
      window.dispatchEvent(e);
      return e;
    };
    expect(ev("dragover").defaultPrevented).toBe(true);
    expect(ev("dragover", ["text/plain"]).defaultPrevented).toBe(false);       // text drags aren't ours
    ev("drop", ["text/plain"]);
    await new Promise((r) => setTimeout(r, 0));
    expect(useTransfer.getState().mode).toBeNull();
    useUi.setState({ dialog: "open" });                                         // another dialog is open: left alone
    expect(ev("drop").defaultPrevented).toBe(true);
    await new Promise((r) => setTimeout(r, 0));
    expect(useTransfer.getState().mode).toBeNull();
    useUi.setState({ dialog: null });
    ev("drop");
    await vi.waitFor(() => expect(useTransfer.getState().mode).toBe("upload"));
    expect(useTransfer.getState().dropped.map((p) => p.path)).toEqual(["m.mdl"]);
    off();
    useTransfer.setState({ mode: null, dropped: [] });
    expect(ev("dragover").defaultPrevented).toBe(false);
  });
});
