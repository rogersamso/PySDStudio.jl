// Forms for values read from Excel sheets (constant, lookup, data) and for data from parent runs.
import type { Input } from "../doc/types";
import { DATA_METHODS, printExcel, type ExcelExpr } from "./lib/excel";
import { Field, TextInput } from "./fields";

function SheetSelect({ value, inputs, onChange }: { value: string; inputs: Input[]; onChange: (s: string) => void }) {
  const known = inputs.some((i) => i.name === value);
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)} aria-label="sheet">
      {!known && <option value={value}>{value || "— pick a sheet —"}</option>}
      {inputs.map((i) => <option key={i.name} value={i.name}>{i.name} ({i.file}, {i.sheet})</option>)}
    </select>
  );
}

/** Shows the Inputs tab of the side panel (where sheets get their file and sheet name). */
export function showInputs() {
  window.dispatchEvent(new CustomEvent("pysdstudio:show-panel", { detail: { tab: "inputs" } }));
}

export function ExcelForm({ e, inputs, onCommit }: { e: ExcelExpr; inputs: Input[]; onCommit: (expr: string) => void }) {
  const set = (patch: Partial<ExcelExpr>) => onCommit(printExcel({ ...e, ...patch } as ExcelExpr));
  return (
    <div className="excel-form">
      {e.fn !== "parents" && (
        <Field label="Sheet" hint={inputs.length ? undefined : "No input sheets yet: add one in the Inputs tab."}>
          <SheetSelect value={e.sheet} inputs={inputs} onChange={(sheet) => set({ sheet })} />
          <button type="button" className="link-btn excel-inputs-link" onClick={showInputs}
            title="Add an Excel file and sheet, or change one, in the Inputs tab">
            {inputs.length ? "Edit input sheets…" : "Add an input sheet…"}
          </button>
        </Field>
      )}
      {e.fn === "constant" && (
        <>
          <Field label="Cells" hint="a cell, a range (B2:B5) or a named range">
            <TextInput value={e.cells} mono ariaLabel="cells" onCommit={(cells) => set({ cells })} />
          </Field>
          <Field label="Transpose"><input type="checkbox" checked={e.transpose} onChange={(x) => set({ transpose: x.target.checked })} /></Field>
        </>
      )}
      {e.fn === "lookup" && (
        <>
          <Field label="x cells" hint="row or column of x values"><TextInput value={e.x} mono ariaLabel="x cells" onCommit={(x) => set({ x })} /></Field>
          <Field label="y cells"><TextInput value={e.cells} mono ariaLabel="y cells" onCommit={(cells) => set({ cells })} /></Field>
        </>
      )}
      {e.fn === "data" && (
        <>
          <Field label="Time" hint="row or column of times"><TextInput value={e.time} mono ariaLabel="time cells" onCommit={(time) => set({ time })} /></Field>
          <Field label="Values"><TextInput value={e.cells} mono ariaLabel="value cells" onCommit={(cells) => set({ cells })} /></Field>
        </>
      )}
      {e.fn === "parents" && (
        <Field label="Name" hint="the variable's name in the parent model's results (run_model(m; inputs = (; parents = …)))">
          <TextInput value={e.name} mono ariaLabel="parent name" onCommit={(name) => set({ name })} />
        </Field>
      )}
      {(e.fn === "data" || e.fn === "parents") && (
        <Field label="Method">
          <select value={e.method} onChange={(x) => set({ method: x.target.value as never })} aria-label="method">
            {DATA_METHODS.map((m) => <option key={m} value={m}>{m}</option>)}
          </select>
        </Field>
      )}
      <code className="excel-preview small">{printExcel(e)}</code>
    </div>
  );
}
