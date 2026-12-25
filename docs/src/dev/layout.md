# Automatic layout

How the map places variables that have no position, and how good the result
is. The user's side is in [The map](../guide/map.md#Auto-layout).

## When it runs

| Case | What runs | Operation |
|---|---|---|
| A region with nothing placed (a DSL model built in code, a model opened without its `.studio.json`, a new component an assistant made) | two-phase layout of the region, regions packed in their modules (`planPlacement`, `autolayout.ts`) | `layout` with `auto: true` |
| New variables in a region that has positions (an MCP tool, another client's edit, an engine patch) | incremental placement (`placeNear`, `autolayout.ts`) | `layout` with `auto: true` |
| The user chooses Auto layout → whole map, a region or the selection | two-phase layout of that scope (`tidy.ts`) | `layout`, undoable |

An `auto` operation leaves the project's `dirty` flag and the undo history
alone (design §4), so opening a model or an assistant's edit never "dirties"
it and Ctrl+Z never un-places a variable.

## The two-phase layout (`ui/src/canvas/twoPhase.ts`)

The layout works on a plain graph (`layoutGraph`): node sizes (as drawn, with
the room a parameter's value and the badges take), the pipes (a cloud stands
in for every end that isn't a stock of the set) and the information links.

1. **Blocks.** The graph is cut into connected parts. In each, every
   variable gets an *anchor*, the nearest stock, flow or cloud over
   information links (breadth first, ties to the one most of its neighbours
   lead to). Variables linked to nothing go together into one block drawn in
   rows.
2. **Phase 1, the backbone.** ELK's layered algorithm lays out the stocks,
   flows and clouds, left to right, with the pipes as edges (high
   straightness priority, highest between two stocks) plus one edge for each
   pair of chains that information links join, so related chains sit close.
   Two details keep chains level: merged edges (`elk.layered.mergeEdges`), so
   every pipe meets a node at its middle, and the same height for every node
   of a chain. That height includes room above and below for the variables
   anchored there. Network simplex node placement is used up to 200 backbone
   nodes (it lines up more chains), Brandes–Köpf above (much faster). Valves
   are then pulled level with their stocks and clouds level with their valves.
3. **Phase 2, the rest.** Every other variable starts at the barycentre of
   its placed neighbours (nearest the backbone first, spread on a golden-angle
   spiral). WebCoLa's constrained stress majorization then moves them, with
   the backbone fixed, the information links as springs of an ideal length
   (70 px plus a little per label width) and non-overlap constraints. It runs
   in batches of at most 250 variables, grouped by the chain they are near;
   in a block of more than 750 such variables it is skipped (its cost grows
   with the square of the number), and the first guess stays.
4. **No overlaps.** VPSC (`overlaps.ts`) moves the variables, never the
   backbone, out of any overlap with each other, with the backbone or with
   thin boxes laid along the pipes; any still caught take the nearest free
   spot.
5. **Blocks together.** ELK arranges the blocks as boxes, top to bottom.

The whole layout runs in a pool of web workers (`layout.worker.ts`, up to
four, one region each), so the page stays responsive. It is deterministic:
ELK runs with a fixed seed, WebCoLa's random numbers are seeded, and ties
follow the order of the variables.

## Incremental placement

A new variable goes to the barycentre of the variables it uses and that use
it (a flow: between its stocks; with one neighbour: just below it). VPSC then
nudges the new boxes off each other and off everything already in the region,
which stays put (its boxes are fixed); a box still caught takes the nearest
free spot. A new flow with an open end gets its clouds beside the valve.

## Quality

`ui/src/canvas/layoutMetrics.ts` measures a drawing: overlapping boxes (as
drawn), crossing lines (information links and pipe legs, as straight lines),
the total length of the information links, and level stocks (pairs of stocks
joined by a flow with the same centre height). `layoutQuality.test.ts` lays
out every component of each fixture with the old layered layout (ELK over
every variable, which the map used before) and with the two-phase layout,
and checks that the new one has no overlaps, at least as many level stocks
and shorter links. `twoPhase.test.ts` checks that the same graph gives the
same drawing.

`LAYOUT_REPORT=1 npx vitest run src/canvas/layoutQuality.test.ts` (in `ui/`)
adds the large fixtures and prints this table (old → **new**; times in Node,
one region after another, so they add up):

| model | boxes | overlaps | crossings | link length (px) | level stocks | time (ms) |
|---|---|---|---|---|---|---|
| teacup | 8 | 1 → **0** | 0 → **0** | 929 → **615** | 0/0 → **0/0** | 502 → **135** |
| workforce-import | 27 | 0 → **0** | 4 → **8** | 10520 → **5171** | 0/1 → **1/1** | 106 → **248** |
| features | 31 | 0 → **0** | 0 → **0** | 0 → **0** | 0/0 → **0/0** | 90 → **61** |
| components | 34 | 2 → **0** | 8 → **7** | 5537 → **3390** | 0/0 → **0/0** | 136 → **127** |
| arrays | 160 | 5 → **0** | 420 → **350** | 112825 → **72449** | 0/15 → **12/15** | 555 → **987** |
| synthetic-2000, 3 components | 419 | 12 → **0** | 2187 → **967** | 412906 → **178957** | 0/35 → **28/35** | 1172 → **2305** |
| modules-2000, 10 components | 270 | 19 → **0** | 142 → **100** | 121916 → **60025** | 0/10 → **10/10** | 374 → **495** |
| synthetic-2000 | 2101 | 49 → **0** | 10118 → **5345** | 2108085 → **946820** | 1/167 → **130/167** | 3003 → **7706** |
| modules-2000 | 2160 | 151 → **0** | 1203 → **825** | 875803 → **456988** | 0/80 → **80/80** | 1825 → **3691** |
| synthetic-2000, one region | 2101 | 21 → **0** | 132869 → **43564** | 19783329 → **10235982** | 1/167 → **73/167** | 3988 → **5133** |

(The *features* fixture has no information links, hence 0. *Synthetic-2000,
one region* puts all 2,000 variables of the synthetic model in one component:
the case where phase 2 keeps its first guess.)

Links are about half as long, crossings fall on every fixture but
*workforce-import* (4 → 8: it is small and its old layered drawing happened
to cross little), overlaps are gone, and most stocks joined by a flow are
level. Chains that branch or loop can't all be level.

In the browser (Chromium, the mock engine, from opening the model to its
positions saved; four layout workers):

| model | old layered layout | two-phase layout | longest main-thread task |
|---|---|---|---|
| synthetic-2000 (15 components) | 6.2 s | 6.6 s | 247 ms |
| modules-2000 (80 components in 28 modules) | 3.6 s | 4.3 s | 277 ms |
| synthetic-2000, one region | 6.3 s | 6.5 s | 335 ms |

The page stays usable meanwhile: the longest tasks on its thread are the
map drawing the placed model, not the layout.
