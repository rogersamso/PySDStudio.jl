// What a queued or running run says: its phase, the time since it started, the share done.
import type { RunRecord } from "../doc/types";

/** m:ss (h:mm:ss from an hour). */
export function clock(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), ss = String(s % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
}

function elapsed(r: RunRecord, now: number): string {
  const t = r.startedAt ? Date.parse(r.startedAt) : NaN;
  return Number.isFinite(t) ? ` ${clock(now - t)}` : "";
}

/** What a run row says about a queued or running run (`now`: Date.now()). */
export function progressText(r: RunRecord, now: number): string {
  if (r.status === "queued") return r.cancelling ? "cancelling…" : "queued";
  if (r.status !== "running") return "";
  if (r.cancelling) return "cancelling…";
  switch (r.phase) {
    case "building": return `building…${elapsed(r, now)}`;
    case "starting": return `preparing…${elapsed(r, now)}`;
    case "stepping": return `${Math.floor((r.progress ?? 0) * 100)}%${elapsed(r, now)}`;
    default: return `running…${elapsed(r, now)}`;
  }
}

/** The Run button's label while runs go: of the newest running one. */
export function buttonText(runs: RunRecord[]): string {
  const r = [...runs].reverse().find((x) => x.status === "running");
  if (!r) return "Queued…";
  if (r.cancelling) return "Cancelling…";
  if (r.phase === "building") return "Building…";
  if (r.phase === "starting") return "Preparing…";
  if (r.phase === "stepping") return `Running ${Math.floor((r.progress ?? 0) * 100)}%`;
  return "Running…";
}
