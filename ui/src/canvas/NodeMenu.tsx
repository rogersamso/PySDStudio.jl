// A node's action menu: long-press on touch screens, right-click with a mouse.
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { menuPosition, type Pt } from "./touch";

/** `checked`: one of a set of choices, the current one (true) or not (false) */
export interface MenuItem { label: string; onSelect: () => void; danger?: boolean; hint?: string; checked?: boolean }

export interface MenuState { at: Pt; title: string; items: MenuItem[] }

/** `at` is relative to the positioned parent (the map or the lens). */
export function NodeMenu({ menu, onClose }: { menu: MenuState; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState(menu.at);
  useLayoutEffect(() => {
    const el = ref.current, parent = el?.offsetParent as HTMLElement | null;
    if (el && parent) setPos(menuPosition(menu.at, el.offsetWidth, el.offsetHeight, parent.clientWidth, parent.clientHeight));
  }, [menu]);
  useEffect(() => {
    // close on a press elsewhere (not on the lift of the long-press that opened it) and on Esc
    const opened = performance.now();
    const down = (e: PointerEvent) => {
      if (ref.current?.contains(e.target as Node)) return;
      if (performance.now() - opened > 50) onClose();
    };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("pointerdown", down, true);
    window.addEventListener("keydown", key);
    return () => { window.removeEventListener("pointerdown", down, true); window.removeEventListener("keydown", key); };
  }, [onClose]);
  return (
    <div ref={ref} className="sf-node-menu nodrag nopan" role="menu" aria-label={menu.title} style={{ left: pos.x, top: pos.y }}
      onContextMenu={(e) => e.preventDefault()}>
      <div className="sf-node-menu-title">{menu.title}</div>
      {menu.items.map((it) => (
        <button key={it.label} role={it.checked === undefined ? "menuitem" : "menuitemradio"} aria-checked={it.checked}
          className={it.danger ? "danger" : undefined} title={it.hint}
          onClick={() => { onClose(); it.onSelect(); }}>{it.checked === undefined ? "" : it.checked ? "● " : "○ "}{it.label}</button>
      ))}
    </div>
  );
}
