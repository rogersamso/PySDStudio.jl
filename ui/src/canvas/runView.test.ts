// The run view on the map: stock levels, ribbon widths, short labels, float noise shown as 0.
import { describe, expect, it, vi } from "vitest";
import { renderHook } from "@testing-library/react";
import type { Series, Variable } from "../doc/types";

const series: { data: Series | null } = { data: null };
vi.mock("../results/series", () => ({ useSeries: () => ({ data: series.data, error: null }) }));

import { fmt, ribbonWidth, RIBBON_MAX, RIBBON_MIN, stockLevel, useRunView, useRunViewSync } from "./runView";
import { useProject } from "../store/project";
import { useCanvas } from "./state";

const v = (id: string, kind: Variable["kind"], extra: Partial<Variable> = {}): Variable =>
  ({ id, name: id, component: "c", kind, dims: [], unit: "", ...extra });

describe("run view helpers", () => {
  it("fmt: 3 significant digits, k and M, exponent for tiny values", () => {
    expect([fmt(0), fmt(1234567), fmt(-12345), fmt(123.4), fmt(1.5), fmt(0.000123)])
      .toEqual(["0", "1.23M", "-12.3k", "123", "1.5", "1.2e-4"]);
  });
  it("stockLevel: share of the run's range, limits widen it, a flat run is full or empty", () => {
    expect(stockLevel(5, [0, 10], v("s", "stock"))).toBe(0.5);
    expect(stockLevel(5, [0, 10], v("s", "stock", { limits: [0, 20] }))).toBe(0.25);
    expect(stockLevel(0, [0, 0], v("s", "stock"))).toBe(0);
    expect(stockLevel(3, [3, 3], v("s", "stock"))).toBe(1);
  });
  it("ribbonWidth: proportional and clamped", () => {
    expect(ribbonWidth(1, 0)).toBe(RIBBON_MIN);
    expect(ribbonWidth(-10, 10)).toBe(RIBBON_MAX);
  });
});

describe("useRunViewSync", () => {
  it("shows a stock or flow at float noise as 0, keeps real small values", () => {
    const vars = [v("tank", "stock"), v("drain", "flow"), v("tiny", "stock")];
    useProject.setState({ activeRun: "r1", vars: new Map(vars.map((x) => [x.id, x])) });
    useCanvas.setState({ timeIndex: null });
    series.data = {
      time: [0, 1, 2],
      series: {
        tank: { "": [1, 0.5, 2.2e-16] },
        drain: { "": [-0.5, -0.5, 1e-17] },
        tiny: { "": [1e-9, 2e-9, 3e-9] },
      },
    };
    renderHook(() => useRunViewSync());
    const s = useRunView.getState();
    expect(s.active).toBe(true);
    expect(s.time).toBe(2);
    expect(s.stocks.get("tank")).toEqual({ value: 0, level: 0 });
    expect(s.flows.get("drain")!.value).toBe(0);
    expect(s.stocks.get("tiny")!.value).toBe(3e-9);
  });
  it("measures a flow's noise against its own run, not the largest flow's", () => {
    const vars = [v("big", "flow"), v("small", "flow"), v("settles", "flow")];
    useProject.setState({ activeRun: "r1", vars: new Map(vars.map((x) => [x.id, x])) });
    useCanvas.setState({ timeIndex: null });
    series.data = {
      time: [0, 1],
      series: {
        big: { "": [1e6, 2e6] },
        small: { "": [2e-7, 1e-7] },          // real, if small: shown
        settles: { "": [3, 4e-16] },          // noise next to its own scale: 0
      },
    };
    renderHook(() => useRunViewSync());
    const s = useRunView.getState();
    expect(s.flows.get("small")!.value).toBe(1e-7);
    expect(s.flows.get("settles")!.value).toBe(0);
    expect(s.flows.get("big")!.width).toBe(RIBBON_MAX);
    expect(s.flows.get("small")!.width).toBeCloseTo(RIBBON_MIN);
  });
  it("no data: inactive", () => {
    series.data = null;
    renderHook(() => useRunViewSync());
    expect(useRunView.getState().active).toBe(false);
  });
});
