# Automatic layout

How the map places variables that have no position, how lenses and Tidy
overlaps draw, and how good the result is. The user's side is in
[The map](../guide/map.md#Auto-layout) and [Modules and lenses](../guide/modules.md#Lenses).

## When it runs

| Case | What runs | Operation |
|---|---|---|
| A region with nothing placed (a DSL model built in code, a model opened without its `.studio.json`, a new component an assistant made) | two-phase layout of the region, regions packed in their modules (`planPlacement`, `autolayout.ts`) | `layout` with `auto: true` |
| New variables in a region that has positions (an MCP tool, another client's edit, an engine patch) | incremental placement (`placeNear`, `autolayout.ts`) | `layout` with `auto: true` |
| The user chooses Auto layout → whole map, a region or the selection | two-phase layout of that scope (`tidy.ts`) | `layout`, undoable |
| A lens opens, or its structure changes | two-phase layout with the lens options (`lensLayout.ts`) | none: positions live in the lens only |
| The user chooses Tidy overlaps, or an import has overlaps | VPSC overlap removal with pipe ties (`tidyOverlaps.ts`) | `layout`, undoable |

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

## Lenses (`ui/src/canvas/lensLayout.ts`)

A lens is laid out by the same two-phase layout, in the same pool of
workers, with two options (`LOptions`):

- `focus`: the variable a lens is about (a neighbourhood's variable, a
  path's ends). In a block with no stock the layered drawing would put it
  at one side (it is the last of its causes); instead it is fixed in the
  middle and the rest placed round it by phase 2 (stress majorization), so
  its direct causes and effects form a ring and the next step out a wider
  one. In a block with stocks the focus is where its chain puts it.
- `compare`: small lenses (3 to 300 nodes, `COMPARE_MAX`) are also drawn
  with the plain layered layout (`layeredDrawing`: ELK over every node, as
  the map did before; pipes straightened where that lands on nothing;
  overlaps removed with the pipe ties below). The drawing with the lower
  score is kept: crossing lines + stocks out of level + 2 × pipe detours
  (`graphMetrics`), shorter links on a tie. A loop of two chains, for
  example, crosses less drawn in one row than as two stacked chains.

A loop lens is drawn like any other; a circular drawing of loops is
planned (R2), not built.

## Tidy overlaps and pipes

Tidy overlaps (`tidyOverlaps.ts`, `overlaps.ts`) moves boxes apart with
VPSC, one axis then the other, with the least squared movement. On its
own VPSC separates two boxes along the cheaper axis, so a valve dropped on
its tank came out above or below it, and the pipe went round the tank.

It now takes *ties* (`OTie`, built by `legTies` and `pipeTies`): each
straight pipe leg, a valve and the stock or cloud at that end when they
are level (a horizontal leg) or one above the other (vertical). On the
axis across the leg the pair gets an equality constraint (their offset
stays: they move as one) and the separation constraints VPSC generated
between them are dropped; along the leg they get a separation constraint
in the order they had. Legs with an elbow get no tie. The same ties keep
pipes straight when `layeredDrawing` removes its overlaps.

## Incremental placement

A new variable goes to the barycentre of the variables it uses and that use
it (a flow: between its stocks; with one neighbour: just below it). VPSC then
nudges the new boxes off each other and off everything already in the region,
which stays put (its boxes are fixed); a box still caught takes the nearest
free spot. A new flow with an open end gets its clouds beside the valve.

## Quality

`ui/src/canvas/layoutMetrics.ts` measures a drawing: overlapping boxes (as
drawn, so names count: they are inside the boxes), crossing lines
(information links and pipe legs, as straight lines), the total length of
the information links, level stocks (pairs of stocks joined by a flow with
the same centre height), pipe *detours* (pipes, routed as the map routes
them, at least 20 px longer than the shortest orthogonal line between
their two ends: a pipe that turns back, round its stock or out past its
valve) and pipe elbows. `twoPhase.test.ts` checks that the same graph
gives the same drawing.

### Auto layout

`layoutQuality.test.ts` lays out every component of each fixture with the
old layered layout (ELK over every variable, which the map used before) and
with the two-phase layout, and checks that the new one has no overlaps, at
least as many level stocks and shorter links.

`LAYOUT_REPORT=1 npx vitest run src/canvas/layoutQuality.test.ts` (in `ui/`)
adds the large fixtures and prints this table (old → **new**; times in Node,
one region after another, so they add up):

| model | boxes | overlaps | crossings | link length (px) | level stocks | pipe detours | time (ms) |
|---|---|---|---|---|---|---|---|
| teacup | 8 | 1 → **0** | 0 → **0** | 929 → **615** | 0/0 → **0/0** | 0 → **0** | 502 → **135** |
| workforce-import | 27 | 0 → **0** | 4 → **8** | 10520 → **5171** | 0/1 → **1/1** | 0 → **0** | 106 → **248** |
| features | 31 | 0 → **0** | 0 → **0** | 0 → **0** | 0/0 → **0/0** | 0 → **0** | 90 → **61** |
| components | 34 | 2 → **0** | 8 → **7** | 5537 → **3390** | 0/0 → **0/0** | 0 → **0** | 136 → **127** |
| arrays | 160 | 5 → **0** | 420 → **350** | 112825 → **72449** | 0/15 → **12/15** | 0 → **0** | 555 → **987** |
| synthetic-2000, 3 components | 419 | 12 → **0** | 2187 → **967** | 412906 → **178957** | 0/35 → **28/35** | 6 → **2** | 1172 → **2305** |
| modules-2000, 10 components | 270 | 19 → **0** | 142 → **100** | 121916 → **60025** | 0/10 → **10/10** | 0 → **0** | 374 → **495** |
| synthetic-2000 | 2101 | 49 → **0** | 10118 → **5345** | 2108085 → **946820** | 1/167 → **130/167** | 39 → **6** | 3003 → **7706** |
| modules-2000 | 2160 | 151 → **0** | 1203 → **825** | 875803 → **456988** | 0/80 → **80/80** | 5 → **0** | 1825 → **3691** |
| synthetic-2000, one region | 2101 | 21 → **0** | 132869 → **43564** | 19783329 → **10235982** | 1/167 → **73/167** | 61 → **30** | 3988 → **5133** |

(The *features* fixture has no information links, hence 0. *Synthetic-2000,
one region* puts all 2,000 variables of the synthetic model in one component:
the case where phase 2 keeps its first guess.)

Links are about half as long, crossings fall on every fixture but
*workforce-import* (4 → 8: it is small and its old layered drawing happened
to cross little), overlaps are gone, most stocks joined by a flow are
level, and pipe detours are fewer. Chains that branch or loop can't all be
level, and their pipes can't all run straight.

In the browser (Chromium, the mock engine, from opening the model to its
positions saved; four layout workers):

| model | old layered layout | two-phase layout | longest main-thread task |
|---|---|---|---|
| synthetic-2000 (15 components) | 6.2 s | 6.6 s | 247 ms |
| modules-2000 (80 components in 28 modules) | 3.6 s | 4.3 s | 277 ms |
| synthetic-2000, one region | 6.3 s | 6.5 s | 335 ms |

The page stays usable meanwhile: the longest tasks on its thread are the
map drawing the placed model, not the layout.

### Lenses

`lensQuality.test.ts` opens the lenses a user would on each fixture (what
drives each of its first six flows, two steps back; what its first six
auxiliaries touch, a step each way; a loop through up to six flows; a path
from a parameter to a stock, up to six; a filter on stocks and flows) and
lays each out with the old layered layout and with `lensLayout`. It checks
no overlaps, at most a few more crossings on a model and fewer in all,
shorter links, no fewer level stocks, no more pipe detours, and the focus
no further out on average. The *focus offset* is the distance of the
neighbourhood's variable from the middle of the drawing: 0 in the middle,
1 in a corner (measured in neighbourhoods of five variables or more; in
two or three any variable is near an edge). `LAYOUT_REPORT=1 npx vitest run
src/canvas/lensQuality.test.ts` prints:

| model | lenses | boxes | overlaps | crossings | link length (px) | level stocks | pipe detours | focus offset, mean (worst) |
|---|---|---|---|---|---|---|---|---|
| teacup | 5 | 20 | 0 → **0** | 0 → **0** | 2101 → **1570** | 0/0 → **0/0** | 0 → **0** | – |
| workforce-import | 18 | 124 | 3 → **0** | 0 → **1** | 24884 → **15696** | 3/6 → **5/6** | 0 → **0** | 0.71 (0.71) → **0.24 (0.24)** |
| features | 1 | 10 | 0 → **0** | 0 → **0** | 0 → **0** | 0/0 → **0/0** | 0 → **0** | – |
| components | 24 | 189 | 4 → **0** | 15 → **4** | 24780 → **12962** | 0/0 → **0/0** | 0 → **0** | 0.38 (0.46) → **0.36 (0.52)** |
| arrays | 19 | 132 | 0 → **0** | 0 → **0** | 13445 → **10699** | 15/15 → **15/15** | 0 → **0** | 0.02 (0.02) → **0.06 (0.06)** |
| synthetic-2000 | 25 | 728 | 103 → **0** | 9 → **14** | 80045 → **77018** | 111/182 → **180/182** | 0 → **0** | 0.47 (0.65) → **0.46 (0.67)** |

Overlaps are gone (110 → 0), crossings fall in all (24 → 19, though
*synthetic-2000* gains 5, in its loop and path lenses, and *workforce-import*
1), links are shorter, and more stocks are level. Without `compare` the
two-phase drawing alone crossed more (24 → 36). The focus moves to the
middle where a neighbourhood has no stock (*workforce-import*); where the
focus is a flow its chain decides, as before. A lens takes about 1.5 to 2.5
times as long as with the layered layout (small ones are drawn twice),
typically 50 to 150 ms in Node, in a worker in the browser.

### Tidy overlaps

`tidyQuality.test.ts` takes each fixture as drawn (when it has overlaps),
then for up to twelve flows: the valve dragged onto its stock, the stock
dragged onto the valve, and a variable the flow uses dropped on the
valve. Each is tidied without and with the pipe ties, and checked: no
overlaps left, no pipe detour that wasn't there before, no more elbows.
`LAYOUT_REPORT=1 npx vitest run src/canvas/tidyQuality.test.ts` prints
(without ties → **with**; detours and elbows added up over all the tidies):

| model | mishaps tidied | detours as drawn | pipe detours made by Tidy | pipe elbows after Tidy |
|---|---|---|---|---|
| teacup | 3 | 0 | 2 → **0** | 8 → **0** |
| workforce-import | 10 | 0 | 7 → **0** | 37 → **7** |
| arrays | 37 | 0 | 304 → **0** | 898 → **0** |
| components (auto layout) | 18 | 0 | 12 → **0** | 36 → **0** |
| features (auto layout) | 8 | 0 | 8 → **0** | 16 → **0** |

(*Arrays* and *workforce-import* have overlaps as imported, so every tidy
of them also tidies those: without ties, each bent about eight pipes of
*arrays*.)
