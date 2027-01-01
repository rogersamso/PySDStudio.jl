// How far a queued or running run has got: its phase (building the model, preparing its first
// step, which is mostly Julia compiling it the first time), the time since it started, and while
// it steps the share of the time span done, as a bar. From the engine's `run` events.
import { useEffect, useState } from "react";
import type { RunRecord } from "../doc/types";
import { progressText } from "./progressText";

/** Date.now(), again every `ms` while `on`. */
function useNow(on: boolean, ms = 1000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!on) return;
    const h = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(h);
  }, [on, ms]);
  return now;
}

export function RunProgress({ r }: { r: RunRecord }) {
  const going = r.status === "queued" || r.status === "running";
  const now = useNow(going);
  if (!going) return null;
  const stepping = r.status === "running" && r.phase === "stepping" && !r.cancelling;
  const title = r.phase === "starting"
    ? "Julia is preparing the model's first step: the first run of a model in a session is mostly compiling it"
    : stepping && r.at != null ? `t = ${r.at}` : undefined;
  return (
    <span className="res-progress" data-testid="run-progress" title={title}>
      <span className="res-secs">{progressText(r, now)}</span>
      {stepping && (
        <span className="res-bar" role="progressbar" aria-valuemin={0} aria-valuemax={100}
          aria-valuenow={Math.floor((r.progress ?? 0) * 100)}>
          <span style={{ width: `${(r.progress ?? 0) * 100}%` }} />
        </span>
      )}
    </span>
  );
}
