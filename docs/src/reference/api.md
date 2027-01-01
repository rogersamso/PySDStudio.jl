# Julia API

PySDStudio is used mainly through one function: [`studio`](@ref) starts the
engine and opens the editor. Everything else happens in the browser, or through
the engine's HTTP API (see the [design](../dev/design.md), section 5), which
the UI and the MCP server use.

```@docs
PySDStudio
```

## Starting and stopping

```@docs
studio
PySDStudio.stop_studio
PySDStudio.warmup
```

## Your own colours

A theme file of one's own (see [Your own colours](../guide/themes.md)).

```@docs
PySDStudio.read_theme
```

## The web interface and the MCP server

Where the built web interface and the MCP server come from: a source
checkout's builds, or the release assets that Julia downloads on the first
start (see [Releases](../dev/release.md)).

```@docs
PySDStudio.find_ui
PySDStudio.UISource
PySDStudio.assets_dir
PySDStudio.mcp_server
PySDStudio.mcp_config
```

## Project helpers

A project is a `Dict` in the document format of the [design](../dev/design.md)
(section 3).

```@docs
group_by_title_prefix!
fragment
```

A fragment is pasted with the `paste` operation (design, sections 3.5 and 4):

```julia
using PySDStudio
s = PySDStudio.session()
f = fragment(s.project, ["population", "births"])
PySDStudio.apply_ops!(s, [Dict("op" => "paste", "fragment" => f, "at" => Dict("x" => 400, "y" => 300))])
```

## Python PySD models

A model translated by Python PySD (a `.py` file) opens read-only; see
[Import and export](../guide/import-export.md#Open-a-Python-PySD-model) and the
[design](../dev/design.md), section 8.

```@docs
PySDStudio.read_python_project
PySDStudio.python_structure
PySDStudio.run_python
```

## XMILE export

The open model as an XMILE 1.0 file; see
[Import and export](../guide/import-export.md#Export-to-XMILE) and the
[design](../dev/design.md), section 2 ("Export").

```@docs
PySDStudio.export_xmile
PySDStudio.XmileExport
PySDStudio.write_xmile
PySDStudio.xmile_expr
PySDStudio.XmileUnsupported
```
