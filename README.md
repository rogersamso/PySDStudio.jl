# PySDStudio.jl

[![Docs](https://img.shields.io/badge/docs-dev-blue.svg)](https://rogersamso.github.io/PySDStudio.jl/dev/)

PySDStudio is a stock-and-flow editor for [PySD.jl](https://github.com/SDXorg/PySD.jl)
system dynamics models. Draw stocks, flows and variables on one map, write
their equations in Julia, run the model and explore the results, all in your
browser. Models are saved as PySD.jl DSL code, so what you draw is plain Julia
you can read, diff and run without the editor. .mdl and XMILE models from other
SD tools can be imported with their diagrams.

![PySDStudio: the teacup model after a run](docs/src/assets/hero.png)

```julia
using Pkg
Pkg.develop(path = "path/to/PySD.jl")         # not registered yet
Pkg.develop(path = "path/to/PySDStudio.jl")   # then build the UI once: cd ui && npm install && npm run build
```

Start Julia with threads (`julia -t auto`; on Julia 1.11 `julia -t auto,1`),
so that runs and exports don't freeze the editor, then:

```julia
using PySDStudio
studio()                                      # opens the editor in your browser
```

## Features

- One map for the whole model: stocks, flows, auxiliaries, parameters,
  lookups and links, grouped into regions and modules, with semantic zoom
- An equation editor with completion of names, functions and units; editors
  for dimensions (arrays), lookups, units and Excel inputs
- Lenses (causes, uses, paths, filters) and stories, without moving the map
- Run, plot, compare runs, parameter sliders, the last run drawn on the map,
  CSV/XLSX export
- Import of .mdl and XMILE models with their diagram layout
- Deterministic DSL output: unchanged models save to the same bytes
- Undo/redo for every edit

**AI assistants:** an [MCP server](mcp/README.md) lets Claude or Codex build,
edit and run the model you have open, live on the map.

## Documentation

The documentation site is at https://rogersamso.github.io/PySDStudio.jl/dev/:
the [user guide](https://rogersamso.github.io/PySDStudio.jl/dev/guide/getting-started/),
the Julia API and developer notes (design, UI development). Its sources are in
[docs/src](docs/src).

**Status: early development.** The first release is planned for January 2027.

Licence: MIT. The models in `test/models` come from the
[SDXorg test-models](https://github.com/SDXorg/test-models) (MIT).
