# PySDStudio.jl

A stock-and-flow editor for [PySD.jl](https://github.com/SDXorg/PySD.jl)
system dynamics models: draw stocks and flows, write equations, run, plot.
Models are saved as PySD.jl DSL code, so what you draw is plain Julia you can
read, diff and run without the editor. Vensim and XMILE models can be
imported. An MCP server lets Claude or Codex build and run models with you.

**Status: early development.** The design is in [docs/design.md](docs/design.md).

```julia
using PySDStudio
studio()            # opens the editor in your browser
```

Licence: MIT. The models in `test/models` come from the
[SDXorg test-models](https://github.com/SDXorg/test-models) (MIT).
