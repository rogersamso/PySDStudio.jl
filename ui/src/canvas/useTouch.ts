// Touch gestures React Flow doesn't give us (see touch.ts for the list): two-finger pinch in the drawing
// tools, long-press on a node or on empty space, and blocking React Flow's pan while a box is drawn.
import { useEffect, useLayoutEffect, useMemo, useRef, type RefObject } from "react";
import { AFTER_PINCH_MS, LONG_PRESS_MS, beyondSlop, pinchViewport, type Pt, type Viewport } from "./touch";

export interface LongPressHit {
  /** the React Flow node under the finger, or null for empty space */
  nodeId: string | null;
  client: Pt;
  pointerId: number;
}

export interface TouchOptions {
  root: RefObject<HTMLElement | null>;
  getViewport: () => Viewport;
  setViewport: (vp: Viewport) => void;
  minZoom: number;
  maxZoom: number;
  /** React Flow pans and pinches by itself (the Select tool): we leave two fingers alone */
  nativePan: () => boolean;
  /** long-press is on (the Select tool) */
  longPress: () => boolean;
  onLongPress: (hit: LongPressHit) => void;
  /** a pinch starts: drop any half-drawn flow, link or box */
  onPinchStart?: () => void;
}

const isTouch = (e: PointerEvent) => e.pointerType === "touch" || e.pointerType === "pen";
const IGNORE = ".react-flow__controls, .react-flow__minimap, .sf-node-menu, .sf-map-actions, .sf-timebar, .sf-search, .sf-nav, input, textarea, button";

export interface TouchApi {
  /** time of the last two-finger gesture (performance.now()) */
  lastMulti: () => number;
  /** time of the last touch on the view (a contextmenu soon after is the browser's long-press) */
  lastTouch: () => number;
  /** while on, one-finger moves don't pan the map (a selection box is being drawn) */
  blockPan: (on: boolean) => void;
  /** within AFTER_PINCH_MS of a two-finger gesture */
  justPinched: () => boolean;
}

/** After a long-press the finger's lift is not a click (it would replace the selection a menu works on,
 *  or clear the one a box just made): swallow the click that follows that pointer's pointerup, only that one. */
export function swallowClickAfterLift(pointerId: number) {
  const stop = (ev: Event) => { ev.stopPropagation(); ev.preventDefault(); done(); };
  const lift = (ev: PointerEvent) => {
    if (ev.pointerId !== pointerId) return;
    window.removeEventListener("pointerup", lift, true);
    window.addEventListener("click", stop, true);
    setTimeout(done, 120);
  };
  const done = () => { window.removeEventListener("click", stop, true); window.removeEventListener("pointerup", lift, true); };
  window.addEventListener("pointerup", lift, true);
  setTimeout(done, 10000);
}

export function useTouchGestures(o: TouchOptions): TouchApi {
  const opts = useRef(o);
  useLayoutEffect(() => { opts.current = o; });
  const st = useRef({
    pointers: new Map<number, Pt>(),
    pinch: null as null | { ids: [number, number]; a0: Pt; b0: Pt; vp0: Viewport },
    press: null as null | { id: number; start: Pt; timer: number },
    lastMulti: -1e9,
    lastTouch: -1e9,
    block: false,
  });

  useEffect(() => {
    const el = opts.current.root.current;
    if (!el) return;
    const s = st.current;
    const local = (p: Pt): Pt => { const r = el.getBoundingClientRect(); return { x: p.x - r.left, y: p.y - r.top }; };
    const cancelPress = () => { if (s.press) { clearTimeout(s.press.timer); s.press = null; } };

    const down = (e: PointerEvent) => {
      if (!isTouch(e)) return;
      s.lastTouch = performance.now();
      const p = { x: e.clientX, y: e.clientY };
      s.pointers.set(e.pointerId, p);
      if (s.pointers.size === 1) {
        const t = e.target as Element | null;
        if (!opts.current.longPress() || t?.closest?.(IGNORE)) return;
        const id = e.pointerId;
        s.press = {
          id, start: p,
          timer: window.setTimeout(() => {
            s.press = null;
            if (s.pointers.size !== 1 || !s.pointers.has(id)) return;
            const hit = document.elementFromPoint(p.x, p.y)?.closest(".react-flow__node");
            const nodeId = hit && el.contains(hit) ? hit.getAttribute("data-id") : null;
            navigator.vibrate?.(12);
            opts.current.onLongPress({ nodeId, client: s.pointers.get(id) ?? p, pointerId: id });
          }, LONG_PRESS_MS),
        };
        return;
      }
      cancelPress();
      s.lastMulti = performance.now();
      if (s.pointers.size === 2 && !opts.current.nativePan()) {
        const [[ia, a], [ib, b]] = [...s.pointers];
        s.pinch = { ids: [ia, ib], a0: local(a), b0: local(b), vp0: opts.current.getViewport() };
        opts.current.onPinchStart?.();
        e.preventDefault();
        e.stopPropagation();
      }
    };
    const move = (e: PointerEvent) => {
      if (!isTouch(e) || !s.pointers.has(e.pointerId)) return;
      const p = { x: e.clientX, y: e.clientY };
      s.pointers.set(e.pointerId, p);
      if (s.press && s.press.id === e.pointerId && beyondSlop(s.press.start, p)) cancelPress();
      const pi = s.pinch;
      if (pi) {
        const a = s.pointers.get(pi.ids[0]), b = s.pointers.get(pi.ids[1]);
        if (!a || !b) return;
        s.lastMulti = performance.now();
        const { minZoom, maxZoom } = opts.current;
        opts.current.setViewport(pinchViewport(pi.vp0, pi.a0, pi.b0, local(a), local(b), minZoom, maxZoom));
        e.preventDefault();
        e.stopPropagation();
      }
    };
    const up = (e: PointerEvent) => {
      if (!isTouch(e)) return;
      s.pointers.delete(e.pointerId);
      if (s.press?.id === e.pointerId) cancelPress();
      if (s.pinch && s.pinch.ids.includes(e.pointerId)) { s.pinch = null; s.lastMulti = performance.now(); }
    };
    // React Flow pans from touch events: stop them before they reach its pane while a box is drawn
    const touchMove = (e: TouchEvent) => {
      if (s.block || (s.pinch && e.touches.length >= 2)) { e.stopPropagation(); if (e.cancelable) e.preventDefault(); }
    };
    const noMenu = (e: Event) => { if (performance.now() - s.lastTouch < 1500) e.preventDefault(); };

    el.addEventListener("pointerdown", down, true);
    window.addEventListener("pointermove", move, true);
    window.addEventListener("pointerup", up, true);
    window.addEventListener("pointercancel", up, true);
    el.addEventListener("touchmove", touchMove, { capture: true, passive: false });
    el.addEventListener("contextmenu", noMenu, true);
    return () => {
      cancelPress();
      el.removeEventListener("pointerdown", down, true);
      window.removeEventListener("pointermove", move, true);
      window.removeEventListener("pointerup", up, true);
      window.removeEventListener("pointercancel", up, true);
      el.removeEventListener("touchmove", touchMove, true);
      el.removeEventListener("contextmenu", noMenu, true);
    };
  }, []);

  return useMemo<TouchApi>(() => ({
    lastMulti: () => st.current.lastMulti,
    lastTouch: () => st.current.lastTouch,
    blockPan: (on) => { st.current.block = on; },
    justPinched: () => performance.now() - st.current.lastMulti < AFTER_PINCH_MS,
  }), []);
}
