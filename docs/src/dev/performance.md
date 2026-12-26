# Performance

How long the engine takes on each path the web interface uses, how to measure
it, and what keeps it short. The engine's own code is small next to PySD.jl's:
most of the time on a large model is PySD.jl building and compiling it (see
PySD.jl's documentation, *Performance*).

## Measuring

`benchmark/engine.jl` times every path in a fresh Julia session, the way the
interface uses it: loading the package, `studio()` up to its first answers,
then for each project opening it, its JSON, an edit (operation → patch) and
undo, checking the model, the first and a later run, results, series, the
exports and events to many clients.

```sh
julia -t auto --project=<an environment with PySDStudio, HTTP and JSON3> benchmark/engine.jl
julia -t auto --project=<…> benchmark/engine.jl path/to/model/folder …
```

Without arguments it times `test/fixtures/dsl/teacup`, a synthetic model of
2,000 names (`benchmark/synthetic.jl`, written to a temporary folder) and the
2,000-variable fixtures, flat and in modules (those don't build: their
opening, JSON, edits and checks only). Each line gives the seconds, the
memory allocated and, where it applies, a size (bytes of JSON, saved times).
`PYSDSTUDIO_BENCH_PORT` sets the server's port (default: any free one).

## Numbers

In a fresh session (`julia -t 4`, a laptop with 4 cores, Julia 1.12), seconds,
with the PySD.jl that follows 0.14.1 (faster to build and to run the first
time); in brackets before this work (PySDStudio 0.1.0-dev of 2026-12-26 with
PySD.jl 0.14.1). The synthetic model's "before" was measured in a session of
its own (its first lines then also compile what any project needs).

| path | teacup | synthetic, 2,000 names |
|:--|--:|--:|
| `using PySDStudio` | 3.0 (2.6) | |
| `studio()` → first page | 3.1 (4.9) | |
| open (first) | 0.49 (9.0) | 1.0 (9.5) |
| open (again) | 0.02 (0.02) | 0.86 (0.76) |
| HTTP open + GET /api/project | 0.28 (0.48) | 0.78 (1.2) |
| generate code | 0.14 (2.1) | 0.16 (2.1) |
| edit → patch (first) | 0.08 (1.2) | 0.01 (1.3) |
| check model (build + units) | 2.5 (22.4) | 6.3 (127) |
| first run | 1.3 (3.8) | 57 (121) |
| second run | 0.003 (0.002) | 0.13 (0.28) |
| series of every variable | 0.03 (2.1) | 0.60 (3.7) |
| export CSV (wide) | 0.02 (0.51) | 0.35 (1.1) |
| export CSV (long) | 0.001 (0.37) | 0.26 (0.80) |
| export Excel | 0.07 (5.0) | 0.32 (5.2) |

The first run of a large model is mostly PySD.jl compiling its equations;
the precompile workload makes `using PySDStudio` slower by half a second
(the code it saves is loaded) and the package's precompilation longer (about
a minute), once.

## What keeps it short

- **A precompile workload** (`src/precompile.jl`): while Julia precompiles
  the package, a session's work is done once (requests through the router,
  edits, undo and redo, generating the code, building, checking the units
  of and running a small model, run variables, series, the exports, saving
  a project and opening it again), and the code it compiles is saved with
  the package. `studio()` answers at once, and the first run of a model compiles
  only the model's own equations. The model run there is built in a module
  of the package's (`PySDStudio.WorkloadModel`), as PySD.jl's
  `@precompile_model` does, so that the package keeps the model's equations
  with the code compiled for them; its files are read as strings (a file
  `include`d while precompiling would become a dependency of the package).
- **Results without a DimArray per saved time**: series, run variables and
  the long CSV read the arrays a run saved as they are (`r.saved`), and go
  through a name's dimensions as values in a `Vector{Any}` (element labels,
  dimension names, sizes). Wrapping each array in a `DimArray`, or a loop
  over a name's tuple of dimensions, compiled again for each combination of
  dimensions (each a type of its own): seconds over the names of a large
  model.
- **CSV cells printed in place**: the exports print each number straight
  into the output (not a String per cell, millions of them for a large
  model's long CSV).
- **PySD.jl's own**: the wide CSV and Excel exports go through PySD.jl's
  Tables.jl interface, and building and running through PySD.jl, which keep
  their compile times short themselves.
- **A warm-up** at `studio()` (on a thread of its own when Julia has more
  than one) runs a tiny model, so that what the workload couldn't keep (a
  model's run machinery) is compiled before the first click.

## Guards

`test/test_runs.jl` checks that the series read from the saved arrays give
the same values and labels as `r[name]`, and runs the precompile workload as
Julia does while it precompiles the package (so that a change that breaks it
fails a test, not every user's precompilation).
