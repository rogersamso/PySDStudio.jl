# PySDStudio.jl

PySDStudio is a stock-and-flow editor for [PySD.jl](https://github.com/SDXorg/PySD.jl)
system dynamics models. You draw stocks, flows and variables on a map, write
their equations, run the model and look at the results, all in your browser.
The model is saved as PySD.jl DSL code: what you draw is plain Julia that you
can read, diff, version and run without the editor.

![PySDStudio: the teacup model after a run, with the stock filled to its current level, the flow drawn as a ribbon, the inspector on the right and the results below](assets/hero.png)

!!! note "A young project"
    PySDStudio 0.1.0, the first release, came out in January 2027. It is
    still young: its interfaces may change between 0.x releases (see the
    [news](https://github.com/rogersamso/PySDStudio.jl/blob/main/NEWS.md)).

## Quickstart

PySDStudio runs locally: a Julia package starts a small web server and opens
the editor in your browser.

```julia
using PySDStudio
studio()                          # opens the editor in your browser
studio(path = "models/teacup")    # or open a project folder directly
```

Neither PySDStudio nor PySD.jl is registered yet: install both from GitHub
(Julia 1.11 or later; no Node.js or Python needed to draw and run models):

```julia
using Pkg
Pkg.develop(url = "https://github.com/SDXorg/PySD.jl")
Pkg.add(url = "https://github.com/rogersamso/PySDStudio.jl", rev = "v0.1.0")
```

The first `studio()` downloads the ready-built editor once.
The [Getting started](guide/getting-started.md) guide walks through a first
model.

## What it does today

- **One map for the whole model.** Stocks, flows with valves and clouds,
  auxiliaries, parameters, lookups and information links, in the usual
  stock-and-flow notation. Each equation set is a region of the map; regions
  can be grouped into modules and submodules, with zoom levels that collapse
  them to labelled boxes. See [The map](guide/map.md) and
  [Modules](guide/modules.md).
- **Equations in Julia.** An equation editor with highlighting, completion of
  variable names, functions and units, Unicode input and a live check of
  unknown names; units, dimensions (arrays), lookups and Excel inputs each
  have their own editor. See [Equations](guide/equations.md).
- **Lenses and stories.** Show the causes or uses of a variable, a path or a
  filtered set of variables with their own layout, without moving anything on
  the map; chain views into a story to present a model.
- **Run and compare.** Run with one click, plot or tabulate any variables,
  compare runs, try parameter values with sliders, and see the last run on the
  map itself: stocks fill up, flows become ribbons, a time slider replays the
  run. Results export to CSV or XLSX. See
  [Running and results](guide/running.md).
- **Import .mdl and XMILE models** from other SD tools, keeping their diagram
  layout (through Python PySD's translator, PySD 3.15 or newer). See
  [Import and export](guide/import-export.md).
- **Open translated models.** A model Python PySD translated to Python opens
  read-only; one translated to ModelingToolkit with its Julia builder is
  edited in its own code. Both have their map, lenses, equations and runs,
  and a conversion to PySD.jl code. See
  [Open a Python PySD model](guide/import-export.md#Open-a-Python-PySD-model)
  and [Open a ModelingToolkit model](guide/import-export.md#Open-a-ModelingToolkit-model).
- **Plain-code models.** Saving writes the PySD.jl DSL files in a fixed order,
  so an unchanged model saves to the same bytes and git diffs stay readable.
  A model written by hand keeps its comments, blank lines, order and
  formatting: what you didn't edit is saved as you wrote it.
  Opening and saving a model gives back the same model: every model of the
  test corpus that translates round-trips exactly
  ([corpus round trip](dev/corpus.md)).
- **Undo and redo** for every edit, shared by everyone editing the model.
- **AI assistants.** An MCP server lets Claude or Codex read, build, edit and
  run the model you have open; their edits appear live on the map and can be
  undone like yours. See [AI assistants](guide/ai-assistants.md).

## Guide

- [Getting started](guide/getting-started.md)
- [The map](guide/map.md)
- [Modules](guide/modules.md)
- [Equations](guide/equations.md)
- [Running and results](guide/running.md)
- [Import and export](guide/import-export.md)
- [AI assistants](guide/ai-assistants.md)
- [Keyboard shortcuts](guide/shortcuts.md)

## For developers

- [Design](dev/design.md): the parts (Julia engine, web UI, MCP server), the
  project folder, the document, operations and the HTTP API
- [UI development](dev/ui.md): running the UI against the mock or the real
  engine, tests, building
- [Julia API](reference/api.md)

Source code: [github.com/rogersamso/PySDStudio.jl](https://github.com/rogersamso/PySDStudio.jl).
PySDStudio is MIT licensed.
