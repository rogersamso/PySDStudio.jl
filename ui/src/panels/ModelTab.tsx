// Model-level settings: time (each a number or a variable, for settings that change during the run)
// and numerics.
import { useState } from "react";
import { useProject } from "../store/project";
import type { TimeSettings } from "../doc/types";
import { Field, Section, NumberInput, UnitInput, Seg } from "./fields";

const LABELS: Record<Exclude<keyof TimeSettings, "unit">, [string, string]> = {
  start: ["Start (t₀)", "INITIAL TIME"], stop: ["Stop", "FINAL TIME"], dt: ["Time step (Δt)", "TIME STEP"], saveat: ["Save every", "SAVEPER"],
};

function TimeField({ k }: { k: Exclude<keyof TimeSettings, "unit"> }) {
  const time = useProject((s) => s.project!.doc.time);
  const vars = useProject((s) => s.vars);
  const send = useProject((s) => s.send);
  const value = time[k];
  const [mode, setMode] = useState<"number" | "variable">(typeof value === "string" ? "variable" : "number");
  const candidates = [...vars.values()].filter((v) => v.dims.length === 0);
  const set = (x: number | string) => send([{ op: "setTime", time: { [k]: x } }]);
  return (
    <Field label={LABELS[k][0]} hint={mode === "variable" ? "changes during the run: read from this variable at every step" : undefined}>
      <div className="row">
        <Seg value={mode} ariaLabel={`${k} kind`} onChange={(m) => {
          setMode(m);
          if (m === "number" && typeof value === "string") set(k === "start" ? 0 : k === "stop" ? 100 : 1);
        }} options={[{ value: "number", label: "number" }, { value: "variable", label: "variable", title: "a setting that changes during the run" }]} />
        {mode === "number"
          ? <NumberInput value={typeof value === "number" ? value : null} allowEmpty={false} ariaLabel={k} onCommit={(n) => n != null && set(n)} />
          : (
            <select value={typeof value === "string" ? value : ""} aria-label={`${k} variable`} onChange={(e) => e.target.value && set(e.target.value)}>
              {typeof value !== "string" && <option value="">— pick a variable —</option>}
              {candidates.map((v) => <option key={v.id} value={v.id}>{v.id}</option>)}
            </select>
          )}
      </div>
    </Field>
  );
}

export function ModelTab() {
  const project = useProject((s) => s.project);
  const send = useProject((s) => s.send);
  if (!project) return null;
  const { time, numerics } = project.doc;
  const steps = [time.start, time.stop, time.dt].every((x) => typeof x === "number")
    ? Math.round(((time.stop as number) - (time.start as number)) / (time.dt as number)) : null;
  return (
    <div className="tab-body">
      <Section title="Time">
        {(["start", "stop", "dt", "saveat"] as const).map((k) => <TimeField key={k} k={k} />)}
        <Field label="Time unit"><UnitInput value={time.unit} placeholder="yr" ariaLabel="time unit" onCommit={(unit) => send([{ op: "setTime", time: { unit } }])} /></Field>
        {steps != null && <small className="muted">{steps.toLocaleString()} steps of Δt.</small>}
      </Section>
      <Section title="Numerics">
        <Field label="Maths" hint="julia: Julia's functions · python: Python PySD's results, digit for digit">
          <Seg value={numerics} ariaLabel="numerics" onChange={(n) => send([{ op: "setNumerics", numerics: n }])}
            options={[{ value: "julia", label: "julia" }, { value: "python", label: "python" }]} />
        </Field>
      </Section>
      <Section title="Project">
        <Field label="Name"><span className="mono">{project.name}</span></Field>
        <Field label="Folder"><span className="mono small break">{project.path ?? "not saved yet"}</span></Field>
        <Field label="Contents"><span className="small">{project.doc.variables.length} variables · {project.doc.components.length} components · {project.doc.dimensions.length} dimensions</span></Field>
      </Section>
    </div>
  );
}
