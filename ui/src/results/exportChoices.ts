// What a finished run can be exported as (results/ExportMenu.tsx shows them).
import { api } from "../api/client";
import type { RunRecord } from "../doc/types";

/** Excel's rows a sheet (one is the header). */
export const XLSX_MAX_ROWS = 1_048_576;
/** Above this many cells an Excel file gets slow to write and to open: ask first. */
export const XLSX_WARN_CELLS = 1_000_000;

export interface ExportChoice {
  key: "csv-long" | "csv-wide" | "xlsx";
  label: string;
  title: string;
  href: string;
  /** asked before downloading (a very large workbook) */
  confirm?: string;
}

const count = (n: number) => n.toLocaleString("en-US");

/** What a finished run can be exported as. Excel only when its rows fit a sheet; a warning above
 *  ~1M cells. A run without its size (an older engine) offers every format. */
export function exportChoices(run: RunRecord, url = api.exportUrl): ExportChoice[] {
  const out: ExportChoice[] = [
    { key: "csv-long", label: "CSV", href: url(run.id, "csv", "long"),
      title: "One row per variable, element and time: variable, element, a column per dimension, time, value" },
    { key: "csv-wide", label: "CSV, wide", href: url(run.id, "csv", "wide"),
      title: "One row per time and one column per variable and element" + (run.elements ? ` (${count(run.elements)} columns)` : "") },
  ];
  const cells = run.times != null && run.elements != null ? run.times * (run.elements + 1) : null;
  if (run.times != null && run.times + 1 > XLSX_MAX_ROWS) return out;       // no sheet holds it
  out.push({
    key: "xlsx", label: "Excel", href: url(run.id, "xlsx"),
    title: "An Excel workbook: one row per time, one column per variable and element" + (cells ? ` (${count(cells)} cells)` : ""),
    ...(cells != null && cells > XLSX_WARN_CELLS
      ? { confirm: `This workbook has ${count(cells)} cells: Excel will be slow to open it, and writing it takes a while. The CSV export is lighter. Export to Excel anyway?` }
      : {}),
  });
  return out;
}
