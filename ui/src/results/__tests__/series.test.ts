import { describe, expect, it, vi } from "vitest";
import { createSeriesCache } from "../series";
import type { Series } from "../../doc/types";

function fakeFetcher() {
  const calls: { runId: string; ids: string[] }[] = [];
  const resolvers: (() => void)[] = [];
  const fetcher = vi.fn((runId: string, ids: string[]) => {
    calls.push({ runId, ids });
    return new Promise<Series>((resolve) => {
      resolvers.push(() => resolve({ time: [0, 1], series: Object.fromEntries(ids.filter((i) => i !== "nope").map((i) => [i, { "": [1, 2] }])) }));
    });
  });
  return { fetcher, calls, flush: () => { while (resolvers.length) resolvers.shift()!(); } };
}

describe("series cache", () => {
  it("fetches once and serves repeats from the cache", async () => {
    const f = fakeFetcher();
    const c = createSeriesCache(f.fetcher);
    const p = c.getSeries("r1", ["a", "b"]);
    f.flush();
    expect((await p).series).toEqual({ a: { "": [1, 2] }, b: { "": [1, 2] } });
    const q = await c.getSeries("r1", ["b", "a"]);
    expect(q.time).toEqual([0, 1]);
    expect(f.calls).toHaveLength(1);
  });

  it("dedupes concurrent requests and fetches only missing ids", async () => {
    const f = fakeFetcher();
    const c = createSeriesCache(f.fetcher);
    const p1 = c.getSeries("r1", ["a", "b"]);
    const p2 = c.getSeries("r1", ["b", "c"]);
    expect(f.calls.map((x) => x.ids)).toEqual([["a", "b"], ["c"]]);
    f.flush();
    const [s1, s2] = await Promise.all([p1, p2]);
    expect(Object.keys(s1.series)).toEqual(["a", "b"]);
    expect(Object.keys(s2.series)).toEqual(["b", "c"]);
  });

  it("remembers ids the run lacks and leaves them out", async () => {
    const f = fakeFetcher();
    const c = createSeriesCache(f.fetcher);
    const p = c.getSeries("r1", ["a", "nope"]);
    f.flush();
    expect(Object.keys((await p).series)).toEqual(["a"]);
    await c.getSeries("r1", ["nope"]);
    expect(f.calls).toHaveLength(1);
  });

  it("refetches after invalidation and keeps runs apart", async () => {
    const f = fakeFetcher();
    const c = createSeriesCache(f.fetcher);
    let p = c.getSeries("r1", ["a"]); f.flush(); await p;
    p = c.getSeries("r2", ["a"]); f.flush(); await p;
    expect(f.calls).toHaveLength(2);
    c.invalidateRun("r1");
    expect(c.cachedRuns()).toEqual(["r2"]);
    p = c.getSeries("r1", ["a"]); f.flush(); await p;
    expect(f.calls).toHaveLength(3);
  });
});
