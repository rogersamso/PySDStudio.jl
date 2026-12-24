import { describe, expect, it } from "vitest";
import { clickAction } from "./fileClicks";

describe("file dialog clicks", () => {
  const dir = { dir: true }, file = { dir: false };
  it("a folder opens on one click or tap", () => {
    expect(clickAction(dir, 1, false)).toBe("open");
    expect(clickAction(dir, 1, true)).toBe("open");
  });
  it("a file is selected with a mouse, opened with a tap", () => {
    expect(clickAction(file, 1, false)).toBe("select");
    expect(clickAction(file, 1, true)).toBe("open");
  });
  it("the second click of a double-click does nothing (the double-click handler opens files)", () => {
    expect(clickAction(dir, 2, false)).toBeNull();
    expect(clickAction(file, 2, false)).toBeNull();
  });
});
