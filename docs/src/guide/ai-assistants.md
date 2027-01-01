# AI assistants

PySDStudio comes with an [MCP](https://modelcontextprotocol.io) server, a
small program that lets an AI assistant such as Claude (Claude Code,
Claude Desktop) or Codex work on the model **you have open in the editor**.

The assistant can read the model, add and change stocks, flows and
variables, set the time, check the model, run it and read the results.
Every change it makes goes through the editor like your own edits:

- it appears on the map straight away, and new variables are placed
  automatically;
- it can be undone with Ctrl+Z;
- its runs show up in the results panel.

The tools it gets:

| Group | Tools |
|---|---|
| read | `get_model`, `get_variable`, `list_dimensions`, `list_functions`, `get_code`, `check_model`, `list_runs`, `get_results` |
| edit | `add_stock`, `add_flow`, `add_variable`, `update_variable`, `rename_variable`, `delete_variable`, `connect_flow`, `add_component`, `set_dimension`, `set_time`, `set_input`, `add_unit`, `apply_ops`, `undo`, `redo` |
| copy | `copy_variables` (variables or whole components as a model fragment: the same JSON the map's Copy puts on the clipboard), `paste_fragment` (into the open model, renaming what clashes), `duplicate_variables` |
| project | `new_model`, `open_model` (also a Python PySD `.py` model, read-only, or a ModelingToolkit `.jl` model), `import_model`, `save_model` (with `name`, it saves the model under a new name), `convert_model` (a read-only model to PySD.jl: from the `.mdl`/XMILE next to it, or a Python model from its Python code, naming the variables left for you to write in Julia), `export_xmile` (the model as an XMILE file for other tools, with a list of what could not be exported), `export_mtk` (the model as ModelingToolkit code, written by PySD.jl: into `<name>_mtk/` next to the project, a folder, or returned as text) |
| run | `run_model` (with parameter values for that run only, if you like) |

On a model opened read-only ([Open a Python PySD model](import-export.md#Open-a-Python-PySD-model))
the assistant can read and run the model but not change it: its edit tools refuse, saying how to
convert the model. On a ModelingToolkit model
([Open a ModelingToolkit model](import-export.md#Open-a-ModelingToolkit-model)) the edit tools
work within what its code takes, and refuse the rest saying so.

## Set it up

The MCP server is a single JavaScript file that comes with PySDStudio
(it is downloaded with the web page on the first `studio()`). It needs
**Node.js 20 or newer**: install it from [nodejs.org](https://nodejs.org),
then check in a terminal that `node --version` says v20 or more.

Julia tells you where the file is and how to register it with your
assistant, with the path already filled in:

```julia
using PySDStudio
PySDStudio.mcp_config()
```

It prints something like this (with your own path):

```
The MCP server needs Node.js 20 or newer (https://nodejs.org).

Claude Code:
    claude mcp add --transport stdio --scope user pysdstudio -- node "/home/me/.julia/artifacts/3f…/mcp/pysdstudio-mcp.mjs"

Codex CLI:
    codex mcp add pysdstudio -- node "/home/me/.julia/artifacts/3f…/mcp/pysdstudio-mcp.mjs"

Claude Desktop (Settings > Developer > Edit Config, then restart it):
    {
      "mcpServers": {
        "pysdstudio": { "command": "node", "args": ["/home/me/.julia/artifacts/3f…/mcp/pysdstudio-mcp.mjs"] }
      }
    }
```

Run the line for your assistant in a terminal once. For Claude Desktop,
add the `pysdstudio` entry under `mcpServers` in its configuration file
(next to any servers already there) and restart it.
`PySDStudio.mcp_server()` gives just the path. The path changes with each
release: after updating PySDStudio, run `PySDStudio.mcp_config()` again
and register the new path.

The file is also attached to each release on GitHub
(`pysdstudio-mcp-<version>.mjs`), for a computer without Julia's copy. More
options (Codex's configuration file, a fixed engine address) are in
[mcp/README.md](https://github.com/rogersamso/PySDStudio.jl/blob/main/mcp/README.md).

Start the editor first (`using PySDStudio; studio()`). The MCP server finds
it by itself through the file `~/.pysdstudio/server.json`, which `studio()`
writes, so restarting the editor is fine.

## Example: ask for a model

With the editor open, ask your assistant something like:

> Build a predator–prey model: rabbits and foxes, rabbits grow 110 % a
> year, foxes die at 40 % a year, and each fox eats rabbits in proportion to
> how many there are. Give the parameters limits so I get sliders. Run it
> for 50 years.

The assistant starts a new model, sets the time, adds the two stocks, the
four flows and their parameters, checks the model and runs it. You watch it
appear on the map, and the run lands in the results panel. From there you
can carry on by hand, or ask for changes ("make the foxes' death rate a
lookup of the number of rabbits").

![A predator–prey model built with the MCP server’s tools (new_model, set_time, add_stock, add_flow, add_variable, check_model, run_model)](../assets/guide/mcp-built.png)

Units that Unitful and PySD.jl don't have (here `animal`) have to be
declared before the model builds; the assistant does that with `add_unit`
(the Units tab, by hand). If it forgets, the run fails with "unknown unit
`animal` … define it in the Units tab", and it can fix it.

The editor places the new variables automatically: a new model's stocks and
flows in rows with the other variables around them, and a variable added to
a model that is already drawn next to the variables it is linked to, without
moving anything else. To lay a region out again, select it (click its title)
and choose **Auto layout** → Region (see [The map](map.md#Auto-layout)), or
move things by hand.

Remember that an assistant works on the open model: save your work before
asking it to start a new model or open another one.
