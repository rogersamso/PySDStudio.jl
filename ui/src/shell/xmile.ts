// Export → XMILE… (shell/XmileDialog.tsx): whether the dialog is open, and handing a text file to
// the browser as a download.
import { create } from "zustand";

export const useXmile = create<{ open: boolean; setOpen: (open: boolean) => void }>((set) => ({
  open: false,
  setOpen: (open) => set({ open }),
}));

/** Hand the file's text to the browser as a download (a Blob behind a temporary link). */
export function downloadText(name: string, text: string, type = "application/xml") {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
