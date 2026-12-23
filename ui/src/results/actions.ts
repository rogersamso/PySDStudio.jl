// Run actions shared by the results components.
import { api } from "../api/client";
import { useProject } from "../store/project";
import { invalidateRun } from "./series";
import { changedParams, type SliderSpec } from "./sliders";
import { runToReplace, useResults } from "./state";

/** Delete a run on the engine and drop it here (the engine sends no event for deletes). */
export async function deleteRun(id: string): Promise<void> {
  try {
    await api.deleteRun(id);
  } catch (e) {
    if (!/no run|404/i.test((e as Error).message)) {
      useProject.getState().setError(`Could not delete the run: ${(e as Error).message}`);
      return;
    }
  }
  invalidateRun(id);
  const s = useProject.getState();
  useProject.setState({ runs: s.runs.filter((r) => r.id !== id), activeRun: s.activeRun === id ? null : s.activeRun });
  useResults.getState().dispatch({ type: "runDeleted", id });
}

/** new slider run id → the slider run it replaces once it has finished */
export const pendingReplace = new Map<string, string>();

/** Start a run with the slider values; the previous slider run is deleted when this one finishes. */
export async function sliderRun(specs: SliderSpec[]): Promise<void> {
  const st = useResults.getState();
  const params = changedParams(specs, st.sliderValues);
  const old = runToReplace(st);
  try {
    const { id } = await api.run({ name: Object.keys(params).length ? "Sliders" : "Model values", params });
    st.dispatch({ type: "started", id, bySlider: true });
    if (old) pendingReplace.set(id, old);
  } catch (e) {
    useProject.getState().setError(`Run failed to start: ${(e as Error).message}`);
  }
}

/** Call on every runs change: finish pending slider replacements. */
export function settleReplacements(): void {
  const runs = useProject.getState().runs;
  for (const [nid, old] of [...pendingReplace]) {
    const r = runs.find((x) => x.id === nid);
    if (!r) { pendingReplace.delete(nid); continue; }
    if (r.status === "done" || r.status === "error") {
      pendingReplace.delete(nid);
      if (!useResults.getState().kept.includes(old)) void deleteRun(old);
    }
  }
}
