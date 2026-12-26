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
| A lens opens, or its structure changes | two-phase layout with the lens options, or a loop's circle (`lensLayout.ts`, `loopLayout.ts`) | none: positions live in the lens only |
| A model with regions none of which has a position (fresh case of the first row) | the regions and modules arranged by their links (`arrangeNested`, `overviewLayout.ts`) | part of the same `layout` with `auto: true` |
| The user chooses Auto layout → Module overview | the same arrangement of the regions as drawn; their contents move with them (`planOverview`, `tidy.ts`) | `layout`, undoable |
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

A loop lens (`LOptions.loop`, the loop's variables in order) is drawn as a
circle instead, by `loopLayout.ts` (dispatched in the worker by
`layoutJob.ts`):

1. **Runs.** The loop is cut into runs: consecutive variables that a pipe
   joins (a stock and its flow) form one run, every other variable is a run
   of its own; the first run starts where the loop isn't joined by a pipe.
   Two runs with one variable between them whose ends a pipe joins (a stock,
   what drives its outflow, the outflow) become one run with that variable
   as a *bump* (`joinRuns`). A flow at the end of a run that runs between
   two stocks of it which another flow already joins (a flow back) is set
   *parallel* to that flow. The clouds (or stocks off the loop) at the open
   ends of a run's first and last flows continue the run.
2. **The circle.** Each run gets an arc as long as it is along the circle
   plus 46 px; the radius is the sum over 2π (at least 110 px, and at least
   half the longest run). Runs go clockwise (screen coordinates) from the
   top: the longest chain is centred at the top, or with no chain the first
   variable. A run lies flat where the circle runs across and upright at the
   sides (orientation and angles are settled together in a few rounds). A
   single variable sits on the circle; a chain is a chord, its ends on the
   circle, its pipes straight; a bump sits just outside the chain over its
   gap. A parallel flow and the flow it runs beside sit side by side
   across the stocks' line, 21 px each side of it (`VALVE_PAIR` 42: the
   pill and the room VPSC keeps between boxes), both inside the stocks'
   height, so both pipes run straight. A flow off the loop between two
   variables on it (another loop's) goes the same way, beside the loop's
   flow between them, or halfway between them when there is none.
3. **The middle.** A square in the middle (the polarity mark's room, as
   large as the ring allows) is an obstacle while VPSC removes overlaps
   along the ring (straight pipe legs tied, as in Tidy overlaps).
4. **Neighbours.** Every other variable of the lens (other loops through the
   same variable, the far ends of pipes) goes outside: one ring of 100 px
   further out per step away from the loop (breadth first), at the circular
   mean of the angles of what it touches, smoothed over 30 rounds so a path
   between two loop variables spreads between them. A valve off the loop
   whose stock is on the circle goes straight out from that stock (along x
   or y, whichever points away from the middle), the ones the same way side
   by side across the pipe's line, `VALVE_PAIR` apart, its cloud further
   out; any other valve gets its clouds level with it, on the far side from
   its stock. VPSC then removes overlaps, the circle fixed. Last, the two
   ends of a pipe VPSC left a pixel off a line go back on it, and a pipe
   that still turns back has its valve slid along its chain's line (up to
   200 px) to the nearest free place where it doesn't (`straighten`).
5. **Bends.** Each information link between consecutive loop variables gets
   the bend (`linkGeometry`'s) whose curve has the sagitta of the circle's
   arc over that chord, bulging outwards (at most 0.9); a stock's link to
   its own flow arcs clear of the pipe (0.8, outwards), a link to or from a
   bump or parallel flow nearly straight (0.2). On a loop that is a single
   chain the closing arrow arcs over the chain and the mark sits under it.

The lens draws the mark (R, B or ?, `loopPolarity`) at the circle's centre
in its viewport (`LoopMark.tsx`) and uses the returned bends for the loop's
links. "Other loops through *x*" (`LensQuery` `others`) adds the shortest
six other loops through the loop's first variable, stopping past 60
variables (`OTHER_LOOPS`, `OTHER_LOOPS_MAX_VARS`).

## The module overview (`ui/src/canvas/overviewLayout.ts`)

Regions (components and views) and modules are arranged by the links
between them: every dependency and pipe between variables of two regions
counts once (`regionEdges`). Modules are arranged inside out
(`arrangeNested`): a module's children (regions and submodules) are
arranged by the links lifted to them (`liftEdges`: a link between two
regions counts for the two children of the module that hold them), the
module's size is theirs plus its padding and title band; the top level
likewise. For each set of siblings, `chooseArrangement` picks:

- **layered** when the linked pairs number at least half the siblings
  (rounded up, less one): ELK layered, left to right, with one edge per
  linked pair in the direction with more links (so what feeds the other is
  on its left; a tie goes by name), network simplex placement, the
  components' order breaking ties. When more than three boxes end up twice
  as wide as tall or more, the layers (ELK's columns) are cut into rows read
  like text (`wrapLayers`): the first layers in the top row, the next ones
  below, the number of rows the one that brings the whole closest to 1.6
  times as wide as tall;
- **packed** otherwise: ELK's rectangle packing (aspect ratio 1.6). With few
  links an arrangement by links would only spread the boxes out.

The gaps are those the grid used: 160 px inside a module, 320 px at the top
level. It runs in ELK's web workers (`getElk`).

It is used when a model is opened with no region placed (`planPlacement`,
inside the same automatic `layout` as the variables), by Auto layout →
Whole map (`planAutoLayout` `{all: true}`, after laying out each region),
and by Auto layout → Module overview (`planOverview`, scope
`{overview: true}`), which takes the regions as drawn and moves each with
everything in it (variables, clouds, saved pipe bends), its size kept. A
saved layout is never rearranged otherwise. (`planPlacement`'s option
`overview: "grid"` keeps the old rows of `packNested`, for comparison.)

### Bundled links

At intermediate zoom (`FULL_ZOOM` 0.45 to `BUNDLE_ZOOM` 0.7, every region
open) `SceneBuilder.build` with `bundle` replaces the information links
between regions by one `agg` edge per unordered pair (`bundle:<a>-><b>`):
the two sides are the ends' ancestors just under the innermost module that
holds both (`bundleEnds`; two regions of one module, two submodules of one
module, or two top-level modules), `count` links in all and `back` of them
the other way (`bundleCounts`). Every link counts, whether its regions are
in view or not; the links of selected variables stay drawn one by one.
The card links (zoomed out) are one per pair the same way. Both are drawn
as thick as `aggWidth(count)` (2 px + 2.2 px × log₂ count, on screen) with
the count in the middle and an arrowhead at each end that links go to;
`?nobundle` in the address turns bundling off.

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
(information links and pipe legs, as straight lines, or a bent link along
its curve in eight pieces when the bends are given), lines drawn over
another variable's box (*lines over names*, once per line and box), the
total length of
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

### Loop lenses

The second part of `lensQuality.test.ts` takes up to eight distinct loops
of three variables or more of each fixture, and the first three again with
the other loops through their first variable, and lays each out as the
loop lens did before (the two-phase layout above, `compare` included) and
as a circle. Links are measured as drawn: with the bends the lens gives
them (the circle's, else the map's default bends). It checks no overlaps,
a round drawing (mean aspect at most 2, and no worse than before), at most
12 more crossings on a model, and fewer crossings and fewer lines over
names in all. `LAYOUT_REPORT=1 npx vitest run src/canvas/lensQuality.test.ts`
prints (before → **circle**; aspect: the drawing's long side over its short
side):

| loops of | lenses | boxes | overlaps | crossings | lines over names | level stocks | pipe detours | aspect, mean (worst) |
|---|---|---|---|---|---|---|---|---|
| workforce-import | 3 | 29 | 0 → **0** | 1 → **0** | 11 → **2** | 1/1 → **1/1** | 0 → **0** | 4.73 (7.75) → **1.60 (1.73)** |
| workforce-import + other loops | 3 | 39 | 0 → **0** | 1 → **2** | 6 → **5** | 3/3 → **1/3** | 0 → **0** | 2.13 (2.28) → **1.36 (1.41)** |
| components | 6 | 84 | 0 → **0** | 11 → **0** | 11 → **6** | 0/0 → **0/0** | 0 → **0** | 1.97 (2.76) → **1.30 (1.40)** |
| components + other loops | 3 | 78 | 0 → **0** | 34 → **1** | 23 → **12** | 0/0 → **0/0** | 0 → **0** | 2.39 (4.98) → **1.45 (1.85)** |
| synthetic-2000 | 8 | 78 | 0 → **0** | 1 → **3** | 18 → **15** | 15/15 → **13/15** | 0 → **1** | 5.97 (10.56) → **1.41 (1.77)** |
| synthetic-2000 + other loops | 3 | 51 | 0 → **0** | 13 → **25** | 32 → **24** | 15/15 → **13/15** | 0 → **0** | 3.41 (3.45) → **1.49 (1.96)** |

The long rows are gone (mean aspect 2 to 6 → 1.3 to 1.6), crossings fall
from 61 to 31 in all and lines over names from 101 to 64. The cost is on
*synthetic-2000*, whose loops run through stocks joined by flows both ways
(a stock-and-flow network, which the old drawing laid out as straight rows
of chains): with the other loops it has more crossings (13 → 25), and two
of its 15 stock-to-stock pipes are upright at the circle's sides rather
than level. One pipe still turns back: a loop flow whose other stock is
across the circle, with no room along its chain to slide the valve to. A
circle takes a few milliseconds (no ELK).

### Module overview

`overviewQuality.test.ts` opens each fixture without positions
(`planPlacement`) with the old rows of regions (`overview: "grid"`,
`packNested`) and with the arrangement by links, and measures every
module's children and the top level (`overviewMetrics`): overlapping
boxes, crossing links (one straight line per linked pair, centre to
centre), links against the reading order (into a box above the source's
row, or in its row and further left), the links' length (times their
count) and the drawing's shape. It checks no overlaps, no more links going
backwards and at most two more crossings. `LAYOUT_REPORT=1 npx vitest run
src/canvas/overviewQuality.test.ts` prints (rows → **by links**):

| model | boxes | links | overlaps | crossings | links going backwards | link length × count (px) | long side / short side | size (1000 px) |
|---|---|---|---|---|---|---|---|---|
| components | 3 | 4 | 0 → **0** | 0 → **0** | 2 → **2** | 4122 → **4064** | 1.67 → **1.67** | 2 × 1 → **2 × 1** |
| modules-2000 | 108 | 237 | 0 → **0** | 29 → **31** | 124 → **68** | 745352 → **891363** | 1.68 → **2.04** | 25 × 15 → **33 × 16** |
| synthetic-2000 | 15 | 77 | 0 → **0** | 244 → **178** | 39 → **23** | 673813 → **525276** | 1.98 → **1.26** | 21 × 11 → **16 × 13** |

(*Boxes* counts each module's children and the top-level boxes; *synthetic-2000*
has no modules, so its 15 regions are one level.) Links going backwards
fall by 40 to 45 % where there are enough of them to arrange
(*components*' three regions feed each other in a circle: any order has
two going back). On *synthetic-2000*, whose regions are densely linked,
crossings fall by a quarter and the links get shorter; on *modules-2000*,
whose modules are few links apart, the layers spread it out: links are
longer, the map about a third wider, and crossings about the same. The
time is that of laying out every region (the arrangement itself is a
small part of it).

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
