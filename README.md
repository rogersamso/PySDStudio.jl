# PySDStudio.jl

[![Docs](https://img.shields.io/badge/docs-stable-blue.svg)](https://rogersamso.github.io/PySDStudio.jl/stable/) [![Docs](https://img.shields.io/badge/docs-dev-blue.svg)](https://rogersamso.github.io/PySDStudio.jl/dev/)

PySDStudio is a stock-and-flow editor for [PySD.jl](https://github.com/SDXorg/PySD.jl)
system dynamics models. Draw stocks, flows and variables on one map, write
their equations in Julia, run the model and explore the results, all in your
browser. Models are saved as PySD.jl DSL code, so what you draw is plain Julia
you can read, diff and run without the editor. .mdl and XMILE models from other
SD tools can be imported with their diagrams.

![PySDStudio: the teacup model after a run](docs/src/assets/hero.png)

```julia
using Pkg
Pkg.add(url = "https://github.com/SDXorg/PySD.jl", rev = "v0.14.13")          # not registered yet
Pkg.add(url = "https://github.com/rogersamso/PySDStudio.jl", rev = "v0.1.0")
Pkg.add(["Unitful", "DimensionalData"])                                          # models load them
```

You need Julia 1.11 or later, nothing else: the first `studio()` downloads the
ready-built editor once. (A source checkout builds it with Node.js instead:
`cd ui && npm ci && npm run build`.) Importing .mdl/XMILE models also needs
Python PySD 3.15+; the MCP server needs Node.js 20+. See
[Getting started](https://rogersamso.github.io/PySDStudio.jl/stable/guide/getting-started/).

Start Julia with threads (`julia -t auto`; on Julia 1.11 `julia -t auto,1`),
so that runs and exports don't freeze the editor, then:

```julia
using PySDStudio
studio()                                      # opens the editor in your browser
```

From Python, juliapkg installs Julia and both packages and starts the editor:
see [From Python](https://rogersamso.github.io/PySDStudio.jl/stable/guide/getting-started/#From-Python).

## Features

- One map for the whole model: stocks, flows, auxiliaries, parameters,
  lookups and links, grouped into regions and modules, with semantic zoom
- An equation editor with completion of names, functions and units; editors
  for dimensions (arrays), lookups, units and Excel inputs
- Lenses (causes, uses, paths, filters) and stories, without moving the map
- Run, plot, compare runs, parameter sliders, the last run drawn on the map,
  CSV/XLSX export
- Import of .mdl and XMILE models with their diagram layout; export to XMILE,
  and to ModelingToolkit code (written by PySD.jl)
- Models translated by Python PySD open: its Python output read-only, its
  ModelingToolkit backend's edited in their own code; map, lenses, runs and
  conversion to PySD.jl
- Deterministic DSL output: unchanged models save to the same bytes
- Undo/redo for every edit

**AI assistants:** an [MCP server](mcp/README.md) lets Claude or Codex build,
edit and run the model you have open, live on the map.

## Documentation

The documentation site is at https://rogersamso.github.io/PySDStudio.jl/stable/ (the latest release; `/dev/` follows `main`):
the [user guide](https://rogersamso.github.io/PySDStudio.jl/stable/guide/getting-started/),
the Julia API and developer notes (design, UI development). Its sources are in
[docs/src](docs/src).

**Status:** the first release, 0.1.0, came out in January 2027; PySDStudio is
still young, and its interfaces may change between 0.x releases. See
[NEWS.md](NEWS.md).

Licence: MIT. The models in `test/models` come from the
[SDXorg test-models](https://github.com/SDXorg/test-models) (MIT).
