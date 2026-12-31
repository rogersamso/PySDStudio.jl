// The file dialog over api.listDir: browse folders, pick files, open / import / save as / new.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
vi.mock("../api/client", () => import("../test/api"));
import { api } from "../api/client";
import { useProject } from "../store/project";
import { fixture, seed } from "../test/fixtures";
import { FileDialog } from "./FileDialog";

const tree: Record<string, { name: string; dir: boolean }[]> = {
  "/home/u": [
    { name: "models", dir: true }, { name: ".hidden", dir: true }, { name: "notes.txt", dir: false },
    { name: "teacup.mdl", dir: false }, { name: "main.jl", dir: false }, { name: "a.xmile", dir: false },
  ],
  "/home/u/models": [{ name: "sir", dir: true }],
  "/home/u/py": [{ name: "teacup.py", dir: false }, { name: "teacup.mdl", dir: false }],
  "/home": [{ name: "u", dir: true }],
};

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(api.listDir).mockImplementation(async (p?: string) => {
    const path = p || "/home/u";
    if (!tree[path]) throw new Error(`no folder ${path}`);
    return { path, entries: tree[path] };
  });
  seed("teacup");
});

const names = () => screen.queryAllByRole("option").map((o) => o.textContent);

describe("FileDialog open", () => {

  it("a slow first listing doesn't overwrite a folder typed meanwhile", async () => {
    let release!: () => void;
    const slow = new Promise<void>((r) => { release = r; });
    vi.mocked(api.listDir).mockImplementationOnce(async () => { await slow; return { path: "/home/u", entries: tree["/home/u"] }; });
    render(<FileDialog mode="open" onClose={() => {}} />);
    const folder = screen.getByLabelText("Folder") as HTMLInputElement;
    fireEvent.change(folder, { target: { value: "/home/u/models" } });
    fireEvent.keyDown(folder, { key: "Enter" });
    await vi.waitFor(() => expect(names()).toEqual(["sir"]));
    release();
    await new Promise((r) => setTimeout(r, 0));
    expect(names()).toEqual(["sir"]);
    expect(folder.value).toBe("/home/u/models");
  });
  it("a slow first listing doesn't replace a folder being typed (no Enter yet)", async () => {
    let release!: () => void;
    const slow = new Promise<void>((r) => { release = r; });
    vi.mocked(api.listDir).mockImplementationOnce(async () => { await slow; return { path: "/home/u", entries: tree["/home/u"] }; });
    render(<FileDialog mode="open" onClose={() => {}} />);
    const folder = screen.getByLabelText("Folder") as HTMLInputElement;
    fireEvent.change(folder, { target: { value: "/home/u/mod" } });
    release();
    await vi.waitFor(() => expect(names()).toEqual(["models", "main.jl"]));     // the listing came…
    expect(folder.value).toBe("/home/u/mod");                                  // …the text typed stays
    fireEvent.change(folder, { target: { value: "/home/u/models" } });
    fireEvent.keyDown(folder, { key: "Enter" });
    await vi.waitFor(() => expect(names()).toEqual(["sir"]));
    expect(folder.value).toBe("/home/u/models");
  });
  it("Open lists Python PySD models (.py) too", async () => {
    useProject.setState((s) => ({ project: { ...s.project!, path: "/home/u/py/teacup" } }));
    render(<FileDialog mode="open" onClose={() => {}} />);
    await vi.waitFor(() => expect(names()).toEqual(["teacup.py"]));
  });
  it("lists folders first and only .jl files, hides dot files", async () => {
    render(<FileDialog mode="open" onClose={() => {}} />);
    await vi.waitFor(() => expect(names()).toEqual(["models", "main.jl"]));
    expect(screen.getByRole("dialog", { name: "Open a model" })).toBeTruthy();
  });

  it("a click opens a folder; the up button goes back; Open this folder opens the folder", async () => {
    const onClose = vi.fn();
    vi.mocked(api.open).mockResolvedValueOnce(fixture("arrays") as never);
    render(<FileDialog mode="open" onClose={onClose} />);
    fireEvent.click(await screen.findByText("models"));
    await vi.waitFor(() => expect(names()).toEqual(["sir"]));
    fireEvent.click(screen.getByLabelText("Parent folder"));
    await vi.waitFor(() => expect(names()).toContain("main.jl"));
    fireEvent.click(screen.getByText("models"));
    await vi.waitFor(() => expect(names()).toEqual(["sir"]));
    fireEvent.click(screen.getByText("Open this folder"));
    await vi.waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(api.open).toHaveBeenCalledWith("/home/u/models");
    expect(useProject.getState().project!.name).toBe("arrays");
  });

  it("the up button goes to the engine's parent, and is off at a root", async () => {
    vi.mocked(api.listDir).mockImplementation(async (p?: string) => {
      if (!p || p === "C:\\Users\\u") return { path: "C:\\Users\\u", parent: "C:\\Users", entries: [] };
      if (p === "C:\\Users") return { path: "C:\\Users", parent: "C:\\", entries: [{ name: "u", dir: true }] };
      return { path: "C:\\", parent: null, entries: [{ name: "Users", dir: true }] };
    });
    render(<FileDialog mode="open" onClose={vi.fn()} />);
    const upBtn = () => screen.getByLabelText("Parent folder") as HTMLButtonElement;
    await vi.waitFor(() => expect(screen.getByLabelText<HTMLInputElement>("Folder").value).toBe("C:\\Users\\u"));
    fireEvent.click(upBtn());
    await vi.waitFor(() => expect(names()).toEqual(["u"]));
    expect(api.listDir).toHaveBeenLastCalledWith("C:\\Users");
    fireEvent.click(upBtn());
    await vi.waitFor(() => expect(names()).toEqual(["Users"]));
    expect(upBtn().disabled).toBe(true);
  });

  it("a click selects a file, double-click (or Open) opens it", async () => {
    const onClose = vi.fn();
    vi.mocked(api.open).mockResolvedValue(fixture("arrays") as never);
    render(<FileDialog mode="open" onClose={onClose} />);
    const f = await screen.findByText("main.jl");
    fireEvent.click(f);
    expect(screen.getByRole("option", { selected: true }).textContent).toBe("main.jl");
    fireEvent.click(screen.getByText("Open"));
    await vi.waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(api.open).toHaveBeenCalledWith("/home/u/main.jl");
    fireEvent.doubleClick(f);
    await vi.waitFor(() => expect(onClose).toHaveBeenCalledTimes(2));
  });

  it("a failed open keeps the dialog open", async () => {
    const onClose = vi.fn();
    render(<FileDialog mode="open" onClose={onClose} />);
    fireEvent.doubleClick(await screen.findByText("main.jl"));
    await vi.waitFor(() => expect(useProject.getState().error).toBe("not set"));
    expect(onClose).not.toHaveBeenCalled();
  });

  it("keyboard: arrows move the selection, Enter opens, Backspace goes up", async () => {
    render(<FileDialog mode="open" onClose={() => {}} />);
    await screen.findByText("models");
    const list = screen.getByRole("listbox");
    fireEvent.keyDown(list, { key: "ArrowDown" });
    fireEvent.keyDown(list, { key: "ArrowDown" });
    expect(screen.getByRole("option", { selected: true }).textContent).toBe("main.jl");
    fireEvent.keyDown(list, { key: "ArrowUp" });
    expect(screen.getByRole("option", { selected: true }).textContent).toBe("models");
    fireEvent.keyDown(list, { key: "Enter" });
    await vi.waitFor(() => expect(names()).toEqual(["sir"]));
    fireEvent.keyDown(list, { key: "Backspace" });
    await vi.waitFor(() => expect(names()).toContain("main.jl"));
  });

  it("typing a folder and Enter goes there; an unknown folder shows the error", async () => {
    render(<FileDialog mode="open" onClose={() => {}} />);
    await screen.findByText("models");
    const input = screen.getByLabelText("Folder");
    fireEvent.change(input, { target: { value: "/nowhere" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await screen.findByText("no folder /nowhere");
  });

  it("an empty folder says so", async () => {
    tree["/empty"] = [];
    useProject.setState((s) => ({ project: { ...s.project!, path: "/empty/teacup" } }));
    render(<FileDialog mode="open" onClose={() => {}} />);
    await screen.findByText("No folders or .jl/.py files here.");
    expect(api.listDir).toHaveBeenCalledWith("/empty");
  });

  it("Escape, the close button, Cancel and a click on the backdrop close it", async () => {
    const onClose = vi.fn();
    const { container } = render(<FileDialog mode="open" onClose={onClose} />);
    await screen.findByText("models");
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    fireEvent.click(screen.getByTitle("Close (Esc)"));
    fireEvent.click(screen.getByText("Cancel"));
    fireEvent.mouseDown(container.querySelector(".modal-back")!);
    expect(onClose).toHaveBeenCalledTimes(4);
  });

  it("on a touch screen one tap opens a file", async () => {
    const mm = window.matchMedia;
    window.matchMedia = ((q: string) => ({ matches: q === "(pointer: coarse)", addEventListener() {}, removeEventListener() {} })) as never;
    vi.mocked(api.open).mockResolvedValue(fixture("arrays") as never);
    const onClose = vi.fn();
    try {
      render(<FileDialog mode="open" onClose={onClose} />);
      fireEvent.click(await screen.findByText("main.jl"));
      await vi.waitFor(() => expect(onClose).toHaveBeenCalled());
    } finally { window.matchMedia = mm; }
  });
});

describe("FileDialog import", () => {
  it("lists model files and imports the selected one", async () => {
    vi.mocked(api.import).mockResolvedValueOnce(fixture("arrays") as never);
    const onClose = vi.fn();
    render(<FileDialog mode="import" onClose={onClose} />);
    await vi.waitFor(() => expect(names()).toEqual(["models", "a.xmile", "teacup.mdl"]));
    const btn = screen.getByText("Import");
    expect(btn).toHaveProperty("disabled", true);
    fireEvent.click(screen.getByText("teacup.mdl"));
    fireEvent.click(btn);
    await vi.waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(api.import).toHaveBeenCalledWith("/home/u/teacup.mdl", undefined);
  });
});

describe("FileDialog save as", () => {
  it("checks the name, explains the rename and saves into the folder", async () => {
    useProject.setState((s) => ({ project: { ...s.project!, path: "/home/u/teacup" } }));
    vi.mocked(api.save).mockResolvedValueOnce({ path: "/home/u/cup2", name: "cup2", files: [] });
    const onClose = vi.fn();
    render(<FileDialog mode="saveAs" onClose={onClose} />);
    await vi.waitFor(() => expect(names()).toEqual(["models"]));      // folders only
    const name = screen.getByDisplayValue("teacup");
    fireEvent.change(name, { target: { value: "2cup" } });
    expect(screen.getByText(/A Julia identifier/)).toBeTruthy();
    expect(screen.getByText("Save here")).toHaveProperty("disabled", true);
    fireEvent.change(name, { target: { value: "cup2" } });
    expect(screen.getByText(/renamed from teacup to cup2/)).toBeTruthy();
    fireEvent.keyDown(name, { key: "Enter" });
    await vi.waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(api.save).toHaveBeenCalledWith("/home/u/cup2", "cup2");
  });
});

describe("FileDialog new", () => {
  it("creates a model with a valid name only", async () => {
    vi.mocked(api.newProject).mockResolvedValueOnce({ ...fixture("teacup"), name: "sir" } as never);
    const onClose = vi.fn();
    render(<FileDialog mode="new" onClose={onClose} />);
    expect(api.listDir).not.toHaveBeenCalled();
    const name = screen.getByDisplayValue("model");
    fireEvent.change(name, { target: { value: "bad name" } });
    fireEvent.click(screen.getByText("Create"));
    expect(api.newProject).not.toHaveBeenCalled();
    fireEvent.change(name, { target: { value: "sir" } });
    fireEvent.click(screen.getByText("Create"));
    await vi.waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(useProject.getState().project!.name).toBe("sir");
  });
});
