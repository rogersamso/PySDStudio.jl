// Run button (Ctrl+Enter anywhere but in a modal dialog): starts a run of the open model; spinner while
// any run is queued/running (from `run` events); popover with the error of a failed run.
// Exported for the toolbar: `import { RunButton } from "../results/RunButton"`
// (startRun in ./actions starts a run without the button).
import { useCallback, useEffect } from "react";
import { useProject } from "../store/project";
import { inModal } from "../shell/shortcuts";
import { cancelRun, startRun } from "./actions";
import { buttonText } from "./progressText";
import { runButtonState, useResults } from "./state";

const keyOwners: object[] = [];

/** `showError`: whether this button shows a failed run's message (the toolbar's only does while the
 *  results panel, which has its own, is hidden: one message per failure). */
export function RunButton({ compact = false, showError = true }: { compact?: boolean; showError?: boolean }) {
  const runs = useProject((s) => s.runs);
  const hasProject = useProject((s) => !!s.project);
  const myRuns = useResults((s) => s.myRuns);
  const dismissedError = useResults((s) => s.dismissedError);
  const dispatch = useResults((s) => s.dispatch);
  const { busy, error } = runButtonState(runs, { myRuns, dismissedError });
  const run = useCallback(() => { void startRun(); }, []);

  useEffect(() => {
    // several Run buttons may be mounted (toolbar + results panel): the first one owns Ctrl+Enter
    const token = {};
    keyOwners.push(token);
    const onKey = (e: KeyboardEvent) => {
      if (keyOwners[0] !== token) return;
      // not from a modal dialog (Open, Save as…): there only Ctrl+S and the dialog's own keys work
      if ((e.ctrlKey || e.metaKey) && e.key === "Enter" && !e.defaultPrevented && !inModal(e.target)) { e.preventDefault(); run(); }
    };
    window.addEventListener("keydown", onKey);
    return () => { window.removeEventListener("keydown", onKey); keyOwners.splice(keyOwners.indexOf(token), 1); };
  }, [run]);

  return (
    <span className="run-button-wrap">
      <button className="run-button" onClick={run} disabled={!hasProject} title="Run the model (Ctrl+Enter)"
        aria-busy={busy} data-testid="run-button">
        {busy ? <span className="run-spinner" aria-label="running" /> : <span className="run-icon" aria-hidden>▶</span>}
        {!compact && <span>{busy ? buttonText(runs) : "Run"}</span>}
      </button>
      {busy && (() => {
        const going = [...runs].reverse().find((r) => (r.status === "running" || r.status === "queued") && !r.cancelling);
        return going && (
          <button className="run-stop" onClick={() => void cancelRun(going.id)} title={`Cancel ${going.name}`}
            aria-label="cancel run" data-testid="run-cancel">■</button>
        );
      })()}
      {error && showError && (
        <div className="run-error" role="alert" data-testid="run-error">
          <div className="run-error-head">
            <strong>{error.name} failed</strong>
            <button className="res-x" onClick={() => dispatch({ type: "dismissError", id: error.id })} aria-label="close">×</button>
          </div>
          <pre>{error.text}</pre>
        </div>
      )}
    </span>
  );
}
