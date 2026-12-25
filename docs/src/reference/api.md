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

## Project helpers

A project is a `Dict` in the document format of the [design](../dev/design.md)
(section 3).

```@docs
group_by_title_prefix!
```
