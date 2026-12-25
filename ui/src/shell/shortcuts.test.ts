import { describe, expect, it } from "vitest";
import { actionFor, inModal, isTypingTarget, TOOL_KEYS } from "./shortcuts";

function el(html: string, sel?: string): HTMLElement {
  const d = document.createElement("div");
  d.innerHTML = html;
  document.body.appendChild(d);
  return (sel ? d.querySelector(sel) : d.firstElementChild) as HTMLElement;
}

describe("shortcuts guard", () => {
  it("knows where the user types", () => {
    expect(isTypingTarget(el("<input>"))).toBe(true);
    expect(isTypingTarget(el('<input type="checkbox">'))).toBe(false);
    expect(isTypingTarget(el("<textarea></textarea>"))).toBe(true);
    expect(isTypingTarget(el("<select></select>"))).toBe(true);
    expect(isTypingTarget(el('<div contenteditable="true"></div>'))).toBe(true);
    expect(isTypingTarget(el('<div class="cm-editor"><div class="cm-content" contenteditable="true"><span>x</span></div></div>', "span"))).toBe(true);
    // a read-only CodeMirror (the code view) is not a text field
    expect(isTypingTarget(el('<div class="cm-editor" tabindex="0"><div class="cm-content" contenteditable="false"><span>x</span></div></div>', "span"))).toBe(false);
    expect(isTypingTarget(el("<button>b</button>"))).toBe(false);
    expect(isTypingTarget(null)).toBe(false);
  });
  it("maps keys to actions outside text fields", () => {
    const body = document.body;
    expect(actionFor({ key: "s", ctrlKey: true, target: body })).toBe("save");
    expect(actionFor({ key: "z", ctrlKey: true, target: body })).toBe("undo");
    expect(actionFor({ key: "Z", ctrlKey: true, shiftKey: true, target: body })).toBe("redo");
    expect(actionFor({ key: "y", metaKey: true, target: body })).toBe("redo");
    expect(actionFor({ key: "Delete", target: body })).toBe("delete");
    expect(actionFor({ key: "Backspace", target: body })).toBe("delete");
    expect(actionFor({ key: "s", target: body })).toEqual({ tool: "stock" });
    expect(actionFor({ key: "i", target: body })).toEqual({ tool: "initial" });
    expect(actionFor({ key: "D", target: body })).toEqual({ tool: "data" });
    // every tool has its own key
    expect(new Set(Object.values(TOOL_KEYS)).size).toBe(Object.keys(TOOL_KEYS).length);
    expect(actionFor({ key: "Escape", target: body })).toEqual({ tool: "select" });
    expect(actionFor({ key: "x", target: body })).toBeNull();
    // Ctrl/Cmd+D duplicates (not in the side and results panels); C, X, V are the browser's clipboard events
    expect(actionFor({ key: "d", ctrlKey: true, target: body })).toBe("duplicate");
    expect(actionFor({ key: "d", metaKey: true, target: el('<div class="app-toolbar"><button>b</button></div>', "button") })).toBe("duplicate");
    expect(actionFor({ key: "d", ctrlKey: true, target: el('<div class="app-side"><button>b</button></div>', "button") })).toBeNull();
    expect(actionFor({ key: "D", ctrlKey: true, shiftKey: true, target: body })).toBeNull();
    for (const key of ["c", "x", "v"]) expect(actionFor({ key, ctrlKey: true, target: body })).toBeNull();
  });
  it("ignores everything but Ctrl+S while typing", () => {
    const input = el("<input>");
    expect(actionFor({ key: "s", ctrlKey: true, target: input })).toBe("save");
    expect(actionFor({ key: "z", ctrlKey: true, target: input })).toBeNull();
    expect(actionFor({ key: "Backspace", target: input })).toBeNull();
    expect(actionFor({ key: "s", target: input })).toBeNull();
  });
  it("Delete does nothing in the panels", () => {
    const btn = el('<aside class="app-side"><button>x</button></aside>', "button");
    expect(actionFor({ key: "Delete", target: btn })).toBeNull();
  });
  it("a modal dialog blocks all but Ctrl+S; a non-modal window gets everything", () => {
    const modalBtn = el('<div role="dialog" aria-modal="true"><button>x</button></div>', "button");
    expect(inModal(modalBtn)).toBe(true);
    expect(actionFor({ key: "s", ctrlKey: true, target: modalBtn })).toBe("save");
    expect(actionFor({ key: "z", ctrlKey: true, target: modalBtn })).toBeNull();
    expect(actionFor({ key: "Delete", target: modalBtn })).toBeNull();
    expect(actionFor({ key: "s", target: modalBtn })).toBeNull();
    const modalInput = el('<div role="dialog" aria-modal="true"><input></div>', "input");
    expect(actionFor({ key: "s", ctrlKey: true, target: modalInput })).toBe("save");

    const lens = el('<section class="app-canvas"><div class="sf-lens-window" role="dialog" aria-label="Lens"><div class="node" tabindex="0">n</div></div></section>', ".node");
    expect(inModal(lens)).toBe(false);
    expect(actionFor({ key: "s", target: lens })).toEqual({ tool: "stock" });
    expect(actionFor({ key: "Delete", target: lens })).toBe("delete");
    expect(actionFor({ key: "z", ctrlKey: true, target: lens })).toBe("undo");
    expect(actionFor({ key: "y", ctrlKey: true, target: lens })).toBe("redo");
    expect(actionFor({ key: "s", metaKey: true, target: lens })).toBe("save");
    expect(actionFor({ key: "/", target: lens })).toBe("search");
    expect(actionFor({ key: "d", ctrlKey: true, target: lens })).toBe("duplicate");
  });
  it("in the lens window, Delete and Ctrl+D act from its diagram, not from its buttons and lists", () => {
    for (const part of ["sf-lens-head", "sf-lens-side", "sf-lens-foot"]) {
      const btn = el(`<div class="sf-lens-window" role="dialog"><div class="${part}"><button>b</button></div></div>`, "button");
      expect(actionFor({ key: "Delete", target: btn })).toBeNull();
      expect(actionFor({ key: "Backspace", target: btn })).toBeNull();
      expect(actionFor({ key: "d", ctrlKey: true, target: btn })).toBeNull();
      // the other keys mean the same there as on the map
      expect(actionFor({ key: "s", target: btn })).toEqual({ tool: "stock" });
      expect(actionFor({ key: "z", ctrlKey: true, target: btn })).toBe("undo");
    }
  });
});
