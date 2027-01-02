# News

What changes for you in each release of PySDStudio. The newest release comes first.

## Unreleased

### Added

- A run says how far it has got, on the Run button and in its row of the
  results panel: building the model, preparing its first step (where the
  first run of a large model spends most of its time, while Julia compiles
  it), then the share of the simulation time done, with a bar, and the time
  since it started. Needs PySD.jl 0.14.13.
- Cancel a run with ■, next to Run or on its row: a waiting run at once, a
  running one at its next step.
- The runs list and the variables column of the results panel can be made
  wider or narrower by dragging their edges (double-click: back to the
  default).
- **all** and **none** on each dimension of an array in the variables list
  turn all its elements on or off at once.
- Colours of your own: a `theme.toml` in `~/.pysdstudio`, or
  `studio(theme = "…")`, with a `[light]` and a `[dark]` table of colours,
  shows in the colours menu under its own name. See
  [Your own colours](https://rogersamso.github.io/PySDStudio.jl/dev/guide/themes/).
- Parameters on the map can be faded or hidden, with their arrows (the
  Parameters button above the map). A selected one is still drawn, and a
  variable's inspector lists the parameters it uses, with their values.
  **Tuck beside their users** moves each parameter close beside the variable
  that uses it.
- Arrows can pass through points of their own: select one and double-click
  it to add a point, drag the points, double-click one to remove it. The
  shape follows when the variables move. Arrows can also be bent and
  reshaped in lens views.
- A pipe's straight stretches can be moved across: select the flow and drag
  the bars on its pipe.

### Changed

- The light theme has more contrast, in every palette: a light grey map
  behind lighter modules, off-white panels with white fields, darker
  borders, grey text and links.

## 0.1.0 (January 2027)

The first release. PySDStudio is a stock-and-flow editor for
[PySD.jl](https://github.com/SDXorg/PySD.jl) models that runs in your browser,
started from Julia with `studio()`.

### Installing

- Julia 1.11 or later is all you need to draw, edit and run models. The
  ready-built editor is downloaded once, on the first `studio()`, and checked
  against the checksum recorded in the release. No Node.js, no npm.
- PySD.jl and PySDStudio are installed from GitHub until they are in Julia's
  General registry, with Unitful and DimensionalData, which every model
  loads: `studio()` warns, with the command, when they are missing. See the
  [Getting started](https://rogersamso.github.io/PySDStudio.jl/dev/guide/getting-started/)
  guide.
- Importing `.mdl` and XMILE models needs Python with PySD 3.15 or later.
- From Python, juliapkg installs Julia and both packages, and starts the editor
  as its own program (see
  [From Python](https://rogersamso.github.io/PySDStudio.jl/dev/guide/getting-started/#From-Python)).
- The MCP server for AI assistants comes with the editor; it needs Node.js 20
  or later. `PySDStudio.mcp_config()` prints how to register it with Claude
  Code, Claude Desktop or Codex.
- PySDStudio is MIT-licensed. The ready-built editor and MCP server come with
  `THIRD_PARTY_LICENSES.txt`, the licences of the open-source packages built
  into them.

### What you can do

- Draw the whole model on one map: stocks, flows with valves and clouds,
  auxiliaries, parameters, lookups and links. Each equation set is a region;
  regions group into modules and submodules, with zoom levels that fold them
  into labelled boxes.
- Write equations in Julia, with completion of names, functions and units and
  a live check of unknown names. Units, dimensions (arrays), lookups and Excel
  inputs have their own editors.
- Lenses (what drives a variable, what it drives, paths, feedback loops marked
  reinforcing or balancing, filters) and stories show parts of the model with
  their own layout, without moving the map.
- Run with one click, plot and tabulate results, compare runs, try parameter
  values with sliders, and replay the last run on the map. Export results to
  CSV or XLSX.
- Import `.mdl` and XMILE models with their diagram layout.
- Open models translated by Python PySD: its Python code (`.py`, read-only,
  run with Python PySD) or its ModelingToolkit code (`.jl`, run with the
  model's own `run_model()`), with the map, lenses and equations, and convert
  them to PySD.jl. A ModelingToolkit model is edited in its own code:
  equations, values, units, limits, new and deleted variables, renames,
  flows and the time settings are written into the `.jl` files, and every
  other line stays as it was.
- Dimensions whose elements are all elements of another one are shown as its
  subranges, except numbered ones; a subrange set or removed in the Dims tab
  is kept in the layout file.
- Export a model to XMILE 1.0 (Export → XMILE…, or the MCP tool
  `export_xmile`) for other system dynamics tools and Python PySD, with its
  diagram. What XMILE can't say is listed, and marked in the file.
- Export a model as ModelingToolkit code (Export → ModelingToolkit…, or the
  MCP tool `export_mtk`), written by PySD.jl in the layout of PySD's
  ModelingToolkit backend: a `.jl` file that runs on its own with the same
  results. Download it, or save it next to the project and open it here.
- Models are saved as plain PySD.jl code. An unchanged model saves to the same
  bytes, so project folders work well with git. A model written by hand keeps
  its comments, blank lines and order when the editor saves it.
- Work from another device (a tablet, the editor on a server): upload models
  from it, and download models and run results to it.
- Undo and redo every edit, also the edits of an AI assistant. Undoing back to
  the model as it was opened or last saved clears "unsaved changes" again.
- An optional autosave, a light and a dark theme, and a touch-friendly layout
  for tablets.

### Known limitations

- One model is open at a time in an editor.
- On Julia 1.11, opening a model prints `WARNING: using PySD.Model in module
  StudioModel conflicts with an existing identifier`. It is harmless, and
  Julia 1.12 doesn't print it.
