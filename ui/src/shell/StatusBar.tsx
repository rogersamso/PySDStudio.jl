// Status bar: engine connection, document version, unsaved state, diagnostics count.
import { useEffect } from "react";
import { api } from "../api/client";
import { useProject } from "../store/project";
import { useUi } from "./ui";
import { Icon } from "./icons";
import { useTool } from "../canvas/tools";
import { countDiagnostics } from "../panels/lib/util";


export function StatusBar() {
  const project = useProject((s) => s.project);
  const vars = useProject((s) => s.vars);
  const selection = useProject((s) => s.selection);
  const connected = useUi((s) => s.connected);
  const check = useUi((s) => s.check);
  const setSideTab = useUi((s) => s.setSideTab);
  const tool = useTool((s) => s.tool);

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
      {project && <span className={project.dirty ? "sb-dirty" : "muted"}>{project.dirty ? "unsaved changes" : project.path ? "saved" : "not saved"}</span>}
      {project?.path && <span className="muted sb-path" title={project.path}>{project.path}</span>}
      <div className="tb-spacer" />
      {selection.length > 1 && <span className="muted">{selection.length} selected</span>}
      {tool !== "select" && <span className="muted">tool: {tool} (Esc to select)</span>}
      <span className="muted">{vars.size} variables</span>
      <button className={"sb-diag" + (errors ? " has-err" : warnings ? " has-warn" : "")} onClick={() => setSideTab("diagnostics")}
        title="Show diagnostics">
        <Icon.Error size={13} />{errors}<Icon.Warning size={13} />{warnings}
      </button>
    </div>
  );
}
