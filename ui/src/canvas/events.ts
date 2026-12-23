// Window events the canvas sends to other parts of the UI.

/** Fired by the link tool (drag from A to B): the equation editor opens B's equation and inserts a
 *  reference to A at the cursor. detail = { target: B's id, ref: A's id }. */
export const INSERT_REF_EVENT = "pysdstudio:insert-ref";

export interface InsertRefDetail { target: string; ref: string }

export function requestInsertRef(target: string, ref: string) {
  window.dispatchEvent(new CustomEvent<InsertRefDetail>(INSERT_REF_EVENT, { detail: { target, ref } }));
}
