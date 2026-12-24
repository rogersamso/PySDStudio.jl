// The Insert menu: search operator templates and type one into the active equation editor.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
vi.mock("../api/client", () => import("../test/api"));
import { api } from "../api/client";
import { InsertMenu } from "./InsertMenu";
import { EquationEditor } from "../editor/EquationEditor";
import { useFunctions } from "../editor/functions";
import { setActiveEditor } from "../editor/active";
import { cm } from "../test/cm";
import { TEMPLATES } from "./lib/templates";

beforeEach(() => {
  vi.resetAllMocks();
  setActiveEditor(null);
  useFunctions.setState({ list: [], byName: new Map(), loaded: false });
});

describe("InsertMenu", () => {
  it("asks to click into an equation first", () => {
    render(<InsertMenu />);
    fireEvent.click(screen.getByText(/Insert/));
    fireEvent.click(screen.getAllByRole("menuitem")[0]);
    expect(screen.getByText(/Click into an equation first/)).toBeTruthy();
  });

  it("types the template into the focused editor; help from the engine's catalogue", async () => {
    const smooth = TEMPLATES.find((t) => t.fn === "smooth")!;
    vi.mocked(api.functions).mockResolvedValue([{ name: "smooth", signature: "smooth(x, τ)", doc: "first-order smooth", aka: "SMOOTH", category: "memory" }] as never);
    render(<><InsertMenu forVar="x" /><EquationEditor value="" varId="x" lint={false} ariaLabel="eq" /></>);
    await vi.waitFor(() => expect(useFunctions.getState().loaded).toBe(true));
    const view = cm("eq");
    act(() => { view.contentDOM.dispatchEvent(new FocusEvent("focus")); });
    setActiveEditor(view, "x");
    fireEvent.click(screen.getByText(/Insert/));
    const search = screen.getByPlaceholderText("Search operators…");
    fireEvent.change(search, { target: { value: "smooth" } });
    const item = screen.getAllByRole("menuitem").find((b) => b.textContent!.startsWith(smooth.label))!;
    expect(item.title).toBe("smooth(x, τ) — first-order smooth (aka SMOOTH)");
    fireEvent.mouseEnter(item);
    expect(screen.getByText("smooth(x, τ) — first-order smooth (aka SMOOTH)", { selector: ".menu-help" })).toBeTruthy();
    fireEvent.keyDown(search, { key: "Enter" });
    expect(view.state.doc.toString()).toContain("smooth(");
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("an editor of another variable doesn't count; Escape and a click outside close", () => {
    render(<><InsertMenu forVar="x" /><EquationEditor value="" varId="y" lint={false} ariaLabel="eq" /></>);
    setActiveEditor(cm("eq"), "y");
    fireEvent.click(screen.getByText(/Insert/));
    fireEvent.click(screen.getAllByRole("menuitem")[0]);
    expect(screen.getByText(/Click into an equation first/)).toBeTruthy();
    fireEvent.keyDown(screen.getByPlaceholderText("Search operators…"), { key: "Escape" });
    expect(screen.queryByRole("menu")).toBeNull();
    fireEvent.click(screen.getByText(/Insert/));
    fireEvent.mouseDown(document.body);
    expect(screen.queryByRole("menu")).toBeNull();
  });
});
