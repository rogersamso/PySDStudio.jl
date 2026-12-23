// Lightweight performance counters, readable from the console as window.__pysdPerf.
interface Stat { n: number; total: number; max: number; last: number; size: number }

class Perf {
  stats: Record<string, Stat> = {};
  private frames: number[] = [];

  record(name: string, ms: number, size = 0) {
    const s = (this.stats[name] ??= { n: 0, total: 0, max: 0, last: 0, size: 0 });
    s.n++; s.total += ms; s.max = Math.max(s.max, ms); s.last = ms; s.size = size;
  }

  /** call on every viewport frame (pan/zoom) */
  frame() {
    const t = performance.now();
    this.frames.push(t);
    while (this.frames.length && t - this.frames[0] > 1000) this.frames.shift();
  }

  /** frames per second over the last second of viewport movement */
  fps(): number {
    return this.frames.length;
  }

  summary() {
    return Object.fromEntries(Object.entries(this.stats).map(([k, s]) => [k, {
      n: s.n, avg: +(s.total / s.n).toFixed(2), max: +s.max.toFixed(2), last: +s.last.toFixed(2), size: s.size,
    }]));
  }
}

export const perf = new Perf();
if (typeof window !== "undefined") (window as unknown as { __pysdPerf: Perf }).__pysdPerf = perf;

/** dev: render counters per component, window.__pysdRenders */
const renders: Record<string, number> = {};
if (typeof window !== "undefined") (window as unknown as { __pysdRenders: Record<string, number> }).__pysdRenders = renders;
export function countRender(name: string) {
  if (import.meta.env.DEV) renders[name] = (renders[name] ?? 0) + 1;
}
