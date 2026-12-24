// The graphical lookup editor: add (double-click), drag, keys, remove, and the table view.
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { LookupEditor } from "./LookupEditor";
import type { LookupPoint } from "./lib/lookup";

// the svg is 320×190 user units; give it the same size on screen so client = user coordinates
function setup(points: LookupPoint[]) {
  const onCommit = vi.fn();
  const r = render(<LookupEditor points={points} onCommit={onCommit} xLabel="time" yLabel="price" />);
  const svg = screen.getByRole("img") as unknown as SVGSVGElement;
  svg.getBoundingClientRect = () => ({ left: 0, top: 0, width: 320, height: 190, right: 320, bottom: 190, x: 0, y: 0, toJSON() {} });
  return { onCommit, svg, ...r };
}
const pts: LookupPoint[] = [[0, 0], [5, 10], [10, 5]];
// plot area: x 40..310 for 0..10; y 166..10 for y0..y1
const X = (x: number) => 40 + (x / 10) * 270;

describe("LookupEditor graph", () => {
  it("draws the points with axes labels", () => {
    const { container } = setup(pts);
    expect(container.querySelectorAll("circle").length).toBe(3);
    expect(screen.getByText("time")).toBeTruthy();
    expect(screen.getByText("price")).toBeTruthy();
    expect(screen.getByText(/3 points/)).toBeTruthy();
  });

  it("double-click adds a point (snapped), sorted by x", () => {
    const { onCommit, svg } = setup(pts);
    fireEvent.doubleClick(svg, { clientX: X(7), clientY: 100 });
    const out = onCommit.mock.calls[0][0] as LookupPoint[];
    expect(out.length).toBe(4);
    expect(out.map((p) => p[0])).toEqual([0, 5, 7, 10]);
  });

  it("double-click on a point does not add one", () => {
    const { onCommit, container } = setup(pts);
    fireEvent.doubleClick(container.querySelector("circle")!);
    expect(onCommit).not.toHaveBeenCalled();
  });

  it("drag moves a point between its neighbours and commits on release", () => {
    const { onCommit, svg, container } = setup(pts);
    const c = container.querySelectorAll("circle")[1];
    fireEvent.pointerDown(c, { pointerId: 1 });
    fireEvent.pointerMove(svg, { clientX: X(20), clientY: 60 });     // beyond x = 10: kept at 10
    expect(container.querySelector(".lk-readout")).toBeTruthy();
    fireEvent.pointerUp(svg);
    const out = onCommit.mock.calls[0][0] as LookupPoint[];
    expect(out[1][0]).toBe(10);
    fireEvent.pointerMove(svg, { clientX: 0, clientY: 0 });          // not dragging: nothing
    fireEvent.pointerUp(svg);
    expect(onCommit).toHaveBeenCalledTimes(1);
  });

  it("arrow keys nudge the selected point (Shift: ten steps); Delete and right-click remove", () => {
    const { onCommit, svg, container } = setup(pts);
    fireEvent.pointerDown(container.querySelectorAll("circle")[1], { pointerId: 1 });
    fireEvent.pointerUp(svg);
    onCommit.mockClear();
    fireEvent.keyDown(svg, { key: "ArrowUp" });
    expect(onCommit.mock.calls[0][0][1][1]).toBeGreaterThan(10);
    fireEvent.keyDown(svg, { key: "ArrowDown" });
    fireEvent.keyDown(svg, { key: "ArrowLeft", shiftKey: true });
    fireEvent.keyDown(svg, { key: "ArrowRight" });
    expect(onCommit).toHaveBeenCalledTimes(4);
    fireEvent.keyDown(svg, { key: "Delete" });
    expect((onCommit.mock.calls.at(-1)![0] as LookupPoint[]).length).toBe(2);
    fireEvent.contextMenu(container.querySelectorAll("circle")[0]);
    expect((onCommit.mock.calls.at(-1)![0] as LookupPoint[]).length).toBe(1);
  });

  it("the last point can't be removed; flat or single points still get a range", () => {
    const { onCommit, container } = setup([[3, 3]]);
    fireEvent.contextMenu(container.querySelector("circle")!);
    expect(onCommit).not.toHaveBeenCalled();
  });

  it("follows new points from outside", () => {
    const { rerender, container } = setup(pts);
    rerender(<LookupEditor points={[[0, 1], [1, 1]]} onCommit={() => {}} />);
    expect(container.querySelectorAll("circle").length).toBe(2);
  });
});

describe("LookupEditor table", () => {
  it("edits x and y, removes and adds points", () => {
    const { onCommit } = setup(pts);
    fireEvent.click(screen.getByText("Table"));
    const ys = screen.getAllByLabelText("y") as HTMLInputElement[];
    ys[1].value = "12";
    fireEvent.keyDown(ys[1], { key: "Enter" });
    fireEvent.blur(ys[1]);
    expect(onCommit.mock.calls.at(-1)![0]).toEqual([[0, 0], [5, 12], [10, 5]]);
    const xs = screen.getAllByLabelText("x") as HTMLInputElement[];
    xs[0].value = "oops";
    fireEvent.blur(xs[0]);
    expect(xs[0].value).toBe("0");
    xs[0].value = "1";
    fireEvent.blur(xs[0]);
    expect(onCommit.mock.calls.at(-1)![0][0]).toEqual([1, 0]);
    fireEvent.click(screen.getAllByTitle("Remove point")[2]);
    expect((onCommit.mock.calls.at(-1)![0] as LookupPoint[]).length).toBe(2);
    fireEvent.click(screen.getByText("+ point"));
    expect((onCommit.mock.calls.at(-1)![0] as LookupPoint[]).length).toBe(3);
    fireEvent.click(screen.getByText("Graph"));
    expect(screen.getByRole("img")).toBeTruthy();
  });
});
