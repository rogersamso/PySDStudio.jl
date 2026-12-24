// The generated-code view: one tab per file (main first), follows the version, copy, errors.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
vi.mock("../api/client", () => import("../test/api"));
import { api } from "../api/client";
import { useProject } from "../store/project";
import { seed } from "../test/fixtures";
import { CodeView, orderFiles } from "./CodeView";

beforeEach(() => vi.resetAllMocks());

describe("orderFiles", () => {
  it("puts the main file first, then the rest by name", () => {
    expect(orderFiles(["dims.jl", "teacup.jl", "a.jl"], "teacup.jl")).toEqual(["teacup.jl", "a.jl", "dims.jl"]);
    expect(orderFiles(["b.jl", "a.jl"])).toEqual(["a.jl", "b.jl"]);
  });
});

describe("CodeView", () => {
  it("shows the files of the model and switches tabs", async () => {
    seed("teacup");
    vi.mocked(api.code).mockResolvedValue({ files: { "dims.jl": "const cup = 1", "teacup.jl": "using PySD" } });
    const { container } = render(<CodeView onClose={() => {}} />);
    await vi.waitFor(() => expect(screen.getAllByRole("tab").map((t) => t.textContent)).toEqual(["teacup.jl", "dims.jl"]));
    await vi.waitFor(() => expect(container.querySelector(".cm-content")!.textContent).toBe("using PySD"));
    fireEvent.click(screen.getByText("dims.jl"));
    await vi.waitFor(() => expect(container.querySelector(".cm-content")!.textContent).toBe("const cup = 1"));
    const write = vi.fn(async () => {});
    Object.defineProperty(navigator, "clipboard", { value: { writeText: write }, configurable: true });
    fireEvent.click(screen.getByLabelText("Copy this file"));
    expect(write).toHaveBeenCalledWith("const cup = 1");
  });

  it("fetches again when the model changes and shows errors", async () => {
    seed("teacup");
    vi.mocked(api.code).mockResolvedValueOnce({ files: { "teacup.jl": "v1" } });
    render(<CodeView onClose={() => {}} />);
    await vi.waitFor(() => expect(api.code).toHaveBeenCalledTimes(1));
    vi.mocked(api.code).mockRejectedValueOnce(new Error("cannot write"));
    act(() => useProject.setState((s) => ({ project: { ...s.project!, version: 5 } })));
    await screen.findByText("cannot write");
  });
});
