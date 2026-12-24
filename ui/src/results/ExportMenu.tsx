// A run's export menu: CSV long (the default: a row per variable, element and time), CSV wide (a
// column per element: tens of thousands on a large model) and Excel, offered only when it fits.
import { useEffect, useRef, useState } from "react";
import type { RunRecord } from "../doc/types";
import { exportChoices } from "./exportChoices";

export function ExportMenu({ run }: { run: RunRecord }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: Event) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    window.addEventListener("pointerdown", close);
    window.addEventListener("keydown", esc);
    return () => { window.removeEventListener("pointerdown", close); window.removeEventListener("keydown", esc); };
  }, [open]);
  const choices = exportChoices(run);
  return (
    <span className="res-export" ref={box} onClick={(e) => e.stopPropagation()}>
      <a href={choices[0].href} download title={"Export CSV. " + choices[0].title}>CSV</a>
      <button className="res-export-more" aria-label="more export formats" aria-haspopup="menu" aria-expanded={open}
        title="More export formats" onClick={() => setOpen((o) => !o)}>▾</button>
      {open && (
        <span className="res-export-menu" role="menu" aria-label="Export">
          {choices.map((c) => (
            <a key={c.key} role="menuitem" href={c.href} download title={c.title}
              onClick={(e) => { if (c.confirm && !confirm(c.confirm)) e.preventDefault(); setOpen(false); }}>
              {c.label}
            </a>
          ))}
        </span>
      )}
    </span>
  );
}
