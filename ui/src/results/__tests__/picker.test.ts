import { describe, expect, it } from "vitest";
import { pickerRows } from "../picker";
import type { Variable, VarKind } from "../../doc/types";

const v = (id: string, kind: VarKind = "auxiliary", title?: string): Variable =>
  ({ id, name: id, component: "c", kind, dims: [], unit: "", ...(title ? { title } : {}) });

describe("variables list rows", () => {
  const vars = [v("b"), v("a"), v("tbl", "lookup"), v("c", "stock", "Carbon stock"), v("d")];
  it("lists the shown variables first, then by id, without lookups", () => {
    expect(pickerRows(vars, "", ["d"]).rows.map((x) => x.id)).toEqual(["d", "a", "b", "c"]);
  });
  it("searches ids and titles", () => {
    expect(pickerRows(vars, " CARBON ", []).rows.map((x) => x.id)).toEqual(["c"]);
    expect(pickerRows(vars, "tbl", []).rows).toEqual([]);
  });
  it("caps the rows of a large model, keeping the shown ones", () => {
    const many = Array.from({ length: 1867 }, (_, i) => v(`x${String(i).padStart(4, "0")}`));
    const r = pickerRows(many, "", ["x1866"], 200);
    expect(r.rows.length).toBe(200);
    expect(r.rows[0].id).toBe("x1866");
    expect(r.more).toBe(1667);
  });
});
