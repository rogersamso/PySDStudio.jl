import { describe, expect, it } from "vitest";
import { actionFor, isTypingTarget } from "./shortcuts";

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
    expect(isTypingTarget(el('<div class="cm-editor"><div class="cm-content"><span>x</span></div></div>', "span"))).toBe(true);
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
    expect(actionFor({ key: "Escape", target: body })).toEqual({ tool: "select" });
    expect(actionFor({ key: "x", target: body })).toBeNull();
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
});
