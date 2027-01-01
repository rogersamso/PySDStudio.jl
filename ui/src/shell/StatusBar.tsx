// Status bar: engine connection, document version, unsaved state, diagnostics count.
import { useEffect, useState } from "react";
import { api } from "../api/client";
import { useProject } from "../store/project";
import { useUi } from "./ui";
import { Icon } from "./icons";
import { useTool } from "../canvas/tools";
import { countDiagnostics } from "../panels/lib/util";
import { AUTOSAVE_SECONDS, formatAgo, setAutosave } from "./autosave";
import { followSystemTheme, nextChoice, PALETTES, useTheme, type Palette } from "./theme";


export function StatusBar() {
  const project = useProject((s) => s.project);
  const vars = useProject((s) => s.vars);
  const selection = useProject((s) => s.selection);
  const connected = useUi((s) => s.connected);
  const check = useUi((s) => s.check);
  const setSideTab = useUi((s) => s.setSideTab);
  const tool = useTool((s) => s.tool);
  const savedAt = useProject((s) => s.savedAt);
  const autosave = useUi((s) => s.autosave);
  const theme = useTheme((s) => s.choice);
  const palette = useTheme((s) => s.palette);
  const custom = useTheme((s) => s.custom);
  useEffect(() => followSystemTheme(), []);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {                    // keep "saved 10 s ago" current
    if (savedAt == null) return;
    const h = setInterval(() => setNow(Date.now()), 5000);
    return () => clearInterval(h);
  }, [savedAt]);

  useEffect(() => {
    let stop = false;
    const ping = () => api.health().then(() => !stop && useUi.setState({ connected: true }), () => !stop && useUi.setState({ connected: false }));
    ping();
    const h = setInterval(ping, 5000);
    return () => { stop = true; clearInterval(h); };
  }, []);

  const { errors, warnings } = countDiagnostics(vars.values(), check?.global);
  return (
    <div className="statusbar">
      <span className={"sb-conn " + (connected ? "ok" : connected === false ? "bad" : "")}
        title={connected ? "Connected to the engine" : connected === false ? "The engine does not answer" : "Connecting…"}>
        <span className="sb-dot" />{connected ? "engine" : connected === false ? "engine offline" : "connecting…"}
      </span>
      {project && <span title="Document version (every edit adds one)">v{project.version}</span>}
      {project && <span className={project.dirty ? "sb-dirty" : "muted"} data-testid="save-state">
        {project.dirty ? "unsaved changes" : !project.path ? "not saved" : savedAt != null ? `saved ${formatAgo(savedAt, now)}` : "saved"}
      </span>}
      {project && (
        <button className={"sb-autosave" + (autosave ? " on" : "")} aria-pressed={autosave} onClick={() => setAutosave(!autosave)}
          title={autosave
            ? (project.path ? `Autosave on: saves ${AUTOSAVE_SECONDS} s after the last change. Click to turn off.`
              : "Autosave on, but this model has no folder yet: save it once (Save as).")
            : `Autosave off. Click to save automatically ${AUTOSAVE_SECONDS} s after the last change (models that have a folder).`}>
          autosave {autosave ? (project.path ? "on" : "on (save once first)") : "off"}
        </button>
      )}
      {project?.path && <span className="muted sb-path" title={project.path}>{project.path}</span>}
      <div className="tb-spacer" />
      {selection.length > 1 && <span className="muted">{selection.length} selected</span>}
      {tool !== "select" && <span className="muted">tool: {tool} (Esc to select)</span>}
      <span className="muted">{vars.size} variables</span>
      <button className="sb-theme" onClick={() => useTheme.getState().setChoice(nextChoice(theme))}
        title={`Theme: ${theme === "auto" ? "as the computer (light or dark)" : theme}. Click for ${nextChoice(theme) === "auto" ? "the computer's" : nextChoice(theme)}.`}>
        theme: {theme}
      </button>
      <select className="sb-palette" aria-label="colours" title="Colours of the editor and the map"
        value={palette} onChange={(e) => useTheme.getState().setPalette(e.target.value as Palette)}>
        {PALETTES.map((p) => <option key={p.key} value={p.key}>{p.label}</option>)}
        {custom && <option value="custom">{custom.name}</option>}
      </select>
      <button className={"sb-diag" + (errors ? " has-err" : warnings ? " has-warn" : "")} onClick={() => setSideTab("diagnostics")}
        title="Show diagnostics">
        <Icon.Error size={13} />{errors}<Icon.Warning size={13} />{warnings}
      </button>
    </div>
  );
}
