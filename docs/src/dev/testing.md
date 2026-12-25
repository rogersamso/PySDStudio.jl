# Tests and coverage

Every part is tested, and the tests measure how much of the code they run. A
change keeps line coverage at or above **85 %** in every part (and, for the
engine, in every file); CI fails below it.

| part | tests | coverage |
|---|---|---|
| engine (`src/`) | `test/runtests.jl` | per file, `test/coverage.jl` |
| UI (`ui/src/`) | Vitest unit and component tests; Playwright end-to-end tests | `ui/vite.config.ts` |
| MCP server (`mcp/src/`) | Vitest, against the mock engine | `mcp/vitest.config.ts` |

## The engine

```julia
using Pkg
Pkg.test()                    # all the engine's tests
Pkg.test(coverage = true)     # the same, writing a src/*.cov file per source file
```

The import tests and the round trip over the corpus (`test/models`) need Python
PySD with the Julia builder (PySD 3.15 or newer). Point the tests to it with
`PYSDSTUDIO_PYTHON` (the Python executable) and, for a source checkout,
`PYSDSTUDIO_PYTHONPATH`; without them those tests are skipped. The Python
PySD model tests (`test/test_pymodel.jl`) read the `.py` fixtures of
`test/fixtures/python` with any Python 3, run them when that Python has PySD,
and convert them when it has the Julia builder; each part is skipped (with a
warning) when it can't run. `test/fixtures/python/regenerate.py` writes those
fixtures again from the test models. The converter of Python code to the DSL
(`src/python/py2dsl.py`) is tested through Julia (`test/test_pymodel_convert.jl`):
small model files written by the test cover every construct it converts or
leaves as a placeholder; with Python PySD, converted models (the fixtures and a
few test models translated on the spot) are run and compared with Python PySD's
results. `test/py2dsl_corpus.jl` measures it over PySD's own test models
([Corpus round trip](corpus.md), last section); it is run by hand, as the corpus
round trip.

After a run with coverage, `test/coverage.jl` prints a table of covered lines
per file, writes `coverage/lcov.info` and fails when a file is under 85 %
(`COVERAGE_MIN` changes the threshold). It needs Coverage.jl, which it doesn't
add to the project:

```julia
using Pkg
Pkg.activate(temp = true)
Pkg.add("Coverage")
include("test/coverage.jl")
```

`genhtml coverage/lcov.info -o coverage/html` (from lcov) turns the lcov file
into an HTML report. Delete the `*.cov` files afterwards (they are ignored by
git).

## The UI

See [UI development](ui.md) (tests, coverage and end-to-end tests): `npm test`,
`npx vitest run --coverage` and `npm run test:e2e` in `ui/`.

## The MCP server

```sh
cd mcp
npm test                       # starts the mock engine on a free port and calls every tool
npx vitest run --coverage      # the same, with the coverage thresholds
```

## Continuous integration

`.github/workflows/ci.yml` runs on every push to `main` and every pull request:

- **Julia** on Linux, macOS and Windows; on Linux with Python PySD installed,
  with coverage, and `test/coverage.jl` as the gate
- **UI** on Linux, macOS and Windows: `tsc -b`, lint, unit tests (with the
  coverage thresholds on Linux)
- **MCP server**: type check, tests with the coverage thresholds, and the
  single-file bundle of the releases (`npm run bundle`)
- **End-to-end**: Playwright with Chromium against the mock engine

The coverage summaries are printed in the job logs; the HTML reports are
uploaded as the artifacts `coverage-julia`, `coverage-ui` and `coverage-mcp`.
PySD.jl is checked out next to the repository and dev'd, as for the docs
(`docs.yml`), since it isn't registered yet.

The engine's suite also checks the release side (`test/test_release.jl`):
that the versions in `Project.toml`, `ui/` and `mcp/` agree, that every
dependency has a `[compat]` bound, and the release assets' packing, download
and fallbacks (see [Releases](release.md)). The release workflow
(`release.yml`) only runs when started by hand or by an `assets-v*` tag.
