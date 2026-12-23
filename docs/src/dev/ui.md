# UI development

The editor you see in the browser lives in `ui/`. It is a single-page web app
that talks to the Julia engine over HTTP and Server-Sent Events (the API is
section 5 of the [design](design.md)). Users never need Node: `studio()` serves
the built UI from `ui/dist`. You need Node only to work on the UI itself.

## Stack

- **TypeScript + React 19**, bundled by **Vite**
- **@xyflow/react** (React Flow) for the map, **elkjs** for automatic layout
  (new models, imports without a sketch, lenses)
- **CodeMirror 6** for the equation editor (Julia highlighting, completion,
  Unicode input, live name check)
- **uPlot** for the results plots
- **zustand** for state (the project, the UI, runs)
- **Vitest** + jsdom + Testing Library for tests, **oxlint** for linting
- **Playwright** (dev dependency) for driving the app in a real browser,
  e.g. for screenshots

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
  `ENGINE_PORT=8797 npm run dev`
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
npx tsc -b        # type check (the project references in tsconfig.json)
npm run lint      # oxlint
```

Tests sit next to the code they test (`*.test.ts`, and
`src/results/__tests__/`). Most logic (geometry, hierarchy, keyboard
shortcuts, plot data, unit parsing, lookup editing) is written as pure
functions so it can be tested without a DOM.

## Building `ui/dist`

```sh
npm run build     # tsc -b, then vite build → ui/dist
```

`studio()` serves `ui/dist` at `/` on the engine's port (default
http://127.0.0.1:8765). Without it the engine answers "the UI isn't built".
`ui/dist` is not committed; a release will ship it inside the package, built
in CI, so that users need Julia only.

## Layout of `ui/src`

| folder | what it holds |
|---|---|
| `main.tsx`, `App.tsx`, `index.css` | entry point and the app shell (where each part plugs in) |
| `api/` | the HTTP client for the engine and the event stream (`client.ts`) |
| `doc/` | the document and operation types: the contract with the engine |
| `store/` | the UI's copy of the open project; edits go out as operations, come back as patches |
| `canvas/` | the map: notation (nodes, pipes, links), regions and modules with semantic zoom, tools, auto-layout (ELK) and tidy-up, navigator, search, the run view (filled stocks, flow ribbons, time slider) |
| `lenses/` | lenses (a query's subgraph in a floating panel, with its own layout) and stories |
| `editor/` | the CodeMirror equation editor: Julia mode, completion, Unicode helpers, units |
| `panels/` | the side panel: inspector, model settings, dimensions, inputs (Excel), units, components, code blocks, diagnostics, lookup and array editors; `panels/lib/` has their pure helpers |
| `results/` | the results panel: run button, runs list, plots and tables, compare runs, sliders, CSV/XLSX export |
| `shell/` | toolbar, status bar, file dialog, DSL code view, keyboard shortcuts, project actions |

A performance counter is available in the browser console as
`window.__pysdPerf` (`canvas/perf.ts`), useful on large models.
