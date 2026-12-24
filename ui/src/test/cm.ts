// Driving the CodeMirror equation editors from tests.
import { screen } from "@testing-library/react";
import { EditorView } from "@codemirror/view";

/** The editor whose content has this aria-label. */
export function cm(label: string): EditorView {
  const el = screen.getByLabelText(label);
  const v = EditorView.findFromDOM(el);
  if (!v) throw new Error(`no editor ${label}`);
  return v;
}

/** Replace the text and press Enter (commits a one-line editor). */
export function typeEquation(label: string, text: string) {
  const v = cm(label);
  v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: text } });
  v.contentDOM.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
}

/** Replace the text and leave the editor (commits any editor, after its 120 ms grace). */
export async function blurEquation(label: string, text: string) {
  const v = cm(label);
  v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: text } });
  v.contentDOM.dispatchEvent(new FocusEvent("blur"));
  await new Promise((r) => setTimeout(r, 150));
}

export const press = (el: Element, init: KeyboardEventInit) =>
  el.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init }));
