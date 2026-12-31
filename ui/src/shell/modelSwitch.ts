// When another model is loaded (open, import, new; or another client opened one), drop what
// belonged to the previous one: the last "Check model" result, the compared runs and slider
// settings of the results panel, the time cursor of the map (back to the final time).
import { useCanvas } from "../canvas/state";
import { useTool } from "../canvas/tools";
import { isMtk, isReadOnly, MTK_TOOLS } from "../doc/types";
import { useResults } from "../results/state";
import { useProject } from "../store/project";
import { useUi } from "./ui";

/** Start following loads; returns the function that stops it. */
export function installModelSwitch(): () => void {
  return useProject.subscribe((s, prev) => {
    if (s.loads === prev.loads) return;
    useUi.setState({ check: null });
    useCanvas.getState().setTimeIndex(null);
    useResults.getState().dispatch({ type: "modelChanged" });
    if (isReadOnly(s.project) || (isMtk(s.project) && !MTK_TOOLS.has(useTool.getState().tool))) useTool.getState().setTool("select");
  });
}
