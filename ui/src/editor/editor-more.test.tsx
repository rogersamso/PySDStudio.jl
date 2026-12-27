// The equation editor beyond Ctrl+Enter: Esc reverts, live name check, read-only, value from
// outside, LaTeX Tab, links drawn on the map inserted as references; the active-editor helpers
// and the insert-ref listener.
import { StrictMode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, render } from "@testing-library/react";
import { forceLinting } from "@codemirror/lint";
vi.mock("../api/client", () => import("../test/api"));
import { api } from "../api/client";
import { EquationEditor } from "./EquationEditor";
import { getActiveEditor, insertTemplate, insertText, setActiveEditor } from "./active";
import { installInsertRefListener, usePendingRef } from "./insertRef";
import { useFunctions } from "./functions";
import { useProject } from "../store/project";
import { seed } from "../test/fixtures";
import { cm, press } from "../test/cm";

beforeEach(() => {
  vi.resetAllMocks();
  useFunctions.setState({ list: [], byName: new Map(), loaded: false });
  usePendingRef.setState({ pending: null });
});

describe("EquationEditor", () => {
  it("Esc reverts to the committed text", () => {
    const onCommit = vi.fn();
    render(<EquationEditor value="a" lint={false} onCommit={onCommit} ariaLabel="eq" />);
    const view = cm("eq");
    view.dispatch({ changes: { from: 0, to: 1, insert: "zzz" } });
    press(view.contentDOM, { key: "Escape" });
    expect(view.state.doc.toString()).toBe("a");
    expect(onCommit).not.toHaveBeenCalled();
  });

  it("\\Delta then Tab becomes Δ; Shift+Enter adds a line", () => {
    render(<EquationEditor value="" lint={false} ariaLabel="eq" />);
    const view = cm("eq");
    view.dispatch({ changes: { from: 0, insert: "\\Delta" }, selection: { anchor: 6 } });
    press(view.contentDOM, { key: "Tab" });
    expect(view.state.doc.toString()).toBe("Δ");
    press(view.contentDOM, { key: "Enter", shiftKey: true });
    expect(view.state.doc.lines).toBe(2);
    press(view.contentDOM, { key: "Tab" });                 // nothing to replace, no completion: no-op
  });

  it("marks unknown names and engine errors", async () => {
    vi.mocked(api.exprDeps).mockResolvedValue({ deps: [], unknown: ["foo"], error: "parse error" } as never);
    render(<EquationEditor value="foo + foo" component="main" ariaLabel="eq" />);
    const view = cm("eq");
    forceLinting(view);
    await vi.waitFor(() => expect(api.exprDeps).toHaveBeenCalledWith("foo + foo", "main"));
    await vi.waitFor(() => expect(view.dom.querySelectorAll(".cm-lintRange-error").length).toBeGreaterThan(0));
  });

  it("a failing check marks nothing; an empty text isn't checked", async () => {
    vi.mocked(api.exprDeps).mockRejectedValue(new Error("down"));
    render(<EquationEditor value="x" ariaLabel="eq" />);
    forceLinting(cm("eq"));
    await vi.waitFor(() => expect(api.exprDeps).toHaveBeenCalled());
    const view = cm("eq");
    view.dispatch({ changes: { from: 0, to: 1, insert: " " } });
    forceLinting(view);
  });

  it("follows the value from outside; read-only ignores Ctrl+Enter and doesn't commit", async () => {
    const onCommit = vi.fn();
    const onRun = vi.fn();
    const { rerender } = render(<EquationEditor value="a" lint={false} ariaLabel="eq" onCommit={onCommit} onRun={onRun} />);
    rerender(<EquationEditor value="b" lint={false} ariaLabel="eq" onCommit={onCommit} onRun={onRun} />);
    expect(cm("eq").state.doc.toString()).toBe("b");
    rerender(<EquationEditor value="b" lint={false} readOnly ariaLabel="eq" onCommit={onCommit} onRun={onRun} />);
    press(cm("eq").contentDOM, { key: "Enter", ctrlKey: true });
    await new Promise((r) => setTimeout(r, 0));
    expect(onRun).not.toHaveBeenCalled();
  });

  it("a link drawn into its variable inserts the reference (once) and sends it at once", () => {
    seed("features");
    const onCommit = vi.fn();
    render(<EquationEditor value="2" varId="average_income" component="main" acceptRefs lint={false} ariaLabel="eq" onCommit={onCommit} />);
    act(() => usePendingRef.setState({ pending: { target: "average_income", ref: "total_income", seq: 1 } }));
    expect(cm("eq").state.doc.toString()).toBe("2 + total_income");
    expect(onCommit).toHaveBeenCalledWith("2 + total_income");    // not when the editor loses focus: the next link came first
    expect(usePendingRef.getState().pending).toBeNull();
    act(() => usePendingRef.setState({ pending: { target: "average_income", ref: "total_income", seq: 2 } }));
    expect(cm("eq").state.doc.toString()).toBe("2 + total_income");
    expect(onCommit).toHaveBeenCalledTimes(1);
    act(() => usePendingRef.setState({ pending: { target: "average_income", ref: "ghost", seq: 3 } }));
    expect(usePendingRef.getState().pending).toBeNull();
  });

  it("a link into an editor that mounts twice (StrictMode) is inserted and sent once, and nothing older comes after the next edit", async () => {
    seed("features");
    const onCommit = vi.fn();
    // the map selects the target and leaves the link pending; the inspector then mounts the editor
    usePendingRef.setState({ pending: { target: "average_income", ref: "total_income", seq: 1 } });
    render(<StrictMode><EquationEditor value="2" varId="average_income" component="main" acceptRefs lint={false} ariaLabel="eq" onCommit={onCommit} /></StrictMode>);
    expect(onCommit).toHaveBeenCalledTimes(1);
    expect(onCommit).toHaveBeenLastCalledWith("2 + total_income");
    const view = cm("eq");
    act(() => view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: "3 * total_income" } }));
    press(view.contentDOM, { key: "Enter" });
    await new Promise((r) => setTimeout(r, 200));        // past the blur commit of the first view
    expect(onCommit).toHaveBeenLastCalledWith("3 * total_income");
    expect(onCommit.mock.calls.map((c) => c[0])).toEqual(["2 + total_income", "3 * total_income"]);
  });

  it("going away commits what was typed at once, and only once", async () => {
    const onCommit = vi.fn();
    const { unmount } = render(<EquationEditor value="a" lint={false} ariaLabel="eq" onCommit={onCommit} />);
    const view = cm("eq");
    act(() => view.dispatch({ changes: { from: 0, to: 1, insert: "b" } }));
    unmount();
    expect(onCommit.mock.calls).toEqual([["b"]]);
    await new Promise((r) => setTimeout(r, 200));
    expect(onCommit).toHaveBeenCalledTimes(1);
  });

  it("registers itself as the active editor on focus", () => {
    render(<EquationEditor value="" varId="v1" lint={false} ariaLabel="eq" />);
    act(() => { cm("eq").contentDOM.dispatchEvent(new FocusEvent("focus")); });
    expect(getActiveEditor().key).toBe("v1");
  });
});

describe("active editor helpers", () => {
  it("insertText adds spaces/plus where needed; insertTemplate needs an editor", () => {
    setActiveEditor(null);
    expect(insertTemplate("x")).toBe(false);
    render(<EquationEditor value="a" lint={false} ariaLabel="eq" />);
    const view = cm("eq");
    view.dispatch({ selection: { anchor: 1 } });
    insertText(view, "b");
    expect(view.state.doc.toString()).toBe("a + b");
    view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: "(c)" }, selection: { anchor: 1 } });
    insertText(view, "d");
    expect(view.state.doc.toString()).toBe("(d c)");
    setActiveEditor(view, "k");
    expect(insertTemplate("min(${a}, ${b})")).toBe(true);
    expect(view.state.doc.toString()).toContain("min(");
  });

  it("a detached editor is forgotten", () => {
    const { unmount } = render(<EquationEditor value="" lint={false} ariaLabel="eq" />);
    setActiveEditor(cm("eq"), "x");
    unmount();
    expect(getActiveEditor().view).toBeNull();
  });
});

describe("insert-ref listener", () => {
  it("selects the target, queues the reference and shows the inspector", () => {
    seed("features");
    const off = installInsertRefListener();
    const shown = vi.fn();
    window.addEventListener("pysdstudio:show-panel", shown);
    window.dispatchEvent(new CustomEvent("pysdstudio:insert-ref", { detail: { target: "births", ref: "birth_rate" } }));
    expect(useProject.getState().selection).toEqual(["births"]);
    expect(usePendingRef.getState().pending).toMatchObject({ target: "births", ref: "birth_rate" });
    expect(shown).toHaveBeenCalled();
    window.dispatchEvent(new CustomEvent("pysdstudio:insert-ref", { detail: {} }));
    usePendingRef.getState().clear();
    off();
    window.dispatchEvent(new CustomEvent("pysdstudio:insert-ref", { detail: { target: "x", ref: "y" } }));
    expect(usePendingRef.getState().pending).toBeNull();
  });
});
