# PySDStudio.jl: design

PySDStudio is a stock-and-flow editor for [PySD.jl](https://github.com/SDXorg/PySD.jl)
models written with its DSL. It runs as a **local web app**: a Julia package
starts a server and opens the browser (`using PySDStudio; studio()`).

This document is the contract between the parts. Change it only on purpose,
and change the code on every side when you do.

## 1. Parts

```
 browser ── UI (TypeScript, React, Vite) ──┐
                                           │ HTTP JSON + Server-Sent Events
 Claude / Codex ── MCP server (TS) ────────┤
                                           ▼
            Julia engine (PySDStudio.jl: HTTP.jl + PySD.jl)
            holds the open project (document + layout), applies operations,
            reads and writes DSL files, imports .mdl/XMILE, builds, runs
```

- **The engine holds the open project.** The UI and the MCP server both change
  it only by sending *operations* (section 4). After each one the engine sends
  an event to every client, so an edit made by Claude shows up live on the
  canvas, and the canvas's edits show up for Claude.
- Undo and redo live in the engine (one stack for all clients).
- One project open at a time per server.

Repository layout (each part owns its folder):

```
Project.toml, src/     Julia engine (package PySDStudio)
test/                  Julia tests; test/models = corpus (PySD test-models, MIT)
ui/                    web UI (Vite + React + TypeScript); `npm run build` → ui/dist
mcp/                   MCP server (TypeScript, @modelcontextprotocol/sdk, stdio)
docs/                  documentation site (Documenter): docs/src = guide, reference, this file
```

The engine serves the built UI at `/`: `ui/dist` of a checkout, or the release
assets, which an installed package downloads as a lazy artifact on the first
start (see [Releases](release.md)), so users need Julia only. Node is needed to
develop the UI and to run the MCP server (a single file in the same assets).

## 2. Files on disk: a project folder

A project is a folder, the same shape as PySD's translator writes:

```
mymodel/
  mymodel.jl          using PySD…; check_compat(v"…"); includes; `mymodel = Model(…)` (the main file)
  dims.jl             dimensions (const x_elements = […]; const x = Dim{:x}(x_elements))
  units.jl            units Unitful lacks (@unit …), optional
  inputs.jl           Excel sheets: inputs = (; name = excel("file.xlsx", "Sheet"))
  <component>.jl      one file per equation set (`<name> = @equations … begin … end`)
  code.jl             Julia code the UI can't draw (helper functions, types), kept verbatim
  mymodel.studio.json the layout: positions, lenses, stories (section 3.3)
```

- The DSL files are the model. The `.studio.json` file holds only how it is
  drawn. A model with no layout file opens with an automatic layout.
- Opening a project = the engine `include`s the main file in a fresh module
  (as PySDExplorer's `_build`) and reads the `Model`: `m.sets` (EquationSets
  with declarations, equations as expressions, metadata, env), `m.t0/dt/tf/
  saveat/changing/time_unit/inputs`. Top-level statements of the files that
  are not `@equations`, `Model(…)`, dimensions, units or inputs are kept
  verbatim as code blocks.
- Saving = the engine writes the files from the document, deterministically,
  so a save of an unchanged model gives the same bytes, and git diffs read well.
  Declarations are written parameters then variables, in the document's
  order (the order they were read in); equations in the order they were
  written (`Component.equationOrder`), new ones after.
- **A model written by hand saves as it was written.** Reading keeps its
  comments and blank lines (each file's header, and what is above each
  component, dimension, declaration, equation, connection and the Model
  call), and the text of each declaration and equation, of the Model call
  and of the main file's include order, where it isn't the editor's own
  formatting. Saving writes that text back while the item is as it was read
  (the editor would still write for it what it wrote when it was read); an
  edited item is written in the editor's form, with its comments. Only what
  differs from the editor's own output is kept, so a model the editor wrote
  carries none of it. Code blocks are kept verbatim, comments and blank lines
  between statements included. The one line a save adds is
  `check_compat(v"…")`, the PySD.jl version it was saved with.
- **Round trip guarantee** (tested on the whole corpus): open → save → open
  gives the same document, and the saved model runs to the same results.
- Julia `for` loops inside `@equations` are expanded when read (that's what
  PySD.jl keeps). Components written as functions (`stage(; name)`) are read as
  the sets they produced. Both are documented limits.

### Import

- `.mdl`, XMILE `.xmile/.stmx/.itmx`: the engine calls Python PySD's
  translator (`pysd.translate_to_julia(path, backend="dsl")`, PySD ≥ 3.15) into a project folder, then opens it.
  The Python executable is a setting (`PYSDSTUDIO_PYTHON`, default `python3`).
  The translator also writes `names.tsv` (original name ⇥ Julia name, used to
  match the sketch) and comments naming the tool the `.mdl` format comes from;
  the editor rewrites those comments in neutral words (".mdl subscript
  ranges", "original names") after translating and on every save
  (`neutral_wording!`), keeping the data rows. The translator is not changed.
- The layout comes from the source's sketch: MDL sketch lines (`10,…` =
  variable with x,y,w,h; `11,…` valves; `12,…` clouds/comments; `1,…` arrows
  with from/to ids), XMILE `<views>` (`<stock x= y=>`, `<flow>` with `<pts>`,
  `<aux>`, `<connector>`). Each MDL view becomes a region of the one map
  (laid out left to right, in a grid), named after the view; a shadow variable
  (`10,…` whose name is defined in another view) is dropped (lenses replace it).
### Export

- XMILE 1.0 (`src/xmile.jl`, `export_xmile(project) -> XmileExport(xml, notes,
  names)`): from the document and the layout, never through PySD. One
  `<model>`: `sim_specs` (start, stop, dt; `time_units` from the Unitful unit,
  `yr` → "Years"; the save interval as `studio:saveat`, a vendor attribute in
  the namespace `urn:pysdstudio:xmile:1`), `dimensions` (a subrange as a
  dimension of its own), `model_units`, the variables (`stock` with
  `inflow`/`outflow`/`non_negative`, `flow`, `aux` for auxiliaries,
  parameters, initial variables (`INIT(…)`) and data that aren't tables,
  `gf` for `piecewise_linear` lookups and data: `xscale` when the points are
  evenly spaced, else `xpts`), `units`, `doc` (description), `range` (both
  limits finite), arrays apply-to-all or by `<element subscript="a,b">`.
  Components are `<group>`s of `<entity>`s (XMILE modules would break the
  import: Python PySD reads one section); named components are flattened
  (`<component>_<name>`). The layout is one `stock_flow` `<view>`: stocks
  top-left + `width`/`height` (as the import's reader reads them), flows with
  `<pts>` from source to sink, auxiliaries at their centre, `<connector>`s
  from `deps` (not a stock's flows) with `angle` = chord + 2·atan(bend) (a
  link with `via` points: the arc through its middle point), the
  regions as `<group>`s; everything shifted to start at (40, 40).
- Names: the variable's `title` when it is the same name (`Teacup
  Temperature`), else its name; spaces as `_` in equations, quotes when
  needed; XMILE's own names (`time`, `dt`, …) get `_2`. Dimension and element
  names are written with spaces for `_` (Python PySD's reader turns `_` into
  spaces inside brackets).
- Expressions are translated from the parsed DSL (`xmile_expr`): operators
  with XMILE's precedence (parentheses where a reader could differ: `-(x^2)`,
  mixed AND/OR, IF inside arithmetic), comparisons and chains, `ifelse`/`?:`
  → `IF THEN ELSE`, memory operators → `SMTH1/SMTH3/SMTHN`,
  `DELAY1/DELAY3/DELAYN`, `TREND`, `DELAY` (`x(t - τ; init)`), `INIT`
  (`x(t₀)`), reductions → `SUM/PROD/VMAX/VMIN(x[d!])` (the form Python PySD
  reads; nested sums of the same kind merged), selectors → elements or the
  dimension with exactly those elements, `set(x[d = At(e_elements)], :d =>
  :e)` → `x[e]`, lookups called as functions. `Δt` and `t₀` are written as
  their values (Python PySD doesn't read `DT`/`STARTTIME`).
- What can't be written throws `XmileUnsupported` inside; the variable is
  written with a placeholder (`0`, a flat `gf`) after an XML comment with the
  DSL text, and gets a warning note `{severity, message, variable}`. Notes of
  severity `info` say how something was written another way (a rate → a flow
  `<stock>_net_flow`, initial values by element → an `aux` `<stock>_initial`).
- Route `POST /api/project/xmile` (§5); UI `shell/XmileDialog.tsx`; MCP
  `export_xmile`. Round trip (export → Python PySD's import → run → same
  results) in `test/test_xmile.jl` and `test/xmile_corpus.jl` (the table in
  [the corpus page](corpus.md)).

## 3. The document (JSON)

The canonical type definitions are `ui/src/doc/types.ts`. Julia builds the
same JSON (Dict/JSON3). Names below are exact.

### 3.1 Project

```ts
interface Project {
  format: "pysdstudio/1";
  name: string;                 // model object name, valid Julia identifier
  path: string | null;          // folder on disk, null until saved
  doc: ModelDoc;
  layout: Layout;
  version: number;              // incremented by every operation
  dirty: boolean;               // unsaved changes
  backend?: "julia" | "python" | "mtk"; // "python": translated by Python PySD, "mtk": by its ModelingToolkit backend, both read-only (§8); absent = "julia"
  python?: { file: string; source: string | null; pysdVersion: string | null; notes: string[] };
                                // a Python model: its .py, the .mdl/XMILE next to it (or null), PySD's version, reader notes
  conversion?: { from: "source" | "python"; file: string; variables: number; attention: string[]; notes?: string[] };
                                // only in the answer to convert (§8): how it was converted, the variables left to finish
}
```

### 3.2 ModelDoc

```ts
interface ModelDoc {
  time: TimeSettings;
  numerics: "julia" | "python";      // Model(...; numerics), default "julia"
  dimensions: Dimension[];
  units: CustomUnit[];
  inputs: Input[];                   // Excel sheets
  components: Component[];           // equation sets; first one may be unnamed
  variables: Variable[];
  code: CodeBlock[];                 // verbatim Julia
  // as written, when it isn't what the editor writes (§2: a model written by hand)
  headers?: Record<string, string>;  // each file's header comment, by file ("": the file had none)
  mainHeader?: string;               // the main file's
  modelComment?: string;             // the comment above `name = Model(…)`
  modelSource?: { text: string; written: string };   // the Model(…) call as written, and as the editor wrote it then
  includeOrder?: string[];           // the files, in the order the main file included them
}

interface TimeSettings {
  start: number | string;            // number, or a variable name (changing setting)
  stop: number | string;
  dt: number | string;
  saveat: number | string;
  unit: string;                      // Unitful string: "yr", "minute", "wk"
}

interface Dimension {
  name: string;                      // Julia name of the Dim constant
  elements: string[];                // element symbols without ':'
  subrangeOf?: string;               // a subset: its parent dimension
  description?: string;
  comment?: string;                  // the comment above it in dims.jl
}

interface CustomUnit { symbol: string; name: string; definition: string } // @unit line, verbatim parts

interface Input { name: string; file: string; sheet: string }   // inputs = (; name = excel(file, sheet))

interface Component {
  id: string;                        // the Julia variable holding the set (e.g. "climate_view")
  name: string | null;               // @equations name → namespaced component (prefix "name.")
  title?: string;                    // @equations title = "…"
  group?: string;                    // @equations group = "Climate" or "Energy/Availability": module path (§3.4)
  metadata: Record<string, Json>;    // other set metadata
  file?: string;                     // file it lives in (relative), default "<id>.jl"
  comment?: string;                  // the comment above `id = @equations …`
  equationOrder?: string[];          // its equations' keys, in the order they were written
}

type VarKind =
  | "stock"        // ∂t(x) ~ …
  | "flow"         // auxiliary that is an inflow/outflow term of a stock's rate
  | "auxiliary"    // x(t) ~ …
  | "initial"      // variable without (t): computed once at the start
  | "parameter"    // @parameters: number/array/expression value
  | "lookup"       // parameter = piecewise_linear(...) or lookup(sheet, …)
  | "data";        // parameter = data(...) (a series in time)

interface Variable {
  id: string;                        // unique: "name" or "component.name" for named components
  name: string;                      // Julia identifier
  component: string;                 // Component.id
  kind: VarKind;
  dims: string[];                    // dimension names, in order
  unit: string;                      // Unitful string without u"…": "°F/minute"; "" = NoUnits
  title?: string;
  description?: string;
  limits?: [number | null, number | null] | [number | null, number | null, number];   // null = ±Inf
  nonnegative?: boolean;
  input?: boolean;                   // component input
  output?: boolean;                  // component output
  inputDefault?: string;             // an input's default expression (`x(t) = 4`)
  extra?: Record<string, Json>;      // other metadata, kept

  // equations: Julia expressions as text, exactly as the DSL writes them
  equation?: string;                 // rhs of `x ~ …` (auxiliary/flow/initial)
  value?: string;                    // parameter value / lookup / data expression
  rate?: string;                     // stock: rhs of ∂t(x) ~ …, used only when inflows/outflows are empty
  inflows?: string[];                // stock: ids of flows added in its rate
  outflows?: string[];               // stock: ids of flows subtracted
  initialValue?: string;             // stock: x(t₀) ~ …
  parts?: Part[];                    // partial equations over dimension subsets

  // what is written above its declaration and above each of its equations (by key: "x" its
  // equation or rate, "x(t₀)", "x[selector]"; a connection: the variable's id). Comment lines,
  // a blank line as an empty line; blank lines alone as that many newlines. Absent: the editor's
  // spacing (a blank line above a component's first equation, none elsewhere)
  comment?: string;
  equationComments?: Record<string, string>;

  // filled by the engine, read-only for clients
  deps?: string[];                   // ids this variable's expressions use
  diagnostics?: Diagnostic[];
  source?: { text: Json; written: Json };   // its declaration's and equations' text as written, and the editor's then
}

interface Part { selector: string; equation: string }   // `x[region = At(:north)] ~ eq` → selector "region = At(:north)"

interface CodeBlock { id: string; file: string; source: string }

interface Diagnostic { severity: "error" | "warning" | "info"; message: string; source: "parse" | "build" | "units" | "run" }
```

Rules:
- `limits` uses `null` for an infinite bound: `[0, null]` ↔ `(0, Inf)`.
- A stock's rate is written `∂t(x) ~ f1 + f2 - f3` when `inflows/outflows`
  are set; when the rate read from the file isn't a sum/difference of plain
  variable names, the stock keeps `rate` and has no flows (drawn with a rate
  arrow, still a valid stock). Reading classifies the variables that appear as
  plain `+`/`-` terms as `flow`.
- Operators with memory (smooth, delay, trend, `x(t - τ; init)`,
  `sample_if_true`, random…) stay inside expressions. The engine reports them
  per variable in `extra.operators` (e.g. `["smooth"]`) so the UI can badge them.
- Expression text is Julia: `ifelse(c, a, b)`, `x(t₀)`, `sum_over(x, region)`.

### 3.3 Layout (`<name>.studio.json`)

```ts
interface Layout {
  format: "pysdstudio-layout/1";
  nodes: Record<string, NodeLayout>;       // key = Variable.id
  flows: Record<string, FlowLayout>;       // key = flow Variable.id: the pipe
  clouds: Record<string, Point>;           // key = "<flowId>:source" | "<flowId>:sink"
  regions: Record<string, Region>;         // key = Component.id (or "view:<name>" for imported views)
  links: Record<string, LinkLayout>;       // key = "<fromId>-><toId>": curvature of an info arrow
  lenses: Lens[];
  stories: Story[];
  subranges?: Record<string, string | null>; // dimension → parent, or null: only where the elements
                                             // alone would say otherwise (the engine's; not sent to the UI)
}
interface Point { x: number; y: number }
interface NodeLayout extends Point { w?: number; h?: number; region?: string; labelPos?: "top"|"bottom"|"left"|"right"|"center" }
interface FlowLayout { points: Point[] }   // pipe polyline (valve at the middle); ends attach to stocks/clouds
interface LinkLayout { bend: number; via?: Via[] }  // bend -1..1; via: points it passes through, in order
interface Via { t: number; n: number }     // relative to the link's ends: t along the line from the source's
                                           // centre to the target's (0..1), n to its left, both in that
                                           // line's lengths; the link is a smooth curve through them
interface Region extends Point { w: number; h: number; title: string; collapsed?: boolean; color?: string; parent?: string }
```

### 3.4 Modules: the map's hierarchy

Large models are organised in modules and submodules (an .mdl model's views,
split with a separator: "CLIMATE-Carbon cycle"). The hierarchy is metadata,
never a namespace: all the sets of an unnamed model share one namespace.

- A component's `group` is its module path, `/`-separated display names
  ("Climate", "Energy/Availability"). DSL: `@equations title = "Carbon cycle"
  group = "Climate" begin … end` (PySD.jl keeps any set metadata).
- Files: a component with a group is saved under one folder per path segment,
  snake_case: `climate/carbon_cycle.jl`, `energy/availability/coal.jl`
  (`Component.file` holds the relative path). Without a group: top level.
- Layout: each module path gets a region keyed `"group:<path>"`
  (`"group:Climate"`, `"group:Energy/Availability"` with `parent:
  "group:Energy"`). A component region inside a module has `parent:
  "group:<its path>"`. Module regions enclose their children.
- Import: when the translator writes `group`, it's used. Otherwise, if most
  component titles share a module prefix before a separator (`-`, `:`, `.`),
  the import sets `group` = prefix (case kept as in the first, Title-cased if
  ALL CAPS) and `title` = the rest. The Components panel offers the same as
  an action ("Group by title prefix").
- Semantic zoom has one level per depth: far = top modules as cards with
  aggregated links between modules (one per pair, as thick as its count),
  then submodules, then variables; at intermediate zoom the links between
  regions are bundled, one thick link per pair of modules or regions. A tree
  navigator lists modules → submodules → components and flies to them.
  Regions and modules are arranged by their links (layered or packed: see
  [Automatic layout](layout.md#The-module-overview)).
- Real components (named sets with input/output variables) are drawn as
  regions with ports on their edge (inputs left, outputs right); their
  connections are links between ports.

### 3.5 Model fragments (copy and paste)

Copy puts a **fragment** on the clipboard, as JSON text; the `paste`
operation (§4) adds one to a model. The same JSON travels between browser
tabs, between models and through the MCP tools.

```ts
interface Fragment {
  format: "pysdstudio-fragment/1";
  model?: string;                 // the model copied from (information only)
  variables: Variable[];          // source ids and components; no deps/diagnostics;
                                  //   a stock lists only the flows copied with it
  components: Component[];        // components copied whole (a selected region): pasted as new components
  dimensions: Dimension[];        // every dimension the variables use, subrange parents first
  units: CustomUnit[];            // custom units the variables' units name
  layout: { nodes; flows; clouds; links; regions };   // keyed by source ids (as Layout)
}
```

- Building one (`fragment(project, ids)` in the engine, `buildFragment` in
  `ui/src/canvas/clipboard.ts`, the same rules): `ids` are variable ids and
  `"region:<key>"` (a component region is copied as a component with all its
  variables, a view region as its variables). A flow whose stock is not
  copied gets a cloud where that stock was (`layout.clouds`); links are kept
  when both ends are copied. The UI builds fragments itself because a
  keyboard copy has to fill the clipboard synchronously, inside the `copy`
  event.
- **Pasting is model logic, so it is an engine operation** (`paste`, §4):
  the UI, the MCP server and any other client get the same renaming,
  reference rewriting and checks, in one undoable batch. The rules:
  - names: a name taken in the target namespace (the variables of a named
    component, or of all unnamed ones, plus dimension and input names) gets
    the first free `<base>_<n>` (`population` → `population_2`,
    `population_2` → `population_3`); names that are free stay. New
    components get a free id, name and title ("Teacup" → "Teacup 2") and no
    `file` (the default one).
  - references inside the fragment follow the renames (plain names within a
    source namespace; dotted `comp.x` wherever a named component's variable
    got a new id). References to names outside the fragment are kept; those
    the target doesn't have are reported (and get the usual parse warning).
  - dimensions and custom units missing in the target are added; one that
    exists with other elements (another definition) is kept and reported. A
    variable whose dimension is neither in the fragment nor in the target
    makes the paste fail (400), changing nothing.
  - stocks keep only flows pasted with them (reported); layout: the
    fragment's centre (of its nodes) lands on `at`, everything moved by the
    same offset (default +40, +40); nodes take `region` when given.
- The UI aims a paste at the pointer (keyboard), the centre of the view
  (toolbar) or a clicked spot (menus), steps 30 px right and down for each
  repeat at the same spot, targets the component under that point, and
  selects what was pasted. Clipboard: Ctrl+C/X/V use the browser's
  `copy`/`cut`/`paste` events (they work over plain http); buttons use the
  Clipboard API, falling back to `execCommand("copy")` and to a copy the
  app keeps in `localStorage` (shared by the tabs of one origin).

## 4. Operations

Every change is one operation, or a batch applied atomically
(`POST /api/ops {ops: Op[], baseVersion}`). The engine validates, applies,
recomputes `deps`/diagnostics of what changed, bumps `version`, pushes undo,
and emits `{type:"ops", ops, version, by, patch}` on the event stream.
`patch` (type `Patch` in `ui/src/doc/types.ts`) holds the new state of every
entity the batch touched, keyed by id/name, `null` for deleted, so clients
merge it and never re-implement operations (a rename patches every variable
whose expressions changed). Undo/redo emit an `ops` event with the inverse
patch. `by` is the client id sent in header `X-Client` ("ui-<random>",
"mcp"), so a client can tell its own edits.

```ts
type Op =
  | { op: "addVariable"; variable: Variable; layout?: NodeLayout }
  | { op: "updateVariable"; id: string; set: Partial<Variable> }       // any field but id/deps
  | { op: "deleteVariable"; id: string }                               // also removes it from inflows/outflows
  | { op: "renameVariable"; id: string; newName: string }              // rewrites every expression that uses it
  | { op: "connectFlow"; stock: string; flow: string; direction: "in" | "out" }
  | { op: "disconnectFlow"; stock: string; flow: string }
  | { op: "addComponent"; component: Component; region?: Region }
  | { op: "updateComponent"; id: string; set: Partial<Component> }
  | { op: "deleteComponent"; id: string; moveVariablesTo?: string }
  | { op: "moveToComponent"; ids: string[]; component: string }
  | { op: "setDimension"; dimension: Dimension }                       // add or replace
  | { op: "deleteDimension"; name: string }
  | { op: "setInput"; input: Input } | { op: "deleteInput"; name: string }
  | { op: "setUnit"; unit: CustomUnit } | { op: "deleteUnit"; symbol: string }
  | { op: "setTime"; time: Partial<TimeSettings> }
  | { op: "setNumerics"; numerics: "julia" | "python" }
  | { op: "setCode"; block: CodeBlock } | { op: "deleteCode"; id: string }
  | { op: "layout"; set: Partial<Layout>; auto?: boolean }             // merge: nodes/flows/clouds/regions/links by key; null deletes a key
  | { op: "setLenses"; lenses: Lens[] } | { op: "setStories"; stories: Story[] }
  | { op: "groupByTitlePrefix"; seps?: string[] }                     // §3.4: group = title prefix (default seps "-", ":", ".")
  | { op: "paste"; fragment: Fragment; component?: string; region?: string; at?: Point };   // §3.5
```

An operation may answer something: the `/api/ops` answer then has
`results`, one entry per operation (`null` for most). `paste` answers
`{ids, components, renamed, notes}`: the new variable ids (fragment order),
the new component ids, source id → new id for the variables that got
another id, and notes `{severity: "warning"|"info", message}` (names not in
the model, dimensions or units kept, flows left out).

In `updateVariable.set` and `updateComponent.set`, a field set to `null`
removes that optional field (limits, title, description, nonnegative, input,
output, inputDefault, parts, rate, …): JSON can't carry `undefined`.
After `POST /api/project/save` the engine bumps `version` and emits an `ops`
event with no ops whose patch is `{dirty: false, path, name}`, so every client
sees the saved state, the folder and (Save as a new name) the new model name.

Layout operations are not pushed on undo separately from the edit that made
them when sent in the same batch. Pure moves (`layout` alone) are undoable.

**Automatic layout is not an edit.** When a client places nodes that have no
position (a model opened without a layout file, variables an MCP tool added),
it sends `{op: "layout", auto: true, set}`. A batch made only of such
operations bumps the version and emits its patch (without `dirty`), but keeps
the project's `dirty` flag as it was and touches neither undo nor redo. So
opening a model leaves it clean, undo never "un-places" nodes, and a redo
survives a placement. Undoing an edit older than a placement may drop those
positions; the client then places the nodes again. Clients merge a patch
without `dirty` keeping their current flag.

## 5. Engine HTTP API

Server on `127.0.0.1:<port>` (default 8765, `studio(; port)`). Every `/api`
request needs header `Authorization: Bearer <token>` (random token per start,
printed, put in the URL the launcher opens as `#token=…`, written to
`~/.pysdstudio/server.json` `{url, token, pid}` so the MCP server finds it).
`/api/events` and every path ending in `/export` (`/api/runs/:id/export`,
`/api/project/export`) also accept `?token=` (EventSource and download links
can't send headers). JSON in and out. Errors: `{error: string, details?: any}` with 4xx/5xx.

| Method, path | Body | Answer |
|---|---|---|
| GET `/api/health` | | `{ok, version, pysd}` |
| GET `/api/project` | | `Project` |
| POST `/api/project/new` | `{name}` | `Project` |
| POST `/api/project/open` | `{path}` (folder or main .jl, a Python PySD `.py` or a ModelingToolkit `.jl`: §8) | `Project` |
| POST `/api/project/import` | `{path, into?}` (.mdl/.xmile/.stmx; folder to write) | `Project` |
| POST `/api/project/convert` | | `Project` with `conversion` (a Python model → PySD.jl, from its source file or its code, §8) |
| POST `/api/project/save` | `{path?, name?}` (`name`: Save as a new model name) | `{path, name, files: string[]}` |
| GET `/api/project/code` | | `{files: {[relpath]: string}}` (what save would write) |
| POST `/api/ops` | `{ops, baseVersion?}` | `{version, applied: Op[], patch, results?}` (§4) |
| POST `/api/fragment` | `{ids}` (variable ids, `"region:<key>"`) | `Fragment` (§3.5) |
| POST `/api/undo`, `/api/redo` | | `{version}` |
| GET `/api/events` | | SSE: `ops`, `project` (project replaced: `{version, name, path, by}`), `diagnostics`, `run` |
| POST `/api/check` | `{units?: boolean}` | `{ok, diagnostics: {[id]: Diagnostic[]}, global: Diagnostic[]}` (builds the Model) |
| POST `/api/expr/deps` | `{expr, component?}` | `{deps: string[], unknown: string[], error?}` |
| GET `/api/functions` | | `[{name, signature, doc, aka?, category}]` (`aka`: the name in other SD tools, e.g. "IF THEN ELSE") for autocompletion |
| POST `/api/runs` | `{name?, params?: {[id]: number \| number[]}, inputs?: {[name]: {file, sheet}}, time?: Partial<TimeSettings>}` | `{id}` (async; `run` events: queued/running/done/error/cancelled, and while running how far it has got) |
| GET `/api/runs` | | `[{id, name, status, createdAt, params, error?, seconds?, times?, elements?, startedAt?, phase?, progress?, at?, cancelling?}]` (done: saved times, values per time; running: `phase` building/starting/stepping, PySD.jl models only, `progress` 0–1 and `at` the time reached while stepping) |
| GET `/api/runs/:id` | | run record + `{variables: [{id, dims, elements}]}` |
| POST `/api/runs/:id/series` | `{ids: string[]}` | `{time: number[], series: {[id]: {[elementLabel]: number[]}}}` (scalar: key `""`) |
| POST `/api/runs/:id/cancel` | | `{status}`: `"cancelled"` (a queued run) or `"running"` (it stops at its next progress call, a PySD.jl model; a Python or ModelingToolkit model's run ends and its results are dropped); 409 if it has ended |
| DELETE `/api/runs/:id` | | `{ok}` (emits a `run` event with status `"deleted"`; a running run stops as when cancelled) |
| GET `/api/runs/:id/export?format=csv\|xlsx&layout=wide\|long` | | file; CSV `wide` (default: a column per element) or `long` (`variable, element, <one column per dimension>, time, value`) |
| GET `/api/fs/list?path=` | | `{path, parent, entries: [{name, dir}]}` (the file dialogs; any readable folder, `parent` null at a root; 403 if it can't be read) |
| GET `/api/files/info` | | `{workspace, limit, extensions}` (where uploads go, the largest file in bytes, the types taken) |
| POST `/api/files/upload?name=&batch=&into=` | the file's bytes | `{batch, folder, files, skipped}` (`name`: relative path, folders allowed; `batch`: an earlier answer's, to add to that upload; `into=project`: a data file into the open project's folder, when it is in the workspace) |
| POST `/api/files/open` | `{batch, file?}` | `Project` (opens or imports what the upload holds; 400 with `details: string[]` when there are several to choose from) |
| GET `/api/project/export` | | the project as a `.zip`: DSL files, `.studio.json`, data files next to it and those its code names |
| POST `/api/project/xmile` | `{save?: boolean, path?: string}` | `{name, xmile?, file?, notes: {severity, message, variable?}[], warnings}`: the XMILE file's text, or written (`save`: `<folder>/<name>.xmile`, 409 without a folder; `path`: a file or folder); 409 for a Python model (§2 "Export") |

Builds are cached by a hash of the generated code; a run rebuilds only when
the model changed.

**Following the project.** `new`, `open` and `import` replace the project and
emit a light `project` event `{version, name, path, by}`, never the project
itself (a large model is megabytes of JSON, too much for one SSE message on a
tablet or behind a proxy). `version` never goes backwards while the server
runs: a replaced project's version continues from the previous one. Another
model (a new one, or a different path or name) also deletes the runs of the
previous one, each with a `run` event of status `"deleted"`, and numbers runs
from 1 again; opening the same project again keeps them. So a client:

- on a `project` event whose `version` is newer than the project it holds,
  fetches it with `GET /api/project` (its own open/new/import already has it
  from the answer, at that same version);
- on an `ops` event that skips a version, fetches the project too;
- after its event stream reconnects (EventSource retries by itself; a client
  makes a new one when the browser gives up), fetches the project and the runs,
  since events may have been lost meanwhile.

**Uploads and downloads** (`src/files.jl`, UI `shell/transfer.ts`,
`shell/TransferDialog.tsx`), for a browser on another machine than the
engine. Uploads go into a workspace folder per server (`studio(; workspace,
upload_limit)`, default `~/.pysdstudio/uploads`, 100 MiB a file), one folder
per upload ("batch", 16 hex digits the engine makes); the UI sends the
files of one upload one request each, then `files/open`. The checks: the
token (header only, never `?token=`); size (413); type by extension (415:
model, data, `.jl`, `.toml`, `.studio.json`, `.zip`); names split into parts
that can't be absolute, a drive, `.`/`..` or hold control or reserved
characters (400); every folder on the way is resolved and must stay inside
the upload's folder, and links are never written through. A `.zip` is
checked whole before anything is written: one unsafe entry (zip slip)
refuses it, more than 5000 entries or more than 4 times the limit unpacked
(a zip bomb) too; hidden files, `__MACOSX/`, nested archives and other
types are skipped and reported. A refused upload removes the folder it
created. `files/open` imports the one model file (into `.import/<name>/`
of the upload, hidden from the next look) or opens the shallowest project
folder (a `.studio.json`, else a `.jl` calling `Model`). HTTP.jl reads a
request's body before the handler sees it, so the size limit guards the
disk, not memory. The project `.zip` is generated from the document (as a
save would write it) plus the data files of its folder; data named above
the folder (`../inputs.xlsx`) moves the project down in the archive so the
relative paths still hold.

**Saving under a new name.** `save` with `name` renames the model: the project
`name`, the main file `<name>.jl`, the `<name> = Model(…)` object and the
layout `<name>.studio.json`. The name must be a Julia identifier not used by a
component, variable, dimension or input of the model (400 otherwise). Saving
under a new name into the project's own folder removes the old main file and
layout there, so the folder keeps one model.

## 6. UI

- **One map:** one infinite canvas. Each component is a region. Semantic zoom:
  below a zoom threshold a region collapses to a box showing its name, stock
  count and aggregated links to other regions ("12 →"); above it, its
  variables show. A variable used by another region is drawn there as a
  faded *ghost* only inside lenses or when hovered, never stored.
- **Notation:** stocks = rectangles, flows = double-line pipes with a valve
  and the flow name, clouds at open ends, auxiliaries = names (with a small
  circle), parameters = names with a diamond/underline, lookups = names with a
  small chart icon, data = clock icon, initial = name with "t₀" badge;
  info links = thin curved arrows. Arrays show a stacked shadow and dims tag.
  Memory operators show a badge (smooth/delay/…). Diagnostics: red outline.
- **Lenses** (`Lens`): a query drawn with its own automatic layout (two-phase, see [Automatic layout](layout.md)) in a
  panel over the map, without touching map positions; everything stays
  editable.

  ```ts
  type LensQuery =
    | { kind: "neighbourhood"; of: string; up: number; down: number }   // causes/uses
    | { kind: "loop"; ids: string[] }                                    // one feedback loop
    | { kind: "path"; from: string; to: string }
    | { kind: "filter"; components?: string[]; kinds?: VarKind[]; unit?: string; text?: string; dims?: string[] };
  interface Lens { id: string; name: string; query: LensQuery }
  interface Story { id: string; name: string; steps: { lens?: string; camera?: {x:number;y:number;zoom:number}; note?: string }[] }
  ```
- **Panels:** inspector (all Variable fields; equation editor = CodeMirror 6
  with Julia highlighting, autocompletion of variable ids, functions and
  units, live `deps` check); dimensions editor; inputs (Excel) editor; units;
  time settings; components; code blocks; lookup editor (draggable points);
  diagnostics list; DSL code view (read-only `GET /api/project/code`, synced).
- **Results:** run button, runs list, plots (uPlot) of chosen variables and
  elements, compare runs, sliders from `limits` for parameters, CSV/XLSX
  export. Planned: hover a node → sparkline of the last run (not built yet).
- Keyboard: S stock, F flow, A auxiliary, P parameter, K lookup, I initial,
  D data, L link, R region, Del, Ctrl+Z/Y, Ctrl+C/X/V/D (copy, cut, paste,
  duplicate: §3.5),
  Ctrl+S, / search, Ctrl+Enter run (in the equation editor or a field: commit,
  then run; `startRun` waits for operations in flight).
  Ctrl+S works everywhere, also while typing; the other keys are left to text
  fields while typing. A modal dialog (`aria-modal="true"`: the file dialogs)
  blocks all but Ctrl+S (Ctrl+Enter too); a non-modal window (the lens window)
  gets every key, with the map's meaning, except that Delete and Ctrl+D do
  nothing from its header, sidebar and footer (buttons, lists), as in the side
  panel.
- Unsaved changes: the browser warns before leaving the page; autosave is
  opt-in (off by default, remembered by the browser), saves 10 s after the last
  change, and never writes a project that has no folder yet.
- Map focus mode (Ctrl+Shift+F) hides the side and results panels; the side
  panel collapses on its own and resizes from its left edge; a Full screen
  button uses the Fullscreen API. Hidden panels don't reopen on selection.
- Touch screens (`pointer: coarse`): toolbar buttons show a short label under
  the icon and are at least 44 px; in the file dialog one tap opens a folder or
  a file.

## 7. MCP server (`mcp/`)

stdio server, reads `~/.pysdstudio/server.json` (or `PYSDSTUDIO_URL` +
`PYSDSTUDIO_TOKEN`). Tools map onto the API; edits go through `/api/ops` so
they are live and undoable:

- read: `get_model` (summary: components, variables with kind/unit/equation),
  `get_variable`, `list_dimensions`, `get_code`, `check_model`, `list_runs`,
  `get_results` (ids, optional elements, downsampled), `list_functions`
- edit: `add_stock`, `add_flow` (with from/to stock or cloud), `add_variable`
  (auxiliary/parameter/lookup/initial/data), `update_variable`,
  `rename_variable`, `delete_variable`, `connect_flow`, `add_component`,
  `set_dimension`, `set_time`, `set_input`, `apply_ops` (raw batch), `undo`
- copy: `copy_variables` (`/api/fragment`: the fragment as JSON text),
  `paste_fragment` (the `paste` op; reports renames and notes),
  `duplicate_variables` (both, in the open model)
- project: `new_model`, `open_model` (also a Python PySD `.py`, read-only),
  `import_model`, `save_model`, `convert_model` (a Python model → PySD.jl),
  `export_xmile` (written next to the project, at `path`, or the text);
  on a Python model the edit tools refuse with the way out (§8)
- run: `run_model` (waits, returns summary: final values, min/max of key vars)
- layout: new variables without a position are auto-placed by the UI (a new
  region with the two-phase layout, a variable in a drawn region next to its
  neighbours, nothing else moving; [Automatic layout](layout.md)), so tools
  don't need coordinates.

## 8. Releases

- **R1 (demo end of 2026, release January):** everything above.
- **R1, after the demo: Python PySD models.** Built (`src/pymodel.jl`,
  `src/python/pysd_model.py`); described in "Python PySD models" below.
- **R1.x: Python → DSL converter.** Built (`src/python/py2dsl.py`); described
  in "Python → DSL converter" below. Coverage over PySD's test models in
  [Corpus round trip](corpus.md) (last section).
- **R1, layout:** overlap removal for imported sketches (minimum movement,
  the author's layout kept); a two-step automatic layout for models without a
  sketch (layered stock-and-flow chains, then constrained stress placement of
  auxiliaries around them); incremental placement of new variables next to
  their neighbours (nothing else moves); Auto layout of the whole map, a
  region or the selection on request (undoable). Done: see
  [Automatic layout](layout.md) for the method and its measured quality.
- **R2:** sensitivity (one at a time, ForwardDiff derivatives, many runs,
  Morris/Sobol via GlobalSensitivity.jl), NaN-derivative finder, Monte Carlo
  (Measurements). XMILE export: done (§2 "Export").
- **R2, spatial models:** a map lens for models with region or cell
  dimensions (PySD.jl's spatial support): a subscripted variable drawn as
  coloured regions or a raster at the time cursor, a tap on a place plots its
  series; the diagram itself is unchanged (`forest[cell]` stays one tank).
- **R2, agents (Agents.jl):** an agent population as a block on the map with
  ports, like a module's: inputs it reads from the system dynamics part,
  aggregates it gives back; links drawn as usual. Inside: the agent type's
  properties as a table and its step rules as Julia code (the code editor,
  MCP tools for both). Coupled runs through PySD.jl's stepping interface
  (`init`/`step!`, CommonSolve); agents drawn in their space (grid, map,
  network) in a space lens that follows the time cursor, the map lens when
  they live on the model's cells; aggregates and several seeds in the results
  panel. The agent model stays a plain Agents.jl file.
- **R2, layout:** the module overview laid out by dependencies (layered, or
  rectangle packing), bundled links between modules at intermediate zoom;
  loop lenses drawn as a circle with the loop's polarity in the middle.
  Done: see [Automatic layout](layout.md#The-module-overview).
- **R3:** feedback loops (loop dominance/LTM; detection, polarity and the
  circular loop lens are built, see R2 layout), graph analysis
  (centrality, cycles), calibration to data, Tauri desktop shell.
- **R3, state charts for agents:** agent behaviour drawn as states and
  transitions (rates, conditions, timeouts on the arrows), generating the
  Agents.jl step rules; the code stays editable.

### Python PySD models

A `.py` model translated by Python PySD opens read-only: the Project has
`backend: "python"` and `python: {file, source, pysdVersion, notes}`
(§3.1).

- **Reading.** `POST /api/project/open` with a `.py` path runs the helper
  `src/python/pysd_model.py structure <file>` (Python's `ast`, standard
  library only: PySD needn't be installed, and the model is never run). It
  reads every `@component.add(...)` function (name, units, limits,
  subscripts, comp_type/comp_subtype, depends_on/other_deps, docstring, the
  returned expression), the module-level objects (`Integ`, `Smooth`,
  `Delay*`, `Trend`, `SampleIfTrue`, `Forecast`, `Initial`,
  `HardcodedLookups`, `Ext*`), `_subscript_dict` (or
  `_subscripts_<name>.json`), `_control_vars`, and the module files of
  `modules_<name>/_modules.json`. The engine maps it onto the same document:
  Integ → `stock` (`initialValue`; `inflows`/`outflows` when the rate is a
  plain sum/difference of auxiliaries of its component, which become
  `flow`s, else `rate`), Initial → `initial`, Constant → `parameter`,
  Lookup → `lookup` (`piecewise_linear(x => y, …)` for plain lists), Data
  → `data`, other statefuls → `auxiliary` with `extra.operators`,
  Auxiliary → `auxiliary`. Ids and names are PySD's Python identifiers,
  `title` the original name, `deps` from `depends_on` (through
  `other_deps` for statefuls), `extra.python` = `{type, subtype, object}`.
  Expressions are Python, made readable (`x()` → `x`, `__data["time"]()`
  → `time`, `xr.DataArray(v, coords, dims)` → `v`). Subscript ranges become
  dimensions with Julia-friendly names (`description` = the original name;
  `subrangeOf` when another range holds all the elements); element labels
  stay as written. Modules: one component per leaf module (id
  `<path>_view`, `title` the leaf, `group` the parents, `file` its `.py`),
  plus one for the main file when it defines variables. Time: start, stop,
  dt and saveat from `_control_vars` (saveat `time_step()` → dt), unit
  from the time step's units. `doc.numerics = "python"`.
- **Layout.** `<name>.studio.json` next to the `.py` when it is there;
  else, when the source `.mdl`/XMILE (same name, next to it) is there,
  `layout_from_source` of that file; else none (the UI places it).
- **Read-only.** `apply_ops!` refuses (409) any batch holding an operation
  other than `layout`, `setLenses`, `setStories`; `/api/fragment` refuses
  (Python equations must not travel into Julia models); `save` writes only
  the layout file next to the `.py` (409 for another folder or name);
  `/api/project/code` answers the `.py` files; `/api/check` answers ok with
  an info diagnostic (it doesn't build). The UI: a banner under the toolbar
  (what it is, Convert or why not), drawing tools, Save as, Cut, Copy,
  Paste and Duplicate disabled, the side panel's controls disabled except
  navigation (`panels/readOnlyFields.ts`), every equation editor read-only
  and without the name check, the store refusing editing operations
  before they're sent.
- **Runs.** `submit_run` on a Python project queues a job that runs
  `pysd_model.py run <file> <request.json> <results.json>`: `pysd.load`,
  `model.run(params, return_columns, flatten_output = False, final_time,
  time_step, saveper, initial_condition)` (params: numbers, or the numbers
  of an array first dimension slowest, made into an `xarray.DataArray`);
  the results (time; per variable dims, element labels and values) become
  a `PyResults`, which has the methods `run_variables`, `run_series`,
  `result_elements`, `export_table` and `export_long_csv`, so series and
  exports work as for Julia runs. Run records carry `backend`
  (`"python"`/`"julia"`); Python runs are named "Run N (Python)". Excel
  `inputs` are refused (the model reads its own files).
- **Convert to PySD.jl.** `POST /api/project/convert`: `import_model` of
  `python.source` (re-checked on disk) when it is there, else
  `convert_python_code` (the Python → DSL converter below, into
  `<name>_studio/<name>_dsl/` next to the `.py`, then `read_project`, the
  Python project's layout carried over by variable id with `carry_layout`),
  then `set_project!(…; keep_runs = true)` under the Python project's name.
  The answer is the Project plus `conversion` (`from`, `file`, `variables`,
  `attention`: the ids left as placeholders, `notes`), which the UI shows in a
  notice under the toolbar (links to those variables) and MCP's
  `convert_model` in its text; the session's project doesn't keep it. Comparing:
  `set_project!` also keeps the runs when the new project has the same
  name and the other backend (opening the `.py` after its PySD.jl version
  or the other way round), so runs of both plot together (variables
  match by id; array element labels may differ).
- **Not mapped:** macros (PySD's `Macro` objects and their modules),
  `Time` and the control variables (they are the time settings);
  external objects and subscripted lookups show their call, not a table.

### ModelingToolkit models

A `.jl` model written by Python PySD's ModelingToolkit backend
(`translate_to_julia(…; backend = "mtk")`) opens as an MTK model: the Project
has `backend: "mtk"` and `mtk: {file, files, source, packages}` (§3.1).
`src/mtkmodel.jl`.

- **Which files.** `is_mtk_file`: a `.jl` that builds `@named sys =
  System(eqs, …)` and calls `mtkcompile`; `open_project` and the uploads try
  it before `read_project`. `files`: the main file and the view files it
  `include`s (`modules_<name>/…`), relative to its folder.
- **Reading.** The files are parsed (`Meta.parseall`), never run:
  `@variables x(t)` (a stock when the declaration carries
  `[irreducible = true]`), `@variables x(t)[1:N_A, …]` (its dimensions from
  the `N_A` sizes), `@parameters x = v`, `const x = v` (the code's
  constants: data read from files, folded auxiliaries of a large model;
  `parameter` with `extra.mtk.constant`, not changeable for a run), the
  equations of `eqs = Equation[…]` and `<view>_eqs = Equation[…]` (`D(x) ~
  …` → the stock's rate; `inflows`/`outflows` when it is a plain sum or
  difference of auxiliaries of its component, which become `flow`s), `u0`
  (the stocks' `initialValue`), `_dim_labels` (dimensions and element
  labels), `@register_symbolic f(…)` (lookups, with the lines that define
  them), the controls (`initial_time` …). Units and descriptions come from the
  comments the translation writes (`# units: U | description` above a
  variable), limits from `#= limits: [a, b] =#`. Equations show as Julia,
  several parts of a variable as `lhs ~ rhs` lines. Components: one for the
  main file, one per view file (`group` from its folders); a parameter or
  constant goes with the first view that uses it. Layout as for Python
  models (`<name>.studio.json`, else the `.mdl`/XMILE's sketch).
- **Editable** in its own code: see "Editing ModelingToolkit models" below.
  `/api/project/code` answers the files.
- **Runs.** `run_mtk` loads the model into a module of its own, once per
  session and version of its files (`_MTK_LOADED`; `mtkcompile` and the
  compilation can take minutes), and calls its `run_model` (`tspan`, `dt`
  from the run's time settings); parameters change on a copy of the
  module's `prob` (`remake(prob; p)`), put back after the run. Loading needs
  the packages of the file's `using` line in Studio's environment; a missing
  one is named, with the `pkg> add` to run. `mtk_results` reads every
  variable from the solution (`sol[x]`, `sol[x[i, j]]`), a constant's value
  as it is, into a `PyResults`, so series and exports work as for the other
  runs. Run records: `backend: "mtk"`, "Run N (MTK)".
- **Convert to PySD.jl.** Only from the source next to the file
  (`import_model`, as for Python models); without it, 409 with what to do.

### Editing ModelingToolkit models

A ModelingToolkit model is edited in its own code: saving changes only the
lines of what changed, so the rest of each file (hand-written code, the
translator's helpers, comments, blank lines) stays byte for byte. Nothing is
regenerated. `src/mtksource.jl`.

- **Source map.** Reading a model also records where each item is
  (`JuliaSyntax`, byte ranges per file): a variable's declaration
  (`@variables x(t) …`, an entry of `@parameters` or `@parameters begin … end`,
  `const x = v`), each of its equations in an `…eqs = Equation[…]` list (a
  comprehension `[x[i] ~ … for i in 1:N_A]...` too), its `u0` entry, the
  comment line above it (`# units: U | description`) and its `#= limits: [a,
  b] =#`; also the controls (`initial_time` …) and the end of each list, for
  new entries. The map stays in the session, not in the Project.
- **Edits are the difference.** Saving compares each variable with the
  model as read and writes only the changes, as text in place:
  - an equation, rate, value or initial value: its right-hand side, as typed
    (Julia, as the code reads: `ifelse`, `pysd_tick_time(_ticks, t)` …);
    a stock's flows: its rate, `in₁ + in₂ - out₁`;
  - unit and description: the `# units:` comment (added when there was none);
    limits: the `#= limits: =#` comment;
  - a new variable: a declaration after the last one of its kind in its
    component's file (`@variables x(t)`, `[irreducible = true]` for a stock;
    a parameter in `@parameters`), its equation at the end of that file's
    equation list, a stock's initial value in `u0`;
  - a deleted variable: its declaration, equations, `u0` entry and comments;
  - a rename: every use of the name in every file (identifier tokens, never
    text inside strings or comments);
  - the time settings: the controls.
  Several parts of a variable shown as `lhs ~ rhs` lines are written back
  part by part, by their left-hand sides.
- **What stays as the code has it, refused with a message**
  (`check_mtk_editable`, as the operations arrive): dimensions (`N_A` sizes
  and `_dim_labels`), lookups and data (registered functions), components
  (view files and their `include`s), Excel inputs, units and code blocks; a
  change of kind but between auxiliary and flow, or of dimensions; copy and
  paste. A constant's value (`const x = v`) is text like any other.
- **Checks.** No DSL checks: each expression must parse, and its names must be
  the model's (or Julia's or PySD.jl's functions) as `deps` diagnostics.
- **Runs** use the edited code without saving: the edited files are loaded
  with `include_string` under their own paths (`@__DIR__` and `include` of the
  view files see the edited text). Only parameter values changed: the loaded
  model's `prob` is reused (`remake(prob; p)`), as sliders do; anything else
  builds the system again (minutes for a large model), once per version.
- **Save as** writes all the files into another folder, edits applied; the
  layout goes in `<name>.studio.json` as before.

### Writing ModelingToolkit code (PySD.jl)

Any PySD.jl model can be written as ModelingToolkit code by PySD.jl's
`write_mtk(model, folder)`, in the layout of Python PySD's ModelingToolkit
backend, so it opens here as an MTK model and runs on its own (`julia
model.jl`); PySD.jl 0.14.11 has it. PySD.jl checks that a written model
gives the same results as the DSL model (its test models). Studio offers it
as Export → ModelingToolkit… (`src/mtkexport.jl`, route
`POST /api/project/mtk`, MCP `export_mtk`): the model is built from the
document, unsaved edits included (`build_model`, cached), and written into
`<name>_mtk/` next to the project, a given folder, or a temporary folder whose
file is returned as text (download). The DSL project stays the one edited;
the MTK folder is a product, written again on each export. What `write_mtk`
can't write is a 409 with its message; a model that doesn't build, a 422.

### Python → DSL converter

`src/python/py2dsl.py`, run as `pysd_model.py convert <model.py> <folder>`
(`python_to_dsl` in `src/pymodel.jl`): converts the code Python PySD writes
into the DSL, as PySD's Julia DSL builder writes the same model from its
source, without running it. It reads the model with `read_model` (the
helper's reader: components, objects and their `.add` parts, subscripts,
control variables, modules) and writes the same files as the builder:
`<name>.jl` (`Model(…; numerics = :python)`), `dims.jl` (a `<dim>_elements`
vector and a `Dim` per range), `inputs.jl` (the sheets), one file per module
(`equations.jl` for a model in one file; a module's set has its title and
group), `units.jl` for units Unitful and PySD.jl don't know, `names.tsv`.
Ids are PySD's Python identifiers (the DSL's reserved names get `_var`);
units are translated with the builder's `translate_units` when PySD is
installed (without it they are `NoUnits`, with a note); the report on stdout
is `{main, variables, converted, placeholders: [{id, python, reason}], notes}`.

- **Kinds.** Constants of numbers (also defined by parts) → parameters
  (`[a, b]`, `[a b; c d]`, a vector of those for more dimensions, NaN where
  no part defines); lookups (`HardcodedLookups`, with `.add` parts one per
  element) → `piecewise_linear`; `ExtConstant`/`ExtLookup`/`ExtData` →
  `constant`/`lookup`/`data` of a sheet (a cell grows to the block of the
  variable's shape), read from several places (`.add`, or narrower coords
  than the variable) → one equation per part (data through a parameter per
  part); `TabData` → `data(parents, :x)`. Everything else is a variable,
  `x(t)` when it uses time, a stateful object, data or such a variable.
- **Equations.** `Integ`/`NonNegativeInteg` → `∂t(x) ~ rate`, `x(t₀) ~ init`
  (by parts: an `x_initial` helper when the parts' initial values differ);
  `Smooth`, `Delay`, `DelayN` (`lagged_times = true` when the delay time
  changes), `DelayFixed` (`x(t - τ; init)`, a helper for an expression),
  `Trend`, `Forecast` (the builder's smooth form), `SampleIfTrue`, `Initial`
  (`x(t₀)`, a helper for an expression that changes) and `active_initial`
  inline, wherever they are in an expression; `if_then_else` → `ifelse`
  (a number as condition: `!= 0`); numpy functions, `integer`, `modulo`,
  `quantum`, `xidz`, `zidz`, `step`, `ramp`, `pulse` (and trains), `get_time_value`
  of the model's time, `np.interp` (an inline lookup: a helper parameter),
  `time()` → `t`, `time_step()` → `Δt`, `initial_time()` → `t₀`, the other
  settings their value; time settings that change → `Model(…; time = (t₀,
  :final_time), dt = …)` with their equations.
- **Arrays.** Every expression carries its dimensions (range, elements) in
  order, so the xarray code maps by name: `.loc[…]` → `x[d = At(…)]` (an
  element drops the dimension, a list or range keeps it), `.rename` → nothing
  for a sum's `!`, `set(x, :a => :b)` (or `Dim{:b}(labels)` when the labels
  change), `xr.DataArray(x.values, …)` → a relabel by position, `transpose`
  and `expand_dims` → nothing (the DSL broadcasts by name; expanded dimensions
  are remembered for VECTOR SELECT), `sum/prod/vmax/vmin(…, dim)` →
  `sum_over`…, `len` → `length(d)`, `np.arange` positions → a helper
  parameter, `invert_matrix`, the VECTOR functions and the ALLOCATE ones along
  the last dimension of their argument, as Python PySD. Parts (`value.loc[sel]
  = …`) → one equation per part; `:EXCEPT:` masks (`except_subs`, `def_subs`)
  → rectangles of the mask; a part over a subrange keeps the declared
  dimension (Python's rename to the subrange becomes a selection).
- **Placeholders.** What can't be converted (macros, the computer's clock,
  `np.random`, positional numpy arrays, lookups that don't define every
  element, a sum over a range the expression also keeps, …) is written as
  `python"<the Python code>"` on that variable (for a stock, in its rate or
  initial value only): the model opens; `with_deps` gives each placeholder an
  error diagnostic (`not converted from Python: …`), its deps are the
  variables the Python code names (the map keeps the links), and
  `build_model` refuses to build while any is left (`placeholder_ids`), with
  a message naming them. Writing the equation in Julia clears the error.

## 9. Conventions

- Julia ≥ 1.10. PySD.jl from `https://github.com/SDXorg/PySD.jl` (`[sources]`).
  Code in Julian style: dispatch, no type piracy, docstrings for exports.
- Code examples in docs: Julia (and TypeScript for the UI/MCP), never Python.
- UI: TypeScript strict, React 19, Vite, zustand store, @xyflow/react
  (React Flow) canvas, elkjs layout, CodeMirror 6, uPlot. No UI kit framework;
  plain CSS modules with CSS variables (light/dark).
- Tests: Julia `test/runtests.jl`; UI `vitest` (and Playwright end-to-end
  tests in `ui/e2e/`); MCP `vitest`. Round-trip test over `test/models`. Line
  coverage at least 85 % in every part (every engine file), checked in CI
  (`docs/src/dev/testing.md`).
- Licence MIT.
