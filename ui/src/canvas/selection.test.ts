import { describe, expect, it } from "vitest";
import { selectionFromFlow } from "./selection";

describe("selection from React Flow events", () => {
  it("an empty event does not clear a lens's selection (opening a lens)", () => {
    expect(selectionFromFlow([], [], ["teacup_temperature"], false)).toBeNull();
  });
  it("an empty event clears the map's selection (pane click)", () => {
    expect(selectionFromFlow([], [], ["teacup_temperature"], true)).toEqual([]);
    expect(selectionFromFlow([], [], [], true)).toBeNull();
  });
  it("clouds are skipped, a pipe selects its flow, links keep the selection", () => {
    expect(selectionFromFlow([{ id: "cloud:f:sink", type: "cloud" }, { id: "s", type: "stock" }], [{ type: "pipe", data: { flow: "f" } }], [], false))
      .toEqual(["s", "f"]);
    expect(selectionFromFlow([], [{ type: "link", data: {} }], ["a"], true)).toBeNull();
  });
  it("no change → null", () => {
    expect(selectionFromFlow([{ id: "a" }, { id: "b" }], [], ["a", "b"], true)).toBeNull();
  });
});
