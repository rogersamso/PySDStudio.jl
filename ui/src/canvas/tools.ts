// The canvas's current tool, shared with the toolbar and the keyboard shortcuts.
import { create } from "zustand";

export type Tool = "select" | "stock" | "flow" | "auxiliary" | "parameter" | "lookup" | "link" | "region";

export const useTool = create<{ tool: Tool; setTool: (t: Tool) => void }>((set) => ({
  tool: "select",
  setTool: (tool) => set({ tool }),
}));
