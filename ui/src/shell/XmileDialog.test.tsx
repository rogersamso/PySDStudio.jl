// Export → XMILE…: the toolbar button opens the dialog; Download hands the file to the browser and
// lists the warnings (a variable's name jumps to it); Save writes it next to the project; errors show.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
vi.mock("../api/client", () => import("../test/api"));
import { api, ApiError } from "../api/client";
import { useProject } from "../store/project";
import { seed } from "../test/fixtures";
import { Toolbar } from "./Toolbar";
import { XmileDialog } from "./XmileDialog";
import { downloadText, useXmile } from "./xmile";

const NOTES = [
  { severity: "warning" as const, variable: "heat_loss_to_room", message: "the equation of `heat_loss_to_room` not exported: the function `foo`." },
  { severity: "warning" as const, message: "a warning about the whole model" },
  { severity: "info" as const, message: "Δt is written as its value." },
  { severity: "info" as const, variable: "teacup_temperature", message: "a rate became a flow." },
];

let created: Blob[] = [];
const anchorClick = HTMLAnchorElement.prototype.click;
beforeEach(() => {
  HTMLAnchorElement.prototype.click = () => {};      // jsdom can't navigate
  vi.resetAllMocks();
  useXmile.setState({ open: false });
  seed("teacup");
  created = [];
  URL.createObjectURL = vi.fn((b: Blob) => { created.push(b); return "blob:x"; }) as never;
  URL.revokeObjectURL = vi.fn();
});
afterEach(() => { vi.useRealTimers(); HTMLAnchorElement.prototype.click = anchorClick; });

const click = (name: string | RegExp) => act(async () => { fireEvent.click(screen.getByRole("button", { name })); });

describe("Export → XMILE", () => {
  it("the toolbar button opens the dialog; it is off for a Python PySD model and without a model", () => {
    render(<Toolbar />);
    const btn = screen.getByTitle(/^Export → XMILE…/);
    fireEvent.click(btn);
    expect(useXmile.getState().open).toBe(true);
    expect(screen.getByRole("dialog", { name: "Export to XMILE" })).toBeTruthy();
    act(() => { useProject.setState((s) => ({ project: { ...s.project!, backend: "python" } })); });
    expect(screen.getByTitle(/^Export → XMILE…/).getAttribute("title")).toContain("convert it first");
    expect(screen.getByTitle(/^Export → XMILE…/)).toHaveProperty("disabled", true);
    act(() => { useProject.setState({ project: null }); });
    expect(screen.getByTitle(/^Export → XMILE…/)).toHaveProperty("disabled", true);
  });

  it("nothing shows while closed", () => {
    const { container } = render(<XmileDialog />);
    expect(container.innerHTML).toBe("");
  });

  it("Download: the file goes to the browser, warnings are listed, a variable's name selects it", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout"] });
    vi.mocked(api.exportXmile).mockResolvedValueOnce({ name: "teacup.xmile", xmile: "<xmile/>", notes: NOTES, warnings: 2 });
    useXmile.setState({ open: true });
    render(<XmileDialog />);
    await click(/Download teacup\.xmile/);
    expect(api.exportXmile).toHaveBeenCalledWith({});
    expect(created).toHaveLength(1);
    expect(created[0].type).toBe("application/xml");
    vi.runAllTimers();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:x");
    expect(screen.getByRole("status").textContent).toBe("Downloaded teacup.xmile. 2 things were not exported as they are:");
    const warnings = screen.getByRole("list", { name: "Warnings" }).querySelectorAll("li");
    expect(warnings).toHaveLength(2);
    expect(screen.getByText("2 notes on how it was written")).toBeTruthy();
    expect(screen.getByRole("list", { name: "Notes" }).textContent).toContain("teacup_temperaturea rate became a flow.");
    await click("heat_loss_to_room");
    expect(useProject.getState().selection).toEqual(["heat_loss_to_room"]);
    expect(useXmile.getState().open).toBe(false);
  });

  it("everything exported: says so, no lists; one warning reads in the singular", async () => {
    vi.mocked(api.exportXmile).mockResolvedValueOnce({ name: "teacup.xmile", xmile: "<xmile/>", notes: [], warnings: 0 });
    useXmile.setState({ open: true });
    const { rerender } = render(<XmileDialog />);
    await click(/Download/);
    expect(screen.getByRole("status").textContent).toContain("Everything was exported.");
    expect(screen.queryByRole("list", { name: "Warnings" })).toBeNull();
    vi.mocked(api.exportXmile).mockResolvedValueOnce({ name: "teacup.xmile", xmile: "<xmile/>", notes: [NOTES[1], NOTES[2]], warnings: 1 });
    await click(/Download/);
    rerender(<XmileDialog />);
    expect(screen.getByRole("status").textContent).toContain("1 thing was not exported as they are:");
    expect(screen.getByText("1 note on how it was written")).toBeTruthy();
  });

  it("Save next to the project: needs a folder; writes there and says where", async () => {
    useXmile.setState({ open: true });
    const { unmount } = render(<XmileDialog />);
    const save = screen.getByRole("button", { name: "Save next to the project" });
    expect(save).toHaveProperty("disabled", true);
    expect(save.getAttribute("title")).toContain("Save the model first");
    unmount();
    useProject.setState((s) => ({ project: { ...s.project!, path: "/home/u/teacup" } }));
    vi.mocked(api.exportXmile).mockResolvedValueOnce({ name: "teacup.xmile", file: "/home/u/teacup/teacup.xmile", notes: [], warnings: 0 });
    render(<XmileDialog />);
    expect(screen.getByRole("button", { name: "Save next to the project" }).getAttribute("title")).toBe("Write /home/u/teacup/teacup.xmile");
    await click("Save next to the project");
    expect(api.exportXmile).toHaveBeenCalledWith({ save: true });
    expect(created).toHaveLength(0);
    expect(screen.getByRole("status").textContent).toContain("Written to /home/u/teacup/teacup.xmile.");
  });

  it("an error shows; Escape, the backdrop and Close close it", async () => {
    vi.mocked(api.exportXmile).mockRejectedValueOnce(new ApiError("a Python PySD model can't be exported", 409));
    useXmile.setState({ open: true });
    const { container } = render(<XmileDialog />);
    await click(/Download/);
    expect(screen.getByRole("alert").textContent).toBe("a Python PySD model can't be exported");
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(useXmile.getState().open).toBe(false);
    act(() => useXmile.setState({ open: true }));
    fireEvent.mouseDown(container.querySelector(".modal-back")!);
    expect(useXmile.getState().open).toBe(false);
    act(() => useXmile.setState({ open: true }));
    await click("Close");
    expect(useXmile.getState().open).toBe(false);
    act(() => useXmile.setState({ open: true }));
    fireEvent.mouseDown(screen.getByRole("dialog"));
    expect(useXmile.getState().open).toBe(true);
  });

  it("a note without a variable does nothing when shown", async () => {
    vi.mocked(api.exportXmile).mockResolvedValueOnce({ name: "teacup.xmile", xmile: "<xmile/>", notes: [NOTES[1]], warnings: 1 });
    useXmile.setState({ open: true });
    render(<XmileDialog />);
    await click(/Download/);
    expect(screen.getByRole("list", { name: "Warnings" }).querySelector("button")).toBeNull();
  });

  it("downloadText: a temporary link clicked once", () => {
    const clicks: string[] = [];
    HTMLAnchorElement.prototype.click = function (this: HTMLAnchorElement) { clicks.push(this.download); };
    downloadText("m.xmile", "<x/>", "text/plain");
    expect(clicks).toEqual(["m.xmile"]);
    expect(created[0].type).toBe("text/plain");
    expect(document.querySelector("a[download]")).toBeNull();
  });
});
