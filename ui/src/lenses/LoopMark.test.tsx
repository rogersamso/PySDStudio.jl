// The polarity mark of a loop lens.
import { describe, expect, it } from "vitest";
import { render } from "@testing-library/react";
import { LoopMarkSvg } from "./LoopMark";
import { polarityLabel } from "./graph";

describe("LoopMark", () => {
  it("R, B or ? with its name", () => {
    expect(polarityLabel("+")).toEqual({ letter: "R", name: "reinforcing" });
    expect(polarityLabel("-")).toEqual({ letter: "B", name: "balancing" });
    expect(polarityLabel("?").letter).toBe("?");
  });
  it("draws the letter in a turning arrow", () => {
    for (const [pol, cls, letter] of [["+", "pos", "R"], ["-", "neg", "B"], ["?", "unk", "?"]] as const) {
      const { container, unmount } = render(<LoopMarkSvg pol={pol} />);
      const svg = container.querySelector("svg")!;
      expect(svg.getAttribute("class")).toContain(`sf-loop-mark-${cls}`);
      expect(svg.querySelector("text")!.textContent).toBe(letter);
      expect(svg.querySelector(".sf-loop-mark-arc")!.getAttribute("d")).toMatch(/^M[\d.]+,[\d.]+ A/);
      expect(svg.querySelector(".sf-loop-mark-head")!.getAttribute("d")).toMatch(/Z$/);
      unmount();
    }
  });
});
