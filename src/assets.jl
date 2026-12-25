# Where the built web interface and the bundled MCP server come from
# (docs/src/dev/release.md). In this order:
#   1. ENV["PYSDSTUDIO_UI"]: a folder holding a built UI (index.html), to override the rest
#   2. ui/dist of a source checkout (developers build it with npm)
#   3. the release assets: the lazy artifact `pysdstudio_assets` of Artifacts.toml, a tarball
#      attached to a GitHub release, downloaded (and checked) by Pkg on the first start

const ASSETS_ARTIFACT = "pysdstudio_assets"
const ARTIFACTS_TOML = joinpath(PKGDIR, "Artifacts.toml")

"""
    UISource(dir, kind)

Where [`find_ui`](@ref) found the web interface: `dir` holds its `index.html`;
`kind` is `:env` (`PYSDSTUDIO_UI`), `:local` (`ui/dist` of a checkout) or
`:artifact` (the release assets).
"""
struct UISource
    dir::String
    kind::Symbol
end

const UI_MISSING = """
PySDStudio: the web interface wasn't found, so the browser will show an error page.
  - An installed release downloads it on its first start: check the internet connection
    and start again (`studio()`), or download it now with `PySDStudio.find_ui()`.
  - A source checkout without release assets: build it once with Node.js 20 or newer,
        cd $(joinpath(PKGDIR, "ui")) && npm ci && npm run build
  - Or point ENV["PYSDSTUDIO_UI"] to a folder that holds a built interface (index.html)."""

const _UI = Ref{Union{Nothing,UISource}}(nothing)

_has_index(dir) = isfile(joinpath(dir, "index.html"))

"""
    find_ui(; download = true) -> Union{UISource,Nothing}

Find the built web interface: the folder in `ENV["PYSDSTUDIO_UI"]`, else
`ui/dist` of a source checkout, else the release assets (downloaded first when
`download` is true and they aren't on this computer yet). `nothing` when there
is none; [`studio`](@ref) then prints how to get one.

The keywords `env`, `local_dist` and `artifacts_toml` replace the three places
(tests).
"""
function find_ui(; download::Bool = true, env::AbstractString = get(ENV, "PYSDSTUDIO_UI", ""),
                 local_dist::AbstractString = joinpath(PKGDIR, "ui", "dist"),
                 artifacts_toml::AbstractString = ARTIFACTS_TOML)
    if !isempty(env)
        _has_index(env) && return UISource(abspath(env), :env)
        @warn "PYSDSTUDIO_UI=$env holds no index.html: ignored"
    end
    _has_index(local_dist) && return UISource(abspath(local_dist), :local)
    dir = assets_dir(; download, artifacts_toml)
    dir !== nothing && _has_index(joinpath(dir, "ui")) && return UISource(joinpath(dir, "ui"), :artifact)
    return nothing
end

"""
    assets_dir(; download = true) -> Union{String,Nothing}

The folder of the release assets (`ui/`, `mcp/pysdstudio-mcp.mjs`, `VERSION`):
the lazy artifact `pysdstudio_assets` bound in the package's `Artifacts.toml`.
Pkg downloads it the first time (checking its SHA-256 and tree hash) when
`download` is true. `nothing` without an `Artifacts.toml` entry (a source
checkout before the first release), or when the download fails (a warning
says why).
"""
function assets_dir(; download::Bool = true, artifacts_toml::AbstractString = ARTIFACTS_TOML)
    isfile(artifacts_toml) || return nothing
    meta = Artifacts.artifact_meta(ASSETS_ARTIFACT, artifacts_toml)
    meta === nothing && return nothing
    hash = Base.SHA1(meta["git-tree-sha1"])
    Artifacts.artifact_exists(hash) && return Artifacts.artifact_path(hash)
    download || return nothing
    println("PySDStudio: downloading the web interface (only the first time)…")
    try
        # LazyArtifacts loads Pkg: only now, not each time the package loads
        lazy = Base.require(PySDStudio, :LazyArtifacts)
        return Base.invokelatest(lazy.ensure_artifact_installed, ASSETS_ARTIFACT, meta, artifacts_toml;
                                 quiet_download = true)
    catch e
        @warn "PySDStudio: couldn't download the web interface" exception = e
        return nothing
    end
end

# the UI the server answers from: the one `studio()` found, else a fresh look (no download)
function ui_dir()
    ui = _UI[]
    ui === nothing || _has_index(ui.dir) || (ui = nothing)
    ui === nothing && (ui = find_ui(; download = false))
    _UI[] = ui
    return ui === nothing ? nothing : ui.dir
end

# `studio()`: find (and maybe download) the UI and say where it came from
function _locate_ui!(; kw...)
    ui = find_ui(; kw...)
    _UI[] = ui
    if ui === nothing
        @warn UI_MISSING
    elseif ui.kind !== :local
        println("  interface: ", ui.kind === :env ? ui.dir : "release $(_assets_version(dirname(ui.dir)))")
    end
    return ui
end

_assets_version(dir) = (f = joinpath(dir, "VERSION"); isfile(f) ? strip(read(f, String)) : "?")

const _UI_MISSING_PAGE = """
<!DOCTYPE html><html><head><meta charset="utf-8"><title>PySDStudio</title></head>
<body style="font-family: sans-serif; max-width: 42em; margin: 3em auto; line-height: 1.5">
<h1>PySDStudio: the web interface is missing</h1>
<p>The engine is running, but it found no built web interface to show.</p>
<ul>
<li>An installed release downloads it on its first start: check the internet connection,
stop the editor (<code>PySDStudio.stop_studio()</code>) and start it again (<code>studio()</code>).</li>
<li>A source checkout: build it once with Node.js 20 or newer:
<code>cd ui &amp;&amp; npm ci &amp;&amp; npm run build</code>, then reload this page.</li>
</ul>
<p>Julia's terminal shows the same advice.</p>
</body></html>"""

"""
    mcp_server() -> String

The path of the MCP server, a single JavaScript file to run with Node.js 20 or
newer: `node <path>` (see [`mcp_config`](@ref)). It comes with the release
assets; in a source checkout, from `mcp/dist` (`npm run bundle` or
`npm run build` in `mcp/`). Throws an error that says how to get it when there
is none.
"""
function mcp_server(; artifacts_toml::AbstractString = ARTIFACTS_TOML, download::Bool = true,
                    checkout::AbstractString = PKGDIR)
    for f in (joinpath(checkout, "mcp", "dist", "pysdstudio-mcp.mjs"), joinpath(checkout, "mcp", "dist", "index.js"))
        isfile(f) && return f
    end
    dir = assets_dir(; download, artifacts_toml)
    if dir !== nothing
        f = joinpath(dir, "mcp", "pysdstudio-mcp.mjs")
        isfile(f) && return f
    end
    error("PySDStudio: the MCP server wasn't found. An installed release downloads it with the web " *
          "interface (check the internet connection and try again); in a source checkout, build it " *
          "with Node.js: cd $(joinpath(checkout, "mcp")) && npm ci && npm run bundle")
end

"""
    mcp_config(io = stdout; server = mcp_server())

Print how to add the MCP server to Claude Code, Claude Desktop and the Codex
CLI, with the path of this installation's server filled in. The AI assistant
then edits the model open in the editor (see the guide, AI assistants).
"""
function mcp_config(io::IO = stdout; server::AbstractString = mcp_server())
    q = repr(server)          # a quoted path: spaces and backslashes survive the shell and JSON
    print(io, """
    The MCP server needs Node.js 20 or newer (https://nodejs.org).

    Claude Code:
        claude mcp add --transport stdio --scope user pysdstudio -- node $q

    Codex CLI:
        codex mcp add pysdstudio -- node $q

    Claude Desktop (Settings > Developer > Edit Config, then restart it):
        {
          "mcpServers": {
            "pysdstudio": { "command": "node", "args": [$q] }
          }
        }
    """)
    return nothing
end
