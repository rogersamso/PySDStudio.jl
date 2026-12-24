import { describe, expect, it } from "vitest";
import { tankValuePlace, VALUE_H } from "./tank";

describe("tank value placement", () => {
  it("never lets the fill line cross plain text", () => {
    for (const h of [84, 96, 120, 200]) {
      for (let l = 0; l <= 1.0001; l += 0.01) {
        const p = tankValuePlace(h, l);
        if (p.mode === "in") expect(p.bottom + VALUE_H).toBeLessThanOrEqual(p.fill);       // wholly on the fill
        if (p.mode === "above") expect(p.bottom).toBeGreaterThanOrEqual(p.fill);          // wholly over it
        if (p.mode === "above") expect(p.bottom + VALUE_H).toBeLessThanOrEqual(h - 4 - 30); // under the name
      }
    }
  });
  it("small tank: above when low, pill in between, inside when full", () => {
    expect(tankValuePlace(84, 0).mode).toBe("above");
    expect(tankValuePlace(84, 0.42).mode).toBe("above");
    expect(tankValuePlace(84, 0.7).mode).toBe("pill");
    expect(tankValuePlace(84, 1).mode).toBe("in");
  });
  it("tall tank: no pill needed", () => {
    for (let l = 0; l <= 1; l += 0.05) expect(tankValuePlace(200, l).mode).not.toBe("pill");
  });
});
