// Run results cache, shared by the results panel and the canvas (hover sparklines).
//
//   getSeries(runId, ids): Promise<Series>
//       The time axis and the series of `ids` for a finished run. Values already
//       fetched come from the cache; ids being fetched by another caller are not
//       requested twice; the rest go out in one POST /api/runs/:id/series.
//       The answer holds only the ids the run has (unknown ids are left out).
//   useSeries(runId, ids): { data: Series | null, loading, error }
//       React hook over getSeries. `runId` null → { data: null }. Re-fetches when
//       the run or the id list changes. Example (sparkline of the active run):
//         const runId = useProject((s) => s.activeRun);
//         const { data } = useSeries(runId, [variable.id]);
//         const ys = data?.series[variable.id]?.[""];      // scalar: element key ""
//   invalidateRun(runId) / clearSeriesCache()
//       Drop cached values (done automatically when a run leaves store.runs,
//       i.e. when it is deleted).
//
// Series are keyed by element label: scalar variables use "", arrays one key per
// element ("north", or "north,small" for two dimensions).
import { useEffect, useMemo, useState } from "react";
import { api } from "../api/client";
import type { Series } from "../doc/types";
import { useProject } from "../store/project";

type Fetcher = (runId: string, ids: string[]) => Promise<Series>;

interface RunCache {
  time: number[] | null;
  values: Map<string, Record<string, number[]>>;
  missing: Set<string>;                          // asked for, the run doesn't have them
  pending: Map<string, Promise<void>>;           // id → in-flight request covering it
}

/** A series cache over a fetcher (exported for tests; the app uses the default one). */
export function createSeriesCache(fetcher: Fetcher) {
  const runs = new Map<string, RunCache>();
  const entry = (runId: string): RunCache => {
    let c = runs.get(runId);
    if (!c) runs.set(runId, (c = { time: null, values: new Map(), missing: new Set(), pending: new Map() }));
    return c;
  };

  async function getSeries(runId: string, ids: string[]): Promise<Series> {
    const c = entry(runId);
    const want = [...new Set(ids)];
    const toFetch = want.filter((id) => !c.values.has(id) && !c.missing.has(id) && !c.pending.has(id));
    if (toFetch.length || c.time === null) {
      const req = fetcher(runId, toFetch).then((s) => {
        if (runs.get(runId) !== c) return;       // invalidated meanwhile
        c.time = s.time;
        for (const id of toFetch) {
          const v = s.series[id];
          if (v) c.values.set(id, v);
          else c.missing.add(id);
        }
      });
      const done = req.finally(() => { for (const id of toFetch) if (c.pending.get(id) === done) c.pending.delete(id); });
      for (const id of toFetch) c.pending.set(id, done);
      if (!toFetch.length) await done;
    }
    await Promise.all(want.map((id) => c.pending.get(id)).filter(Boolean));
    const series: Series["series"] = {};
    for (const id of want) {
      const v = c.values.get(id);
      if (v) series[id] = v;
    }
    return { time: c.time ?? [], series };
  }

  return {
    getSeries,
    invalidateRun: (runId: string) => void runs.delete(runId),
    clear: () => runs.clear(),
    cachedRuns: () => [...runs.keys()],
  };
}

const cache = createSeriesCache((runId, ids) => api.series(runId, ids));
export const getSeries = cache.getSeries;
export const invalidateRun = cache.invalidateRun;
export const clearSeriesCache = cache.clear;

// Drop runs that disappear from the store (deleted).
let known = new Set<string>();
useProject.subscribe((s, prev) => {
  if (s.runs === prev.runs) return;
  const now = new Set(s.runs.map((r) => r.id));
  for (const id of known) if (!now.has(id)) cache.invalidateRun(id);
  known = now;
});

/** React hook: the series of `ids` in run `runId` (cached, deduplicated). */
export function useSeries(runId: string | null, ids: string[]) {
  const key = ids.join("\u0000");
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const stableIds = useMemo(() => ids, [key]);
  const status = useProject((s) => (runId ? s.runs.find((r) => r.id === runId)?.status : undefined));
  const [state, setState] = useState<{ key: string; data: Series | null; error: string | null }>(
    { key: "", data: null, error: null });
  const want = `${runId}\u0001${key}`;
  useEffect(() => {
    if (!runId || status !== "done" || !stableIds.length) return;
    let alive = true;
    getSeries(runId, stableIds).then(
      (data) => alive && setState({ key: want, data, error: null }),
      (e: Error) => alive && setState({ key: want, data: null, error: e.message }));
    return () => { alive = false; };
  }, [runId, status, stableIds, want]);
  if (!runId || !stableIds.length) return { data: null, loading: false, error: null };
  const fresh = state.key === want;
  return { data: fresh ? state.data : null, loading: !fresh && status !== "error", error: fresh ? state.error : null };
}
