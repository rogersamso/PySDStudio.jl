// Another model loaded: what belonged to the previous one goes (check result, compared runs,
// slider settings, time cursor); edits and saves of the same model keep them.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { useCanvas } from "../canvas/state";
import { initialResults, useResults } from "../results/state";
import { useProject } from "../store/project";
import { seed, fixture } from "../test/fixtures";
import { installModelSwitch } from "./modelSwitch";
import { useUi } from "./ui";

let off: () => void;
beforeEach(() => { seed("teacup"); useResults.setState({ ...initialResults }); off = installModelSwitch(); });
afterEach(() => off());

function leftovers() {
  useUi.setState({ check: { at: 1, ok: true, global: [], byVar: {} } });
  useCanvas.getState().setTimeIndex(7);
  const d = useResults.getState().dispatch;
  d({ type: "toggleCompare", id: "r1" });
  d({ type: "slider", id: "characteristic_time", value: 12 });
  d({ type: "rename", id: "r1", name: "base" });
}

describe("model switch", () => {
  it("a load drops the previous model's check, compared runs, sliders and time cursor", () => {
    leftovers();
    const { open, height } = useResults.getState();
    useProject.getState().load(fixture("teacup"));
    expect(useUi.getState().check).toBeNull();
    expect(useCanvas.getState().timeIndex).toBeNull();
    const r = useResults.getState();
    expect([r.compare, r.sliderValues, r.localNames]).toEqual([[], {}, {}]);
    expect([r.open, r.height]).toEqual([open, height]);           // the panel itself stays as it was
  });

  it("edits, selections and saves of the same model keep them", () => {
    leftovers();
    useProject.setState((s) => ({ project: { ...s.project!, dirty: true, version: s.project!.version + 1 }, selection: ["room_temperature"] }));
    expect(useUi.getState().check).not.toBeNull();
    expect(useCanvas.getState().timeIndex).toBe(7);
    expect(useResults.getState().compare).toEqual(["r1"]);
  });

  it("stops when asked", () => {
    off();
    leftovers();
    useProject.getState().load(fixture("teacup"));
    expect(useCanvas.getState().timeIndex).toBe(7);
    off = () => {};
  });
});
