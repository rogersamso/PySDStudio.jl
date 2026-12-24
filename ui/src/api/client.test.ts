// The event stream: reconnects with back-off when the browser gives up, and makes a new
// stream when the old one goes silent (no events, no pings) or the page comes back.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { STALE_MS, VISIBLE_STALE_MS, subscribe } from "./client";

class FakeES {
  static all: FakeES[] = [];
  static CLOSED = 2;
  readyState = 0;
  url: string;
  onopen: (() => void) | null = null;
  onerror: (() => void) | null = null;
  listeners = new Map<string, ((m: { data: string }) => void)[]>();
  constructor(url: string) { this.url = url; FakeES.all.push(this); }
  addEventListener(t: string, f: (m: { data: string }) => void) { this.listeners.set(t, [...(this.listeners.get(t) ?? []), f]); }
  close() { this.readyState = 2; }
  open() { this.readyState = 1; this.onopen?.(); }
  fire(t: string, data: unknown) { for (const f of this.listeners.get(t) ?? []) f({ data: JSON.stringify(data) }); }
  fail() { this.readyState = 2; this.onerror?.(); }
}
const last = () => FakeES.all[FakeES.all.length - 1];

beforeEach(() => {
  vi.useFakeTimers();
  FakeES.all = [];
  vi.stubGlobal("EventSource", FakeES);
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe("subscribe", () => {
  it("passes events on and reports reconnects", () => {
    const events: unknown[] = [], opens: boolean[] = [];
    const sub = subscribe((e) => events.push(e), (r) => opens.push(r));
    last().open();
    last().fire("ops", { type: "ops", version: 1 });
    last().fire("ping", { type: "ping", version: 1 });
    expect(events).toHaveLength(2);
    expect(opens).toEqual([false]);
    sub.close();
  });

  it("makes a new stream with back-off when the browser gives up", () => {
    const opens: boolean[] = [];
    const sub = subscribe(() => {}, (r) => opens.push(r));
    last().open();
    last().fail();
    expect(FakeES.all).toHaveLength(1);
    vi.advanceTimersByTime(1000);
    expect(FakeES.all).toHaveLength(2);
    last().fail();
    vi.advanceTimersByTime(1000);
    expect(FakeES.all).toHaveLength(2);                     // 2 s now
    vi.advanceTimersByTime(1000);
    expect(FakeES.all).toHaveLength(3);
    last().open();
    expect(opens).toEqual([false, true]);
    sub.close();
  });

  it("replaces a silent stream (no events, no pings)", () => {
    const opens: boolean[] = [];
    const sub = subscribe(() => {}, (r) => opens.push(r));
    last().open();
    for (let i = 0; i < 5; i++) { vi.advanceTimersByTime(15_000); last().fire("ping", { type: "ping", version: 0 }); }
    expect(FakeES.all).toHaveLength(1);                     // pings keep it alive
    vi.advanceTimersByTime(STALE_MS + 5000);
    expect(FakeES.all).toHaveLength(2);
    expect(FakeES.all[0].readyState).toBe(2);
    last().open();
    expect(opens).toEqual([false, true]);
    sub.close();
  });

  it("checks the stream when the page becomes visible again", () => {
    const sub = subscribe(() => {});
    last().open();
    const visible = () => document.dispatchEvent(new Event("visibilitychange"));
    vi.advanceTimersByTime(4000);
    visible();
    expect(FakeES.all).toHaveLength(1);                     // fresh: nothing to do
    vi.advanceTimersByTime(VISIBLE_STALE_MS);
    visible();
    expect(FakeES.all).toHaveLength(2);
    sub.close();
    vi.advanceTimersByTime(STALE_MS * 3);
    expect(FakeES.all).toHaveLength(2);                     // closed: nothing more
  });

  it("ignores events of a replaced stream", () => {
    const events: unknown[] = [];
    const sub = subscribe((e) => events.push(e));
    const old = last();
    old.open();
    vi.advanceTimersByTime(STALE_MS + 5000);
    old.fire("ops", { type: "ops", version: 9 });
    expect(events).toHaveLength(0);
    sub.close();
  });
});
