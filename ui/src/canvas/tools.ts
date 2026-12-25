// The canvas's current tool, shared with the toolbar and the keyboard shortcuts.
import { create } from "zustand";
import { isReadOnly } from "../doc/types";
import { useProject } from "../store/project";

export type Tool = "select" | "stock" | "flow" | "auxiliary" | "parameter" | "lookup" | "initial" | "data" | "link" | "region";

export const useTool = create<{ tool: Tool; setTool: (t: Tool) => void }>((set) => ({
  tool: "select",
  // a read-only (Python PySD) model has only the select tool: the others draw new variables
  setTool: (tool) => set({ tool: isReadOnly(useProject.getState().project) ? "select" : tool }),
}));
