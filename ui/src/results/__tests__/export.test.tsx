// The export menu: CSV long first, CSV wide, Excel only when it fits, a warning above ~1M cells.
import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
vi.mock("../../api/client", () => import("../../test/api"));
import type { RunRecord } from "../../doc/types";
import { ExportMenu } from "../ExportMenu";
import { exportChoices, XLSX_MAX_ROWS, XLSX_WARN_CELLS } from "../exportChoices";

const run = (extra: Partial<RunRecord> = {}): RunRecord =>
  ({ id: "r1", name: "Run 1", status: "done", createdAt: "", params: {}, ...extra });
const url = (id: string, f: string, l?: string) => `${id}.${f}${l ? "." + l : ""}`;

afterEach(() => vi.restoreAllMocks());

describe("exportChoices", () => {
  it("a run without its size: CSV long, CSV wide, Excel", () => {
    expect(exportChoices(run(), url).map((c) => [c.key, c.href, c.confirm])).toEqual([
      ["csv-long", "r1.csv.long", undefined], ["csv-wide", "r1.csv.wide", undefined], ["xlsx", "r1.xlsx", undefined]]);
  });
  it("a small run: Excel without a question; the sizes in the titles", () => {
    const cs = exportChoices(run({ times: 101, elements: 2000 }), url);
    expect(cs[1].title).toMatch(/2,000 columns/);
    expect(cs[2].title).toMatch(/202,101 cells/);
    expect(cs[2].confirm).toBeUndefined();
  });
  it("just under and over ~1M cells", () => {
    const at = run({ times: 1000, elements: XLSX_WARN_CELLS / 1000 - 1 });          // 1000 × 1000 = 1M: fine
    expect(exportChoices(at, url)[2].confirm).toBeUndefined();
    const over = run({ times: 1001, elements: 68_000 });
    expect(exportChoices(over, url)[2].confirm).toMatch(/68,069,001 cells/);
  });
  it("more saved times than a sheet has rows: no Excel", () => {
    expect(exportChoices(run({ times: XLSX_MAX_ROWS - 1, elements: 1 }), url).map((c) => c.key)).toContain("xlsx");
    expect(exportChoices(run({ times: XLSX_MAX_ROWS, elements: 1 }), url).map((c) => c.key)).toEqual(["csv-long", "csv-wide"]);
  });
});

describe("ExportMenu", () => {
  it("opens, closes on Escape and outside, asks before a huge workbook", () => {
    render(<ExportMenu run={run({ times: 2000, elements: 1000 })} />);
    expect(screen.getByText("CSV").getAttribute("href")).toContain("layout=long");
    const more = screen.getByLabelText("more export formats");
    fireEvent.click(more);
    expect(more.getAttribute("aria-expanded")).toBe("true");
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("menu")).toBeNull();
    fireEvent.click(more);
    fireEvent.pointerDown(screen.getByRole("menu"));                 // inside: stays open
    expect(screen.getByRole("menu")).toBeTruthy();
    fireEvent.pointerDown(document.body);
    expect(screen.queryByRole("menu")).toBeNull();
    // Excel above ~1M cells: a question; no = no download
    fireEvent.click(more);
    const ask = vi.spyOn(window, "confirm").mockReturnValue(false);
    const excel = screen.getByText("Excel");
    const ev = new MouseEvent("click", { bubbles: true, cancelable: true });
    excel.dispatchEvent(ev);
    expect(ask).toHaveBeenCalledOnce();
    expect(ev.defaultPrevented).toBe(true);
    fireEvent.click(more);
    ask.mockReturnValue(true);
    const ev2 = new MouseEvent("click", { bubbles: true, cancelable: true });
    screen.getByText("Excel").dispatchEvent(ev2);
    expect(ev2.defaultPrevented).toBe(false);
    // a CSV in the menu downloads without asking
    fireEvent.click(more);
    fireEvent.click(screen.getByText("CSV, wide"));
    expect(ask).toHaveBeenCalledTimes(2);
  });
});
