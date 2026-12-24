// Ctrl/Cmd+Enter in the equation editor commits the edit and then runs the model
// (CodeMirror's default Mod-Enter would insert a blank line and swallow the key).
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { EditorView } from "@codemirror/view";

const h = vi.hoisted(() => ({ order: [] as string[], answer: null as null | (() => void) }));

vi.mock("../api/client", () => ({
  clientId: "ui-test",
  api: {
    functions: async () => [],
    exprDeps: async () => ({ deps: [], unknown: [] }),
    // an operation stays in flight until the test answers it
    ops: () => new Promise((r) => { h.answer = () => { h.order.push("sent"); r({ version: 1, applied: [], patch: {} }); }; }),
  },
  subscribe: () => ({ close: () => {} }),
}));
vi.mock("../results/actions", () => ({
  startRun: vi.fn(async () => { h.order.push("run"); return "r1"; }),
}));

import { EquationEditor } from "./EquationEditor";
import { useProject } from "../store/project";
import { startRun } from "../results/actions";

afterEach(() => { cleanup(); h.order.length = 0; vi.mocked(startRun).mockClear(); });

function setup(props: Partial<Parameters<typeof EquationEditor>[0]> = {}) {
  const onCommit = vi.fn((text: string) => {
    h.order.push("commit:" + text);
    // like the inspector: the commit sends an operation; the run must wait for its answer
    void useProject.getState().send([{ op: "updateVariable", id: "x", set: { equation: text } }]);
  });
  const { container } = render(<EquationEditor value="a + b" lint={false} onCommit={onCommit} {...props} />);
  const content = container.querySelector(".cm-content") as HTMLElement;
  const view = EditorView.findFromDOM(content)!;
  return { onCommit, content, view };
}

function press(el: HTMLElement, init: KeyboardEventInit) {
  el.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init }));
}

describe("EquationEditor Ctrl+Enter", () => {
  it("commits, waits for the edit to reach the engine, then runs", async () => {
    useProject.setState({ project: null });
    const { onCommit, content, view } = setup();
    view.dispatch({ changes: { from: view.state.doc.length, insert: " * 2" } });
    press(content, { key: "Enter", ctrlKey: true });
    expect(onCommit).toHaveBeenCalledWith("a + b * 2");
    expect(view.state.doc.toString()).toBe("a + b * 2");      // no blank line inserted
    await new Promise((r) => setTimeout(r, 0));
    expect(startRun).not.toHaveBeenCalled();
    h.answer!();
    await new Promise((r) => setTimeout(r, 0));
    expect(h.order).toEqual(["commit:a + b * 2", "sent", "run"]);
  });

  it("works in code mode (Mod = Ctrl here, Cmd on a Mac) and calls onRun when given", async () => {
    const onRun = vi.fn();
    const { content, view } = setup({ code: true, onRun });
    view.dispatch({ changes: { from: 0, insert: "f(x) = x\n" } });
    press(content, { key: "Enter", ctrlKey: true });
    await new Promise((r) => setTimeout(r, 0));
    (h.answer as null | (() => void))?.();
    await new Promise((r) => setTimeout(r, 0));
    expect(onRun).toHaveBeenCalledTimes(1);
    expect(startRun).not.toHaveBeenCalled();
  });

  it("plain Enter commits without running", async () => {
    const { onCommit, content, view } = setup();
    view.dispatch({ changes: { from: 0, insert: "2" } });
    press(content, { key: "Enter" });
    await new Promise((r) => setTimeout(r, 0));
    expect(onCommit).toHaveBeenCalledWith("2a + b");
    expect(startRun).not.toHaveBeenCalled();
  });
});
