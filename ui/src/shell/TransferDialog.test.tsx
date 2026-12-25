// The upload and download dialogs: pick or drop files, what is refused, open, choose, data only;
// the project .zip and the runs' downloads as plain links (the token in the query).
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
vi.mock("../api/client", () => import("../test/api"));
import { api, ApiError } from "../api/client";
import { useProject } from "../store/project";
import { fixture, seed } from "../test/fixtures";
import { TransferDialog } from "./TransferDialog";
import { FileDialog } from "./FileDialog";
import { Toolbar } from "./Toolbar";
import { useTransfer } from "./transfer";
import type { RunRecord } from "../doc/types";

const WS = "/home/u/.pysdstudio/uploads";
const file = (name: string, size = 3) => new File(["x".repeat(size)], name);

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(api.filesInfo).mockResolvedValue({ workspace: WS, limit: 100,
    extensions: [".csv", ".jl", ".mdl", ".studio.json", ".xlsx", ".zip"] });
  vi.mocked(api.upload).mockImplementation(async (_f, name, opts = {}) =>
    ({ batch: opts.into ? null : (opts.batch ?? "0123456789abcdef"), folder: `${WS}/0123456789abcdef`, files: [name], skipped: [] }));
  vi.mocked(api.listDir).mockResolvedValue({ path: "/home/u", entries: [] });
  useTransfer.setState({ mode: null, dropped: [] });
  seed("teacup");
});

const choose = (testid: string, files: File[]) =>
  act(async () => { fireEvent.change(screen.getByTestId(testid), { target: { files } }); });
const listed = () => Array.from(screen.queryByRole("list", { name: "Files" })?.querySelectorAll("li") ?? []).map((l) => l.textContent);

describe("upload dialog", () => {
  it("nothing shows while closed", () => {
    const { container } = render(<TransferDialog />);
    expect(container.innerHTML).toBe("");
  });

  it("picked files: the refused ones say why; upload and open closes the dialog", async () => {
    useTransfer.getState().open("upload");
    render(<TransferDialog />);
    await vi.waitFor(() => expect(screen.getByText(/Up to 100 B a file/)).toBeTruthy());
    expect(screen.getByRole("button", { name: "Upload" })).toHaveProperty("disabled", true);
    expect(screen.getByTestId("upload-folder").hasAttribute("webkitdirectory")).toBe(true);
    await choose("upload-files", [file("teacup.mdl"), file("inputs.xlsx"), file("run.sh"), file("big.csv", 200)]);
    expect(listed()).toEqual(["teacup.mdl3 B", "inputs.xlsx3 B", "run.shnot a model, DSL or data file", "big.csvlarger than 100 B"]);
    vi.mocked(api.openUpload).mockResolvedValueOnce(fixture("arrays") as never);
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Upload and open" })); });
    expect(vi.mocked(api.upload).mock.calls.map((c) => c[1])).toEqual(["teacup.mdl", "inputs.xlsx"]);
    expect(useProject.getState().project?.name).toBe("arrays");
    expect(useTransfer.getState().mode).toBeNull();
  });

  it("asks before replacing a model with unsaved changes", async () => {
    const p = useProject.getState().project!;
    useProject.setState({ project: { ...p, dirty: true } });
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    useTransfer.getState().open("upload", [{ file: file("m.mdl"), path: "m.mdl" }]);
    render(<TransferDialog />);
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Upload and open" })); });
    expect(confirm).toHaveBeenCalled();
    expect(api.upload).not.toHaveBeenCalled();
    confirm.mockRestore();
  });

  it("dropped files and folders join the list; Clear empties it", async () => {
    useTransfer.getState().open("upload", [{ file: file("a.jl"), path: "proj/a.jl" }]);
    render(<TransferDialog />);
    expect(listed()).toEqual(["proj/a.jl3 B"]);
    const zone = screen.getByTestId("drop-zone");
    fireEvent.dragOver(zone);
    expect(zone.className).toContain("over");
    fireEvent.dragLeave(zone);
    expect(zone.className).not.toContain("over");
    await act(async () => { fireEvent.drop(zone, { dataTransfer: { items: [], files: [file("proj.studio.json")] } }); });
    expect(listed()).toEqual(["proj/a.jl3 B", "proj.studio.json3 B"]);
    const f = file("d.csv");
    Object.defineProperty(f, "webkitRelativePath", { value: "proj/data/d.csv" });
    await choose("upload-folder", [f]);
    expect(listed()).toHaveLength(3);
    fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    expect(listed()).toEqual([]);
  });

  it("several models: buttons to choose one", async () => {
    useTransfer.getState().open("upload", [{ file: file("both.zip"), path: "both.zip" }]);
    render(<TransferDialog />);
    vi.mocked(api.openUpload).mockRejectedValueOnce(new ApiError("the upload holds several models: choose one", 400, ["a.mdl", "b.mdl"]));
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Upload and open" })); });
    const group = screen.getByRole("group", { name: "Choose what to open" });
    expect(group.textContent).toContain("several models");
    vi.mocked(api.openUpload).mockResolvedValueOnce(fixture("teacup") as never);
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "b.mdl" })); });
    expect(api.openUpload).toHaveBeenLastCalledWith("0123456789abcdef", "b.mdl");
    expect(useTransfer.getState().mode).toBeNull();
  });

  it("an error shows and the dialog stays", async () => {
    useTransfer.getState().open("upload", [{ file: file("x.jl"), path: "x.jl" }]);
    render(<TransferDialog />);
    vi.mocked(api.upload).mockRejectedValueOnce(new ApiError("x.jl is too large", 413));
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Upload and open" })); });
    expect(screen.getByRole("alert").textContent).toBe("x.jl is too large");
    expect(useTransfer.getState().mode).toBe("upload");
  });

  it("data files alone: where they went", async () => {
    useTransfer.getState().open("upload", [{ file: file("a.csv"), path: "a.csv" }]);
    const { unmount } = render(<TransferDialog />);
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Upload" })); });
    expect(screen.getByRole("status").textContent).toContain(`${WS}/0123456789abcdef/a.csv`);
    expect(screen.getByRole("button", { name: "Close" })).toBeTruthy();
    unmount();
    const p = useProject.getState().project!;
    useProject.setState({ project: { ...p, path: `${WS}/0123456789abcdef/teacup` } });
    useTransfer.getState().open("upload", [{ file: file("a.csv"), path: "a.csv" }, { file: file("b.csv"), path: "b.csv" }]);
    render(<TransferDialog />);
    await vi.waitFor(() => expect(screen.getByText(/Up to 100 B/)).toBeTruthy());
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Upload" })); });
    expect(screen.getByRole("status").textContent).toContain("into the project's folder: a.csv, b.csv");
  });

  it("Escape and the backdrop close it; the engine's limits are optional", async () => {
    vi.mocked(api.filesInfo).mockRejectedValue(new Error("old engine"));
    useTransfer.getState().open("upload");
    render(<TransferDialog />);
    expect(screen.getByText(/Up to 100.0 MB a file/)).toBeTruthy();
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(useTransfer.getState().mode).toBeNull();
  });

  it("the choose buttons open the file and folder pickers", () => {
    useTransfer.getState().open("upload");
    render(<TransferDialog />);
    const files = vi.spyOn(screen.getByTestId("upload-files"), "click").mockImplementation(() => {});
    const folder = vi.spyOn(screen.getByTestId("upload-folder"), "click").mockImplementation(() => {});
    fireEvent.click(screen.getByRole("button", { name: "Choose files…" }));
    fireEvent.click(screen.getByRole("button", { name: "Choose a folder…" }));
    expect([files.mock.calls.length, folder.mock.calls.length]).toEqual([1, 1]);
  });

  it("the toolbar's Upload and Download buttons open the dialogs", () => {
    render(<Toolbar />);
    fireEvent.click(screen.getByTitle(/^Upload from this device/));
    expect(useTransfer.getState().mode).toBe("upload");
    expect(screen.getByRole("dialog", { name: "Upload from this device" })).toBeTruthy();
    act(() => useTransfer.getState().open(null));
    fireEvent.click(screen.getByTitle(/^Download to this device/));
    expect(screen.getByRole("dialog", { name: "Download to this device" })).toBeTruthy();
  });

  it("the Open dialog leads here", () => {
    render(<FileDialog mode="open" onClose={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "From this device…" }));
    expect(useTransfer.getState().mode).toBe("upload");
  });
});

describe("download dialog", () => {
  const run = (id: string, status: RunRecord["status"]): RunRecord =>
    ({ id, name: `Run ${id}`, status, createdAt: "2026-12-25T10:00:00", params: {} }) as RunRecord;

  it("the project .zip and each finished run's formats, newest first, as plain links", () => {
    useProject.setState({ runs: [run("1", "done"), run("2", "error"), run("3", "done")] });
    useTransfer.getState().open("download");
    render(<TransferDialog />);
    const zip = screen.getByRole("link", { name: /teacup\.zip/ });
    expect(zip.getAttribute("href")).toBe("/api/project/export?token=t");
    expect(zip.getAttribute("download")).toBe("teacup.zip");
    const runs = screen.getByRole("list", { name: "Runs" }).querySelectorAll("li");
    expect(Array.from(runs).map((l) => l.querySelector("span")!.textContent)).toEqual(["Run 3", "Run 1"]);
    expect(Array.from(runs[0].querySelectorAll("a")).map((a) => a.getAttribute("href"))).toEqual([
      "/api/runs/3/export?format=csv&layout=long&token=t", "/api/runs/3/export?format=csv&layout=wide&token=t",
      "/api/runs/3/export?format=xlsx&token=t"]);
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(useTransfer.getState().mode).toBeNull();
  });

  it("a very large workbook asks first", () => {
    useProject.setState({ runs: [{ ...run("1", "done"), times: 1000, elements: 5000 }] });
    useTransfer.getState().open("download");
    render(<TransferDialog />);
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    const excel = screen.getByRole("link", { name: "Excel" });
    const ev = new MouseEvent("click", { bubbles: true, cancelable: true });
    excel.dispatchEvent(ev);
    expect(confirm).toHaveBeenCalled();
    expect(ev.defaultPrevented).toBe(true);
    confirm.mockRestore();
  });

  it("no model, no runs", () => {
    useProject.setState({ project: null, runs: [] });
    useTransfer.getState().open("download");
    render(<TransferDialog />);
    expect(screen.getByText("No model is open.")).toBeTruthy();
    expect(screen.getByText("No finished runs yet.")).toBeTruthy();
    fireEvent.mouseDown(document.querySelector(".modal-back")!);
    expect(useTransfer.getState().mode).toBeNull();
  });
});
