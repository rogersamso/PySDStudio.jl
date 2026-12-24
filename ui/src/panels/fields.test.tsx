// Form fields: commit on Enter/blur when valid and changed, revert on Esc; unit completion;
// key/value metadata; segmented buttons; collapsible sections.
import { describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { Field, KeyValueEditor, NumberInput, Section, Seg, TextInput, UnitInput } from "./fields";
import { seed } from "../test/fixtures";

describe("TextInput", () => {
  it("commits a changed value on Enter (blur), not an unchanged one", () => {
    const onCommit = vi.fn();
    render(<TextInput value="a" onCommit={onCommit} ariaLabel="t" />);
    const el = screen.getByLabelText("t");
    fireEvent.focus(el);
    fireEvent.blur(el);
    expect(onCommit).not.toHaveBeenCalled();
    fireEvent.focus(el);
    fireEvent.change(el, { target: { value: "b" } });
    fireEvent.keyDown(el, { key: "Enter" });
    fireEvent.blur(el);
    expect(onCommit).toHaveBeenCalledWith("b");
  });

  it("an invalid value shows why and reverts on blur; Esc reverts", () => {
    vi.useFakeTimers();
    try {
      const onCommit = vi.fn();
      render(<TextInput value="ok" onCommit={onCommit} ariaLabel="t" validate={(s) => (s.includes(" ") ? "no spaces" : null)} />);
      const el = screen.getByLabelText("t") as HTMLInputElement;
      fireEvent.focus(el);
      fireEvent.change(el, { target: { value: "a b" } });
      expect(el.getAttribute("aria-invalid")).toBe("true");
      expect(el.title).toBe("no spaces");
      fireEvent.blur(el);
      expect(onCommit).not.toHaveBeenCalled();
      expect(el.value).toBe("ok");
      fireEvent.focus(el);
      fireEvent.change(el, { target: { value: "zz" } });
      fireEvent.keyDown(el, { key: "Escape" });
      act(() => { vi.runAllTimers(); });
      expect(el.value).toBe("ok");
    } finally { vi.useRealTimers(); }
  });

  it("multiline: Ctrl+Enter commits, Esc reverts", () => {
    const onCommit = vi.fn();
    render(<TextInput value="x" multiline onCommit={onCommit} ariaLabel="m" />);
    const el = screen.getByLabelText("m") as HTMLTextAreaElement;
    el.focus();
    fireEvent.focus(el);
    fireEvent.change(el, { target: { value: "y" } });
    fireEvent.keyDown(el, { key: "Enter", ctrlKey: true });
    expect(onCommit).toHaveBeenCalledWith("y");
    el.focus();
    fireEvent.focus(el);
    fireEvent.change(el, { target: { value: "z" } });
    fireEvent.keyDown(el, { key: "Escape" });
    expect(el.value).toBe("x");
  });

  it("follows a new value from outside while not focused", () => {
    const { rerender } = render(<TextInput value="a" onCommit={() => {}} ariaLabel="t" />);
    rerender(<TextInput value="b" onCommit={() => {}} ariaLabel="t" />);
    expect((screen.getByLabelText("t") as HTMLInputElement).value).toBe("b");
  });
});

describe("NumberInput", () => {
  it("commits numbers, empty as null when allowed, refuses text", () => {
    const onCommit = vi.fn();
    const { rerender } = render(<NumberInput value={1} onCommit={onCommit} ariaLabel="n" />);
    const el = () => screen.getByLabelText("n") as HTMLInputElement;
    fireEvent.focus(el());
    fireEvent.change(el(), { target: { value: "2.5" } });
    fireEvent.blur(el());
    expect(onCommit).toHaveBeenLastCalledWith(2.5);
    fireEvent.focus(el());
    fireEvent.change(el(), { target: { value: "" } });
    fireEvent.blur(el());
    expect(onCommit).toHaveBeenLastCalledWith(null);
    fireEvent.focus(el());
    fireEvent.change(el(), { target: { value: "abc" } });
    expect(el().title).toBe("Not a number");
    rerender(<NumberInput value={null} onCommit={onCommit} ariaLabel="n" allowEmpty={false} />);
    fireEvent.change(el(), { target: { value: "" } });
    expect(el().title).toBe("Not a number");
  });
});

describe("UnitInput", () => {
  it("completes units (also the model's own), picks with Tab/Enter/arrows/click", async () => {
    seed("features");
    const onCommit = vi.fn();
    render(<UnitInput value="" onCommit={onCommit} />);
    const el = screen.getByLabelText("unit") as HTMLInputElement;
    fireEvent.focus(el);
    fireEvent.change(el, { target: { value: "per" } });
    const opts = screen.getAllByRole("option");
    expect(opts.map((o) => o.textContent).some((t) => t!.startsWith("person"))).toBe(true);
    fireEvent.keyDown(el, { key: "Tab" });
    expect(el.value.startsWith("person")).toBe(true);
    fireEvent.change(el, { target: { value: "m" } });
    fireEvent.keyDown(el, { key: "ArrowDown" });
    fireEvent.keyDown(el, { key: "ArrowUp" });
    const first = screen.getAllByRole("option")[0].querySelector(".mono")!.textContent!;
    fireEvent.keyDown(el, { key: "Enter" });
    expect(el.value).toBe(first);
    fireEvent.change(el, { target: { value: "k" } });
    const opt = screen.getAllByRole("option")[1];
    const sym = opt.querySelector(".mono")!.textContent!;
    fireEvent.mouseDown(opt);
    expect(el.value).toBe(sym);
    fireEvent.blur(el);
    expect(onCommit).toHaveBeenCalledWith(sym);
  });

  it("Ctrl+Space opens the list, Esc closes it then reverts; Enter commits", () => {
    vi.useFakeTimers();
    try {
      seed("teacup");
      const onCommit = vi.fn();
      render(<UnitInput value="yr" onCommit={onCommit} ariaLabel="u" />);
      const el = screen.getByLabelText("u") as HTMLInputElement;
      fireEvent.focus(el);
      fireEvent.keyDown(el, { key: " ", ctrlKey: true });
      fireEvent.keyDown(el, { key: "Escape" });
      fireEvent.change(el, { target: { value: "xyz" } });
      fireEvent.keyDown(el, { key: "Escape" });   // closes the (empty) list
      fireEvent.keyDown(el, { key: "Escape" });   // reverts
      act(() => { vi.runAllTimers(); });
      expect(el.value).toBe("yr");
      fireEvent.change(el, { target: { value: " wk " } });
      fireEvent.keyDown(el, { key: "Enter" });
      fireEvent.blur(el);
      expect(onCommit).toHaveBeenCalledWith("wk");
    } finally { vi.useRealTimers(); }
  });
});

describe("KeyValueEditor", () => {
  it("edits keys and JSON values, adds and removes keys", () => {
    const onCommit = vi.fn();
    render(<KeyValueEditor value={{ a: 1, b: "text" }} onCommit={onCommit} />);
    const val = screen.getByLabelText("value of a");
    fireEvent.focus(val);
    fireEvent.change(val, { target: { value: "[1,2]" } });
    fireEvent.blur(val);
    expect(onCommit).toHaveBeenLastCalledWith({ a: [1, 2], b: "text" });
    const vb = screen.getByLabelText("value of b");
    fireEvent.focus(vb);
    fireEvent.change(vb, { target: { value: "not json" } });
    fireEvent.blur(vb);
    expect(onCommit).toHaveBeenLastCalledWith({ a: 1, b: "not json" });
    const key = screen.getAllByLabelText("key")[0];
    fireEvent.focus(key);
    fireEvent.change(key, { target: { value: "z" } });
    fireEvent.blur(key);
    expect(onCommit).toHaveBeenLastCalledWith({ z: 1, b: "text" });
    fireEvent.click(screen.getByTitle("Remove b"));
    expect(onCommit).toHaveBeenLastCalledWith({ a: 1 });
    const nk = screen.getByLabelText("new key");
    fireEvent.change(nk, { target: { value: "c" } });
    fireEvent.keyDown(nk, { key: "Enter" });
    expect(onCommit).toHaveBeenLastCalledWith({ a: 1, b: "text", c: "" });
    fireEvent.change(nk, { target: { value: "a" } });          // taken: nothing
    fireEvent.keyDown(nk, { key: "Enter" });
    expect(onCommit).toHaveBeenCalledTimes(5);
  });
});

describe("Seg, Section, Field", () => {
  it("work", () => {
    const onChange = vi.fn();
    render(<Section title="T" actions={<span>act</span>}><Field label="L" hint="h" wide>
      <Seg value="a" ariaLabel="s" onChange={onChange} options={[{ value: "a", label: "A" }, { value: "b", label: "B", disabled: true }, { value: "c", label: "C" }]} />
    </Field></Section>);
    expect(screen.getByRole("radio", { name: "A" }).getAttribute("aria-checked")).toBe("true");
    fireEvent.click(screen.getByRole("radio", { name: "C" }));
    expect(onChange).toHaveBeenCalledWith("c");
    expect(screen.getByText("h")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /T/ }));
    expect(screen.queryByText("L")).toBeNull();
  });
});
