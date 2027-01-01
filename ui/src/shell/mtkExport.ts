// Export → ModelingToolkit… (shell/MtkExportDialog.tsx): whether the dialog is open.
import { create } from "zustand";

export const useMtkExport = create<{ open: boolean; setOpen: (open: boolean) => void }>((set) => ({
  open: false,
  setOpen: (open) => set({ open }),
}));
