// A feedback loop drawn as a circle, the way system dynamics textbooks draw one: the loop's
// variables in order round a circle (clockwise), the arrows along it bent to follow the circle, and
// the middle left free for the loop's polarity (R, B or ?). Stocks and flows that follow each other
// on the loop (a pipe joins them) stay a straight chain, set as a chord of the circle, so pipes
// run straight; the clouds and stocks at the open ends of those pipes continue the chain. Every
// other variable of the lens (a neighbour only: other loops through the same variable, a stock at
// the far end of a pipe) goes outside the circle, near the loop variables it touches.
//
// Pure (no DOM, no store): it runs in the layout workers (layout.worker.ts, via layoutJob.ts).
import { pipeRoute } from "./geometry";
import { DETOUR_MIN, pipeDetour } from "./layoutMetrics";
import { legTies, type OBox } from "./overlaps";
import { normalise, settle, type LGraph, type LNode, type LPipe, type LPoint, type LResult } from "./twoPhase";

/** Room between two boxes of a chain (the pipe and the valve's pill need it). */
export const CHAIN_GAP = 50;
/** Room between two neighbouring places round the circle (an arrow runs there). */
export const ARC_GAP = 46;
/** The smallest radius: the polarity mark needs room in the middle. */
export const R_MIN = 110;
/** How far out of the circle each step away from the loop goes. */
export const RING = 100;
/** The polarity mark in the middle (a square of this side is kept free). */
export const MARK = 64;
/** Between the centres of two valves side by side across one pipe's line (a flow back): the
 *  pill's height and the room kept between boxes, so that the boxes settle leaves them where they
 *  are, each half of it off the line, inside the stocks' height (the pipes still run straight). */
export const VALVE_PAIR = 42;

export interface LoopCircle { x: number; y: number; r: number }

/** Is there a pipe between the flow `a` and the stock or cloud `b` (either way round)? */
function pipeBetween(pipes: LPipe[], a: string, b: string): boolean {
  return pipes.some((p) => (p.flow === a && (p.source === b || p.sink === b)) || (p.flow === b && (p.source === a || p.sink === a)));
}

/**
 * The loop cut into runs drawn as one piece: consecutive variables that a pipe joins (a stock and
 * its flow) go in the same run, each other variable is a run of its own. Runs keep the loop's
 * order; the first run starts where the loop isn't joined by a pipe, so no run wraps round.
 */
export function loopRuns(g: LGraph, loop: string[]): string[][] {
  const ids = new Set(g.nodes.map((n) => n.id));
  const xs = loop.filter((id) => ids.has(id));
  if (xs.length < 2) return xs.length ? [xs] : [];
  const joined = (i: number) => pipeBetween(g.pipes, xs[i], xs[(i + 1) % xs.length]);
  const start = xs.findIndex((_, i) => !joined((i - 1 + xs.length) % xs.length));
  if (start < 0) return [xs];                     // the whole loop is one chain (a stock and its flow)
  const runs: string[][] = [];
  for (let k = 0; k < xs.length; k++) {
    const i = (start + k) % xs.length;
    if (k > 0 && joined((i - 1 + xs.length) % xs.length)) runs[runs.length - 1].push(xs[i]);
    else runs.push([xs[i]]);
  }
  return runs;
}

/** A run drawn as one straight chain; `bumps`: variables of the loop between two members of the
 *  chain that a pipe joins (stock → its outflow's driver → the outflow), drawn just off the chain;
 *  `parallel`: a flow at an end of the chain that runs between two stocks of it, which another flow
 *  of the chain already joins (a flow back), drawn beside that one. */
export interface LoopRun { loop: string[]; bumps: Set<string>; parallel: Set<string> }

/** The flows at the ends of a run that join two stocks of it with one variable between them. */
function parallelFlows(g: LGraph, run: string[], bumps: Set<string>): Set<string> {
  const out = new Set<string>();
  for (const end of [run[0], run[run.length - 1]]) {
    const p = g.pipes.find((x) => x.flow === end);
    if (!p || run.length < 4) continue;
    const core = run.filter((id) => !bumps.has(id) && id !== end && !out.has(id));
    const i = core.indexOf(p.source), j = core.indexOf(p.sink);
    if (i >= 0 && j >= 0 && Math.abs(i - j) === 2) out.add(end);
  }
  return out;
}

/**
 * Runs joined over a variable of the loop that sits between two of them: when the last of a run and
 * the first of the run after next are joined by a pipe (a stock, then what drives its outflow, then
 * the outflow), the three runs become one chain with the middle variable as a bump, so the pipe
 * stays straight instead of crossing the circle.
 */
export function joinRuns(g: LGraph, runs: string[][]): LoopRun[] {
  let out: LoopRun[] = runs.map((r) => ({ loop: [...r], bumps: new Set<string>(), parallel: new Set<string>() }));
  for (let guard = 0; guard < runs.length; guard++) {
    const n = out.length;
    if (n < 3) break;
    const i = out.findIndex((u, k) => {
      const mid = out[(k + 1) % n], next = out[(k + 2) % n];
      return mid.loop.length === 1 && !mid.bumps.size && pipeBetween(g.pipes, u.loop[u.loop.length - 1], next.loop[0]);
    });
    if (i < 0) break;
    const [a, b, c] = [out[i], out[(i + 1) % n], out[(i + 2) % n]];
    const rest = out.filter((u) => u !== a && u !== b && u !== c);
    // the merged run takes the place of the first (the list is a circle: rotating it is harmless)
    const at = out.slice(0, i).filter((u) => rest.includes(u)).length;
    rest.splice(at, 0, { loop: [...a.loop, ...b.loop, ...c.loop], bumps: new Set([...a.bumps, ...b.loop, ...c.bumps]), parallel: new Set<string>() });
    out = rest;
  }
  for (const u of out) u.parallel = parallelFlows(g, u.loop, u.bumps);
  return out;
}

/** A run with the open pipe ends of its first and last flows added (clouds, or stocks off the
 *  loop that nothing has claimed yet): material keeps flowing along the chain. */
function withPipeEnds(run: LoopRun, g: LGraph, size: Map<string, LNode>, onLoop: Set<string>, claimed: Set<string>): string[] {
  const pipeOf = (f: string) => g.pipes.find((p) => p.flow === f);
  const free = (id: string) => !onLoop.has(id) && !claimed.has(id) && size.has(id);
  const core = run.loop.filter((id) => !run.bumps.has(id) && !run.parallel.has(id));
  const out = [...run.loop];
  const first = pipeOf(core[0]), last = pipeOf(core[core.length - 1]);
  if (core.length === 1 && first) {
    if (free(first.source)) { out.unshift(first.source); claimed.add(first.source); }
    if (free(first.sink)) { out.push(first.sink); claimed.add(first.sink); }
    return out;
  }
  if (first) {
    const other = first.source === core[1] ? first.sink : first.source;
    if (free(other)) { out.unshift(other); claimed.add(other); }
  }
  if (last) {
    const other = last.source === core[core.length - 2] ? last.sink : last.source;
    if (free(other)) { out.push(other); claimed.add(other); }
  }
  return out;
}

/** Length of a chain laid along x (horizontal) or y; a bump takes no room on the chain, but the
 *  gap it sits over is wide enough for it. */
function extent(ids: string[], size: Map<string, LNode>, horizontal: boolean, bumps: Set<string> = new Set(), parallel: Set<string> = new Set()): number {
  return chainOffsets(ids, size, horizontal, bumps, parallel).length;
}

/** Where each non-bump member of a chain starts along its axis, and the chain's length. */
function chainOffsets(ids: string[], size: Map<string, LNode>, horizontal: boolean, bumps: Set<string>, parallel: Set<string> = new Set()): { at: Map<string, number>; length: number } {
  const along = (id: string) => (horizontal ? size.get(id)!.w : size.get(id)!.h);
  const at = new Map<string, number>();
  let t = 0, gap = 0;
  for (const id of ids) {
    if (parallel.has(id)) continue;
    if (bumps.has(id)) { gap = Math.max(gap, along(id) * 0.8); continue; }
    if (at.size) t += Math.max(CHAIN_GAP, gap);
    at.set(id, t);
    t += along(id);
    gap = 0;
  }
  return { at, length: t };
}

const tangentHorizontal = (a: number) => Math.abs(Math.sin(a)) >= Math.abs(Math.cos(a));

/** Circular mean of angles (radians); `fallback` when they cancel out. */
function meanAngle(as: number[], fallback: number): number {
  const x = as.reduce((s, a) => s + Math.cos(a), 0), y = as.reduce((s, a) => s + Math.sin(a), 0);
  return Math.hypot(x, y) < 1e-6 ? fallback : Math.atan2(y, x);
}

/**
 * The circular drawing of the loop `loop` (variable ids in loop order) and the other nodes of `g`
 * round it. Centres relative to the drawing's top-left, the circle, and the bend of each link of
 * the loop (linkKey "a->b") that makes it follow the circle.
 */
export function loopLayout(g: LGraph, loop: string[]): LResult & { circle: LoopCircle; bends: Record<string, number> } {
  const size = new Map(g.nodes.map((n) => [n.id, n]));
  const onLoop = new Set(loop.filter((id) => size.has(id)));
  const claimed = new Set<string>();
  const runs = joinRuns(g, loopRuns(g, loop)).map((r) => ({ ...r, ids: withPipeEnds(r, g, size, onLoop, claimed) }));
  const pos = new Map<string, LPoint>();
  // places round the circle: each run gets an arc as long as it is along the circle. A run lies
  // flat (along x) where the circle runs across and upright at the sides; the longest chain is
  // centred at the top, so it lies flat (with no chain, the first variable is at the top). Orientations and angles are settled together (a few rounds:
  // a run that lands where the circle runs the other way is turned and the arcs measured again).
  const one = runs.length === 1;
  const flat = runs.map(() => true);
  const along = (i: number) => extent(runs[i].ids, size, flat[i], runs[i].bumps, runs[i].parallel);
  let angles: number[] = [];
  const longestRun = runs.reduce((b, u, i) => (u.ids.length > 1 && extent(u.ids, size, true, u.bumps, u.parallel) > (b < 0 ? 0 : extent(runs[b].ids, size, true, runs[b].bumps, runs[b].parallel)) ? i : b), -1);
  for (let pass = 0; pass < 4; pass++) {
    const lens = runs.map((_, i) => along(i) + ARC_GAP);
    const total = lens.reduce((s, l) => s + l, 0);
    let acc = 0;
    const frac = lens.map((l) => { const f = (acc + l / 2) / total; acc += l; return f; });
    const shift = frac[longestRun >= 0 ? longestRun : 0];
    // clockwise on screen (y down) from the top; a lone chain sits at the bottom, its arrow above
    angles = frac.map((f) => (one ? Math.PI / 2 : -Math.PI / 2 + 2 * Math.PI * (f - shift)));
    let turned = false;
    angles.forEach((a, i) => { if (tangentHorizontal(a) !== flat[i]) { flat[i] = !flat[i]; turned = true; } });
    if (!turned) break;
  }
  const lens = runs.map((_, i) => along(i) + ARC_GAP);
  const total = lens.reduce((s, l) => s + l, 0);
  const r = Math.max(R_MIN, total / (2 * Math.PI), ...runs.map((u, i) => (u.ids.length > 1 ? along(i) / 2 + ARC_GAP : 0)));
  // a flow between two stocks that another flow already joins (a flow back): the two valves side by
  // side across the line of the stocks, half VALVE_PAIR each side of it, `f` on the side `-out`;
  // with no other flow there, `f` on the line, halfway (the stocks placed, level or one above the other)
  const besides = (f: string, out: number) => {
    const p = g.pipes.find((x) => x.flow === f)!;
    const a1 = pos.get(p.source)!, a2 = pos.get(p.sink)!, s1 = size.get(p.source)!, s2 = size.get(p.sink)!;
    const horizontal = Math.abs(a1.y - a2.y) <= Math.abs(a1.x - a2.x);
    const m = { x: (a1.x + a2.x) / 2, y: (a1.y + a2.y) / 2 };
    const other = g.pipes.find((x) => x.flow !== f && pos.has(x.flow) &&
      ((x.source === p.source && x.sink === p.sink) || (x.source === p.sink && x.sink === p.source)));
    if (!other) { pos.set(f, m); return; }
    const half = Math.min(horizontal ? s1.h : s1.w, horizontal ? s2.h : s2.w) / 2;
    const off = Math.min(VALVE_PAIR / 2, half - 6);
    const o = pos.get(other.flow)!;
    pos.set(other.flow, horizontal ? { x: o.x, y: m.y + out * off } : { x: m.x + out * off, y: o.y });
    pos.set(f, horizontal ? { x: m.x, y: m.y - out * off } : { x: m.x - out * off, y: m.y });
  };
  runs.forEach((u, i) => {
    const a = angles[i];
    const horizontal = u.ids.length > 1 ? flat[i] : tangentHorizontal(a);
    // the direction the circle runs (clockwise) at this angle, along the run's axis
    const dir = horizontal ? Math.sign(-Math.sin(a)) || 1 : Math.sign(Math.cos(a)) || 1;
    const { at, length: e } = chainOffsets(u.ids, size, horizontal, u.bumps, u.parallel);
    // a chain is a chord (its ends on the circle), a single variable sits on the circle
    const rr = u.ids.length > 1 ? Math.sqrt(Math.max(0, r * r - (e / 2) ** 2)) : r;
    const c = { x: Math.cos(a) * rr, y: Math.sin(a) * rr };
    for (const [id, t] of at) {
      const d = (t - e / 2 + (horizontal ? size.get(id)!.w : size.get(id)!.h) / 2) * dir;
      pos.set(id, horizontal ? { x: c.x + d, y: c.y } : { x: c.x, y: c.y + d });
    }
    // a flow back: beside the flow between the same two stocks, level with both (inside their
    // height), on the inside (the arrows along the circle reach it without crossing the chain)
    const out = horizontal ? (Math.sign(c.y) || -1) : (Math.sign(c.x) || 1);
    for (const f of u.parallel) besides(f, out);
    // a bump: over the middle of the gap it sits on, outside the circle
    u.ids.forEach((id, k) => {
      if (!u.bumps.has(id)) return;
      const onAxis = (x: string) => !u.bumps.has(x) && !u.parallel.has(x);
      const prev = u.ids.slice(0, k).reverse().find(onAxis), next = u.ids.slice(k + 1).find(onAxis);
      const p = pos.get(prev ?? next!)!, q = pos.get(next ?? prev!)!, s = size.get(id)!;
      const reach = (x: string | undefined) => (x ? (horizontal ? size.get(x)!.h : size.get(x)!.w) / 2 : 0);
      const off = Math.max(reach(prev), reach(next)) + (horizontal ? s.h : s.w) / 2 + 30;
      pos.set(id, horizontal ? { x: (p.x + q.x) / 2, y: c.y + out * off } : { x: c.x + out * off, y: (p.y + q.y) / 2 });
    });
  });
  // flows off the loop between two variables on it (another loop through them): beside the loop's
  // flow between the same two, or halfway between them, not out with the rest
  for (const p of g.pipes) {
    if (pos.has(p.flow) || !pos.has(p.source) || !pos.has(p.sink)) continue;
    const a1 = pos.get(p.source)!, a2 = pos.get(p.sink)!;
    const horizontal = Math.abs(a1.y - a2.y) <= Math.abs(a1.x - a2.x);
    const m = horizontal ? (a1.y + a2.y) / 2 : (a1.x + a2.x) / 2;
    besides(p.flow, Math.sign(m) || (horizontal ? -1 : 1));
  }
  const ring = [...pos.keys()];
  // a lone chain: the arrow that closes the loop arcs above it (bend 0.9: its middle a quarter of
  // its length × 0.9 up); the mark goes halfway up
  const ends = runs[0].loop.filter((id) => !runs[0].bumps.has(id) && !runs[0].parallel.has(id)).map((id) => pos.get(id)!);
  const span = one ? Math.abs(ends[ends.length - 1].x - ends[0].x) : 0;
  const centre: LPoint = one ? { x: (ends[0].x + ends[ends.length - 1].x) / 2, y: ends[0].y - Math.max(24, (0.9 * span) / 8) } : { x: 0, y: 0 };
  const legs = g.pipes.flatMap((p) => [[p.source, p.flow], [p.sink, p.flow]] as [string, string][]).filter(([a, b]) => pos.has(a) && pos.has(b));
  const markSide = one ? MARK * 0.75 : Math.max(MARK, Math.min(r * 1.2, r * Math.SQRT2 - 2 * Math.max(...ring.map((id) => Math.max(size.get(id)!.w, size.get(id)!.h) / 2))));
  const mark: OBox[] = one ? [] : [{ id: "loop:mark", x: centre.x, y: centre.y, w: markSide, h: markSide, group: "", fixed: true }];
  const boxes = () => [...pos].map(([id, q]): OBox => ({ id, ...q, w: size.get(id)!.w, h: size.get(id)!.h, group: "" }));
  settle(ring, new Set(ring), pos, size, mark, legTies(boxes(), legs));

  // the rest: outside the circle, each step further from the loop one ring further out, at the
  // angles of what it touches (averaged round the circle, a few rounds so paths spread between
  // their ends)
  const rest = g.nodes.map((n) => n.id).filter((id) => !pos.has(id));
  if (rest.length) {
    const nb = new Map<string, string[]>(g.nodes.map((n) => [n.id, []]));
    const join = (a: string, b: string) => { if (a !== b && nb.has(a) && nb.has(b)) { nb.get(a)!.push(b); nb.get(b)!.push(a); } };
    for (const l of g.links) join(l.from, l.to);
    for (const p of g.pipes) { join(p.source, p.flow); join(p.flow, p.sink); }
    const angle = new Map<string, number>([...pos].map(([id, q]) => [id, Math.atan2(q.y - centre.y, q.x - centre.x)]));
    const depth = new Map<string, number>(ring.map((id) => [id, 0]));
    let frontier = ring, d = 0;
    while (frontier.length) {
      d++;
      const next: string[] = [];
      for (const id of frontier) for (const x of nb.get(id)!) if (!depth.has(x)) { depth.set(x, d); next.push(x); }
      frontier = next;
    }
    const far = d;
    rest.forEach((id, k) => {
      if (!depth.has(id)) { depth.set(id, far); angle.set(id, (k * 2.39996323) % (2 * Math.PI)); }
    });
    const order = [...rest].sort((a, b) => depth.get(a)! - depth.get(b)!);
    for (const id of order) {
      if (angle.has(id)) continue;
      angle.set(id, meanAngle(nb.get(id)!.filter((x) => angle.has(x)).map((x) => angle.get(x)!), 0));
    }
    for (let it = 0; it < 30; it++) {
      for (const id of order) {
        const as = nb.get(id)!.map((x) => angle.get(x)).filter((a): a is number => a !== undefined);
        if (as.length) angle.set(id, meanAngle(as, angle.get(id)!));
      }
    }
    for (const id of order) {
      const a = angle.get(id)!, s = size.get(id)!;
      const rr = r + RING * depth.get(id)! + (Math.abs(Math.cos(a)) * s.w + Math.abs(Math.sin(a)) * s.h) / 2;
      pos.set(id, { x: centre.x + Math.cos(a) * rr, y: centre.y + Math.sin(a) * rr });
    }
    // pipes of flows off the loop: a valve whose stock is on the circle goes straight out from that
    // stock (along x or y, whichever points away from the middle), its other end further out; any
    // other valve gets its clouds level with it, either side
    const inRest = new Set(rest);
    const anchored = new Set<string>();
    const sameWay = new Map<string, number>();      // flows already placed out of the same stock to the same end
    const anchorOf = (p: LPipe) => {
      const placed = [p.source, p.sink].filter((e) => !inRest.has(e) && pos.has(e));
      return placed.length === 1 ? `${placed[0]}|${placed[0] === p.source ? p.sink : p.source}` : undefined;
    };
    const ways = new Map<string, number>();         // how many flows go out of the same stock to the same end
    for (const p of g.pipes) {
      const key = inRest.has(p.flow) ? anchorOf(p) : undefined;
      if (key) ways.set(key, (ways.get(key) ?? 0) + 1);
    }
    for (const p of g.pipes) {
      if (!inRest.has(p.flow)) continue;
      const fs = size.get(p.flow)!;
      const placed = [p.source, p.sink].filter((e) => !inRest.has(e) && pos.has(e));
      const anchor = placed.length === 1 ? placed[0] : undefined;
      if (anchor) {
        const other = anchor === p.source ? p.sink : p.source;
        const key = `${anchor}|${other}`, k = sameWay.get(key) ?? 0;
        sameWay.set(key, k + 1);
        const a = pos.get(anchor)!, as = size.get(anchor)!;
        const dx = a.x - centre.x, dy = a.y - centre.y;
        const alongX = Math.abs(dx) >= Math.abs(dy), sg = Math.sign(alongX ? dx : dy) || 1;
        const step = (s1: { w: number; h: number }, s2: { w: number; h: number }) => (alongX ? (s1.w + s2.w) / 2 : (s1.h + s2.h) / 2) + CHAIN_GAP;
        // flows the same way side by side across the pipe's line, VALVE_PAIR apart (two: both still
        // level with the stocks)
        const n = ways.get(key) ?? 1;
        const side = (k - (n - 1) / 2) * (alongX ? VALVE_PAIR : fs.w + 12);
        const v = alongX ? { x: a.x + sg * step(as, fs), y: a.y + side } : { x: a.x + side, y: a.y + sg * step(as, fs) };
        pos.set(p.flow, v);
        // its other end further out: a cloud, or a stock nothing has put elsewhere yet
        if (inRest.has(other) && !anchored.has(other) && (k === 0 || size.get(other)!.kind !== "stock")) {
          const es = size.get(other)!;
          pos.set(other, alongX ? { x: v.x + sg * step(fs, es), y: a.y } : { x: a.x, y: v.y + sg * step(fs, es) });
          anchored.add(other);
        }
        continue;
      }
      // (a cloud continues the pipe away from the flow's other end: on the far side of the valve)
      const v = pos.get(p.flow)!;
      for (const [end, other, side] of [[p.source, p.sink, -1], [p.sink, p.source, 1]] as const) {
        if (!inRest.has(end) || size.get(end)!.kind === "stock" || anchored.has(end)) continue;
        const o = size.get(other)?.kind === "stock" ? pos.get(other) : undefined;
        const away = o && Math.abs(v.x - o.x) > 1 ? Math.sign(v.x - o.x) : side;
        pos.set(end, { x: v.x + away * (fs.w / 2 + CHAIN_GAP + size.get(end)!.w / 2), y: v.y });
      }
    }
    const legs2 = g.pipes.flatMap((p) => [[p.source, p.flow], [p.sink, p.flow]] as [string, string][]);
    settle([...ring, ...rest], new Set(rest), pos, size, mark, legTies(boxes(), legs2));
  }

  snapLevel(g, pos);
  straighten(g, pos, size, mark);

  const res = normalise(new Map([...pos, ["loop:mark", centre]]), new Map<string, { w: number; h: number }>([...size, ["loop:mark", { w: markSide, h: markSide }]]), [...pos.keys(), "loop:mark"]);
  const c = res.positions.get("loop:mark")!;
  res.positions.delete("loop:mark");
  const circle = { x: c.x, y: c.y, r };
  return { ...res, circle, bends: loopBends(g, loop, res.positions, circle) };
}

/** The boxes settled a pixel off: the two ends of a pipe that are within 2 of a line (level, or one
 *  above the other) put back on it, and its valve with them when it was on it too. */
function snapLevel(g: LGraph, pos: Map<string, LPoint>) {
  for (const p of g.pipes) {
    const a = pos.get(p.source), b = pos.get(p.sink), v = pos.get(p.flow);
    if (!a || !b) continue;
    for (const k of ["y", "x"] as const) {
      const d = b[k] - a[k];
      if (d === 0 || Math.abs(d) >= 2) continue;
      if (v && Math.abs(v[k] - b[k]) < 2) pos.set(p.flow, { ...v, [k]: a[k] });
      pos.set(p.sink, { ...b, [k]: a[k] });
    }
  }
}

/**
 * A pipe that still turns back (its far end elsewhere on the circle, the valve right in front of
 * it): its valve slid along the line it shares with one of its ends (so that end's pipe stays
 * straight) to the nearest place where the pipe runs without turning back and the valve overlaps
 * nothing; left where it is when there is none.
 */
function straighten(g: LGraph, pos: Map<string, LPoint>, size: Map<string, LNode>, obstacles: OBox[]) {
  const rect = (id: string) => ({ ...pos.get(id)!, w: size.get(id)!.w, h: size.get(id)!.h });
  const detour = (p: LPipe, v: LPoint) => pipeDetour(pipeRoute(rect(p.source), v, rect(p.sink)));
  for (const p of g.pipes) {
    if (![p.flow, p.source, p.sink].every((id) => pos.has(id) && size.has(id))) continue;
    const v = pos.get(p.flow)!;
    if (detour(p, v) <= DETOUR_MIN) continue;
    const a = [p.source, p.sink].map((id) => pos.get(id)!);
    const axis = a.some((q) => Math.abs(q.y - v.y) < 1) ? "x" : a.some((q) => Math.abs(q.x - v.x) < 1) ? "y" : null;
    if (!axis) continue;
    const fs = size.get(p.flow)!;
    const others = [...[...pos].filter(([id]) => id !== p.flow).map(([id, q]) => ({ ...q, w: size.get(id)!.w, h: size.get(id)!.h })), ...obstacles];
    const free = (q: LPoint) => others.every((o) => Math.abs(q.x - o.x) >= (fs.w + o.w) / 2 + 7 || Math.abs(q.y - o.y) >= (fs.h + o.h) / 2 + 7);
    for (let d = 10; d <= 200; d += 10) {
      const hit = [d, -d].map((s): LPoint => (axis === "x" ? { x: v.x + s, y: v.y } : { x: v.x, y: v.y + s }))
        .find((q) => free(q) && detour(p, q) <= DETOUR_MIN);
      if (hit) { pos.set(p.flow, hit); break; }
    }
  }
}

/**
 * Bends (linkGeometry's) for the information links between consecutive loop variables, so that
 * each arrow follows the circle, bulging outwards; a link inside a chain (a stock to its own
 * flow) arcs clear of the pipe, outwards too. On a lone chain the closing arrow arcs over the mark.
 */
export function loopBends(g: LGraph, loop: string[], pos: Map<string, LPoint>, circle: LoopCircle): Record<string, number> {
  const out: Record<string, number> = {};
  const links = new Set(g.links.map((l) => `${l.from}->${l.to}`));
  const xs = loop.filter((id) => pos.has(id));
  const runs = joinRuns(g, loopRuns(g, loop));
  const one = runs.length === 1;
  const bumps = new Set(runs.flatMap((u) => [...u.bumps, ...u.parallel]));
  xs.forEach((a, i) => {
    const b = xs[(i + 1) % xs.length];
    const key = `${a}->${b}`;
    if (a === b || !links.has(key)) return;
    const p = pos.get(a)!, q = pos.get(b)!;
    const dx = q.x - p.x, dy = q.y - p.y, len = Math.hypot(dx, dy) || 1;
    const nx = -dy / len, ny = dx / len;
    const mx = (p.x + q.x) / 2, my = (p.y + q.y) / 2;
    // + when the normal points away from the centre (outwards)
    const away = Math.sign(nx * (mx - circle.x) + ny * (my - circle.y)) || 1;
    let bend: number;
    if (one) bend = -away * 0.9;                                   // over the mark
    else if (bumps.has(a) || bumps.has(b)) bend = away * 0.2;       // up to a bump and down again
    else if (pipeBetween(g.pipes, a, b)) bend = away * 0.8;        // clear of the pipe
    else {
      const s = len >= 2 * circle.r ? len / 2 : circle.r - Math.sqrt(circle.r ** 2 - (len / 2) ** 2);
      bend = away * Math.min(0.9, (4 * s) / len);
    }
    out[key] = Math.round(bend * 1000) / 1000;
  });
  return out;
}
