# pysdstudio-mcp

An [MCP](https://modelcontextprotocol.io) server that lets Claude (Claude Code, Claude Desktop)
or Codex build and run stock-and-flow models **in the PySDStudio app you have open**. Every
edit goes through the app's engine as an ordinary operation, so it appears live on the canvas
and you can undo it there (Ctrl+Z) like your own edits.

```
Claude / Codex ──stdio── pysdstudio-mcp ──HTTP── PySDStudio engine ──events── your browser
```

## Install

You need Node.js 20 or newer. The server is one self-contained JavaScript file:

- **With PySDStudio installed in Julia** (the usual way): the file comes with the release
  assets, downloaded on the first `studio()`. `PySDStudio.mcp_config()` prints the commands
  below with its path filled in; `PySDStudio.mcp_server()` returns the path.
- **Without Julia's copy**: download `pysdstudio-mcp-<version>.mjs` from the
  [releases](https://github.com/rogersamso/PySDStudio.jl/releases) (the `assets-v…` release of a
  version) and run it with `node`.
- **From a checkout** (development):

```sh
cd mcp
npm install        # also builds dist/index.js (prepare script)
npm run build      # rebuild after changes
npm run bundle     # the single-file dist/pysdstudio-mcp.mjs of the releases
npm test           # starts the mock engine on a free port and calls every tool
```

It isn't published on npm.

## How it finds the app

Start PySDStudio first:

```julia
using PySDStudio; studio()
```

The engine writes `~/.pysdstudio/server.json` (`{url, token, pid}`); the MCP server reads it
on every call, so restarting the app is fine. To point somewhere else, set
`PYSDSTUDIO_URL` and `PYSDSTUDIO_TOKEN`. If the app isn't running, tools answer with
"PySDStudio is not running … start it with `julia -e 'using PySDStudio; studio()'`".

## Configure your client

Replace `/path/to/PySDStudio.jl/mcp/dist/index.js` with the path of your server file
(`PySDStudio.mcp_server()` in Julia), or of your checkout's build.

### Claude Code

```sh
claude mcp add --transport stdio pysdstudio -- node /path/to/PySDStudio.jl/mcp/dist/index.js
# for all your projects:
claude mcp add --transport stdio --scope user pysdstudio -- node /path/to/PySDStudio.jl/mcp/dist/index.js
# a fixed engine instead of ~/.pysdstudio/server.json (put an option between --env and the name):
claude mcp add --env PYSDSTUDIO_URL=http://127.0.0.1:8765 --env PYSDSTUDIO_TOKEN=… --transport stdio pysdstudio \
  -- node /path/to/PySDStudio.jl/mcp/dist/index.js
```

Check with `claude mcp list`, or `/mcp` inside Claude Code.

### Claude Desktop

Settings → Developer → Edit Config opens `claude_desktop_config.json`
(macOS `~/Library/Application Support/Claude/`, Windows `%APPDATA%\Claude\`,
Linux `~/.config/Claude/`). Add:

```json
{
  "mcpServers": {
    "pysdstudio": {
      "command": "node",
      "args": ["/path/to/PySDStudio.jl/mcp/dist/index.js"]
    }
  }
}
```

Paths must be absolute. Quit and restart Claude Desktop. Optional `"env": {"PYSDSTUDIO_URL": "…", "PYSDSTUDIO_TOKEN": "…"}`.

### Codex CLI

```sh
codex mcp add pysdstudio -- node /path/to/PySDStudio.jl/mcp/dist/index.js
```

or in `~/.codex/config.toml`:

```toml
[mcp_servers.pysdstudio]
command = "node"
args = ["/path/to/PySDStudio.jl/mcp/dist/index.js"]
tool_timeout_sec = 300   # run_model waits for the simulation; the default is 60

# optional, instead of ~/.pysdstudio/server.json
# [mcp_servers.pysdstudio.env]
# PYSDSTUDIO_URL = "http://127.0.0.1:8765"
# PYSDSTUDIO_TOKEN = "…"
```

## Tools

| Group | Tools |
|---|---|
| read | `get_model` (summary; `component` filter for big models), `get_variable`, `list_dimensions`, `list_functions`, `get_code` (the DSL files), `check_model`, `list_runs`, `get_results` (≤ 200 points + initial/final/min/max) |
| edit | `add_stock`, `add_flow` (`from`/`to` a stock or `null` = cloud), `add_variable` (auxiliary, parameter, lookup, initial, data), `update_variable`, `rename_variable`, `delete_variable`, `connect_flow`, `add_component`, `set_dimension`, `set_time`, `set_input`, `add_unit` (a unit of the model's own, such as `animal`), `apply_ops` (raw batch), `undo`, `redo` |
| copy | `copy_variables` (variables or whole components as a model fragment: the JSON the map's Copy puts on the clipboard), `paste_fragment` (into the open model or another one; names that are taken get the next free one), `duplicate_variables` (copy + paste next to the originals) |
| project | `new_model`, `open_model` (a DSL project; or, read-only, a Python PySD `.py` or a ModelingToolkit `.jl` translated by PySD), `import_model` (.mdl/XMILE), `save_model` (`name`: save as a new model name), `convert_model` (a read-only model → PySD.jl: from its .mdl/XMILE, or a Python model from its Python code), `export_xmile` (the model as an XMILE 1.0 file, with what could not be exported) |
| run | `run_model` (optional `params` for this run only; waits; summarises the stocks) |

Names are checked before anything is sent (Julia identifiers, snake_case advice); engine
errors come back verbatim. New variables are placed on the canvas automatically.

On a read-only model (translated by Python PySD to Python or to ModelingToolkit) the read,
run and project tools work; the edit and copy tools refuse with what to do instead
(`convert_model`). `get_model` says how such a model runs: a ModelingToolkit model's first run
in a session loads it, which takes minutes for a large one, and needs the packages it names in
the app's Julia environment.

## Example conversation

> **You:** Build a predator–prey model: rabbits and foxes, rabbits grow 110 %/yr, run it for 50 years.
>
> **Claude:** *calls* `new_model {name: "predator_prey"}`, `set_time {stop: 50, dt: 0.01, saveat: 0.25, unit: "yr"}`,
> `add_stock {name: "prey", initial: 40, unit: "animal"}`, `add_stock {name: "predator", initial: 9, unit: "animal"}`,
> `add_flow {name: "prey_births", equation: "prey_birth_rate * prey", from: null, to: "prey"}`,
> `add_flow {name: "prey_deaths", equation: "predation_rate * prey * predator", from: "prey", to: null}`,
> `add_flow {name: "predator_births", equation: "predator_efficiency * predation_rate * prey * predator", to: "predator"}`,
> `add_flow {name: "predator_deaths", equation: "predator_death_rate * predator", from: "predator"}`,
> four `add_variable {kind: "parameter", limits: […]}` calls, `check_model`, then `run_model`:
>
> ```
> Run r4 "baseline" done in 0.404s (201 time points, t = 0 → 50 yr).
>   prey (animal): initial 40, final 3.8021, min 3.79863 (t=39.5), max 152.562 (t=46.25)
>   predator (animal): initial 9, final 34.0186, min 7.93604 (t=44), max 66.7721 (t=47.5)
> ```
>
> The populations cycle: rabbits peak, foxes follow about a year later, then rabbits crash…
> The four rates have sliders in the results panel if you want to explore.
>
> **You:** What if foxes die faster?
>
> **Claude:** `run_model {params: {predator_death_rate: 0.6}, name: "more predators die"}` … the rabbit peaks get higher.
> Both runs are in the results panel; tick one to compare them.

## Development

- `src/engine.ts` HTTP client and connection lookup, `src/tools.ts` the tools and the
  server instructions (an SD primer for the model), `src/format.ts` text summaries, name
  checks, statistics.
- Tests run the mock engine (`ui/mock/engine.mjs`, which simulates scalar models with a small
  Euler integrator) and talk to the server through the SDK's in-memory transport.
