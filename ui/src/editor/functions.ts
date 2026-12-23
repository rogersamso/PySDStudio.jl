// The engine's function list (api.functions), loaded once and shared by completion and help.
import { create } from "zustand";
import { api } from "../api/client";
import type { FunctionInfo } from "../doc/types";

interface FunctionsState {
  list: FunctionInfo[];
  byName: Map<string, FunctionInfo>;
  loaded: boolean;
  load: () => Promise<void>;
}

let loading: Promise<void> | null = null;

export const useFunctions = create<FunctionsState>((set, get) => ({
  list: [],
  byName: new Map(),
  loaded: false,
  load: () => {
    if (get().loaded) return Promise.resolve();
    loading ??= api.functions().then(
      (list) => set({ list, byName: new Map(list.map((f) => [f.name, f])), loaded: true }),
      () => { loading = null; },
    );
    return loading;
  },
}));
