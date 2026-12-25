# UI development

The editor you see in the browser lives in `ui/`. It is a single-page web app
that talks to the Julia engine over HTTP and Server-Sent Events (the API is
section 5 of the [design](design.md)). Users never need Node: `studio()` serves
the built UI that comes with each release (see [Releases](release.md)), or
`ui/dist` of a checkout. You need Node only to work on the UI itself.

## Stack

- **TypeScript + React 19**, bundled by **Vite**
- **@xyflow/react** (React Flow) for the map; **elkjs** and **WebCoLa** for
  automatic layout: ELK's layered algorithm for stocks and flows (and for
  lenses), WebCoLa's constrained stress majorization for the variables
  around them, its VPSC solver for removing overlaps with the least movement
  (all in web workers; see [Automatic layout](layout.md))
- **CodeMirror 6** for the equation editor (Julia highlighting, completion,
  Unicode input, live name check)
- **uPlot** for the results plots
- **zustand** for state (the project, the UI, runs)
- **Vitest** + jsdom + Testing Library for tests (with V8 coverage),
  **oxlint** for linting
- **Playwright** (dev dependency) for the end-to-end tests and for driving the
  app in a real browser, e.g. for screenshots

The document types in `ui/src/doc/types.ts` are the contract with the engine.
Change them only together with the [design](design.md) and the Julia code.

## Setup

You need Node.js 22.12 or newer (Vitest requires it; Vite needs 20.19+).

```sh
cd ui
npm install
```

## Running the UI during development

`npm run dev` starts the Vite dev server (with hot reload) on
http://localhost:5173. It forwards every `/api` request to an engine at
`http://127.0.0.1:$ENGINE_PORT` (default **8765**, see `ui/vite.config.ts`). You
can put either of two engines behind it.

### With the mock engine (no Julia)

`ui/mock/engine.mjs` is a small stand-in for the Julia engine written in
JavaScript. It implements the API roughly: the project, operations with
patches, the event stream, undo/redo, runs, the function catalogue and the
name check. Scalar models are simulated with Euler (`ui/mock/sim.mjs`);
arrayed variables get made-up series. It has no token check.

```sh
# terminal 1: the mock engine, on port 8765, with the teacup model
node mock/engine.mjs

# terminal 2: the UI
npm run dev            # then open http://localhost:5173
```

Options:

- a fixture as the first argument opens another project, e.g.
  `node mock/engine.mjs ../test/fixtures/modules-2000.project.json`
  (the fixtures live in `test/fixtures/`; `node mock/gen-fixtures.mjs`
  regenerates the large synthetic ones)
- `PORT=8797 node mock/engine.mjs` listens on another port; tell Vite with
  `ENGINE_PORT=8797 npm run dev` (`PORT=0` picks a free port; the line the
  mock prints names it)
- opening a folder, or a `.jl`, `.mdl` or XMILE file, loads the
  `.project.json` file in that folder or next to that file
- `MOCK_RUN_MS=2000` slows runs down (default 300 ms between run states), to
  see the queued and running states
- an unknown name in an equation makes a run fail, as in the real engine, so
  error messages can be tried

To run several copies side by side (e.g. two branches), give each its own pair
of ports:

```sh
PORT=8797 node mock/engine.mjs &
ENGINE_PORT=8797 npx vite --port 5197 --strictPort
```

### With the real engine

Start the Julia engine without opening a browser, from the repository root:

```sh
julia --project -e 'using PySDStudio; studio(open = false)'
```

It prints its URL and a **token**. Every API call needs that token, so open the
dev server with it in the address:

```
http://localhost:5173/#token=<the token>
```

The UI keeps the token for the browser tab (session storage), so reloads work.
The engine also writes the URL and token to `~/.pysdstudio/server.json`; that is
how the MCP server finds it. To use another port, pass `studio(port = 8799,
open = false)` and start Vite with `ENGINE_PORT=8799 npm run dev`.

## Tests, types and lint

```sh
npm test          # Vitest, once (jsdom); `npx vitest` keeps watching
npx tsc -b        # type check (the project references in tsconfig.json, tests included)
npm run lint      # oxlint
```

Tests sit next to the code they test (`*.test.ts(x)`, and
`src/results/__tests__/`). Most logic (geometry, hierarchy, keyboard
shortcuts, plot data, unit parsing, lookup editing) is written as pure
functions so it can be tested without a DOM. Components are tested by
rendering them with the store loaded from a fixture project
(`test/fixtures/*.project.json`) and the engine mocked, then acting as a user
would and checking the operations sent and what is shown. The helpers live in
`src/test/`:

| file | what it gives |
|---|---|
| `setup.ts` | unmounts after each test; the browser APIs jsdom lacks |
| `api.ts` | a stand-in for `api/client.ts`: `vi.mock("../api/client", () => import("../test/api"))` |
| `fixtures.ts` | `seed("teacup")` loads a fixture into the store; `spySend()` records the operations sent |
| `cm.ts` | typing into the CodeMirror equation editors |
| `flow.ts` | sizes and a `ResizeObserver` for React Flow, so the map and lenses draw nodes and edges in jsdom |

### Coverage

```sh
npx vitest run --coverage     # text summary in the terminal, HTML in ui/coverage/index.html
```

Every file of `src/` counts, tested or not. The run fails when lines drop
under 85 % (statements and functions 90 %, branches 80 %): the thresholds are
in `vite.config.ts`, which also lists the few files left out and why (the entry
point `main.tsx`, type declarations). CI runs the same command.

### End-to-end tests

`ui/e2e/` drives the app in a real browser (Playwright's Chromium) against the
mock engine:

```sh
npx playwright install chromium   # once
npm run test:e2e
```

`e2e/global-setup.ts` starts the mock engine on port 8804 and Vite on 5204
(change them with `E2E_MOCK_PORT` and `E2E_VITE_PORT`), each in its own process
group, with a temporary home folder that holds models for the file dialogs;
both are stopped when the tests end. The journeys: a new model with a stock and
a flow drawn on the map, equations typed in the inspector, a run, its plot and
its long CSV export; Open (a model without positions stays clean), Save as and
Import through the file dialogs; the Initial and Data tools; Tidy overlaps (an
imported diagram tidied once, undo, a selection); automatic layout (a model
without positions laid out and still clean, Auto layout of the whole map and
its undo, a variable added without a position placed next to its
neighbours); a touch screen smoke
test (labels under the toolbar icons, tap to select, long-press for a node's
menu, the overview map, a tablet held upright); and the **demo flow**
(`demo-flow.e2e.ts`), the steps of the [demo script](demo.md) one after the
other, so a change that would break the demo fails here. `E2E_SHOTS` names a folder for the screenshots some journeys take
(default `ui/test-results`); the guide's Tidy overlaps and Auto layout pictures come from there. The mock engine opens a project folder or a model file through the
`.project.json` file next to it, which is how these models are "read" and
"translated" without Julia. A `.py` file opens the same way; a project with
`backend: "python"` (`test/fixtures/teacup-python.project.json`, written by
the engine from `test/fixtures/python/teacup.py`) is read-only in the mock as
in the engine, and its Convert opens `<name>_dsl.project.json` next to the
source model, or, without a source model, `<name>_py2dsl.project.json` next to
the `.py` (the stand-in for converting its code; the variables holding
`python"…"` are the answer's `conversion.attention`). The guide's
`python-convert.png` is the notice that conversion shows.

## Building `ui/dist`

```sh
npm run build     # tsc -b, then vite build → ui/dist
```

`studio()` serves `ui/dist` at `/` on the engine's port (default
http://127.0.0.1:8765). `ui/dist` comes before any downloaded release assets,
so what you build is what you see. Without either, the engine starts anyway,
warns, and the browser gets a page that says how to build the UI.
`ui/dist` is not committed; releases ship it as a lazy artifact built by the
release workflow (see [Releases](release.md)), so that users need Julia only.

## Layout of `ui/src`

| folder | what it holds |
|---|---|
| `main.tsx`, `App.tsx`, `index.css` | entry point and the app shell (where each part plugs in) |
| `api/` | the HTTP client for the engine and the event stream (`client.ts`) |
| `doc/` | the document and operation types: the contract with the engine |
| `store/` | the UI's copy of the open project; edits go out as operations, come back as patches |
| `canvas/` | the map: notation (nodes, pipes, links), regions and modules with semantic zoom, tools, automatic layout (two-phase: `twoPhase.ts` in `layout.worker.ts` via `layoutJob.ts`, driven by `autolayout.ts`; a loop lens's circle: `loopLayout.ts`; regions and modules arranged by their links: `overviewLayout.ts`; Auto layout on request: `tidy.ts`; measures: `layoutMetrics.ts`), overlap removal (WebCoLa's VPSC, in a worker: `overlaps.ts`, `tidyOverlaps.ts`), the minimap, navigator, search, the run view (filled stocks, flow ribbons, time slider) |
| `lenses/` | lenses (a query's subgraph in a floating panel, with its own layout; a loop's polarity mark: `LoopMark.tsx`) and stories |
| `editor/` | the CodeMirror equation editor: Julia mode, completion, Unicode helpers, units |
| `panels/` | the side panel: inspector, model settings, dimensions, inputs (Excel), units, components, code blocks, diagnostics, lookup and array editors; `panels/lib/` has their pure helpers |
| `results/` | the results panel: run button, runs list, plots and tables, compare runs, sliders, CSV/XLSX export |
| `shell/` | toolbar, status bar, file dialog, DSL code view, keyboard shortcuts, project actions |

A performance counter is available in the browser console as
`window.__pysdPerf` (`canvas/perf.ts`), useful on large models.
