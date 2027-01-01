"""
    PySDStudio

A stock-and-flow editor for PySD.jl models: a local web app. `studio()` starts
the engine and opens the browser. See docs/src/dev/design.md.
"""
module PySDStudio

using PySD, DimensionalData, Unitful
using JuliaSyntax: JuliaSyntax
using HTTP, JSON3, Sockets, SHA, Random, Dates
using ZipArchives: ZipReader, ZipWriter, zip_nentries, zip_name, zip_isdir, zip_uncompressed_size,
                   zip_readentry, zip_newfile, zip_commitfile
using Artifacts: Artifacts

export studio

# Engine core (engine agent): the open project, reading/writing DSL, operations, server
include("state.jl")        # Session: project, version, undo, clients, events
include("document.jl")     # Model (PySD.jl) → document; open a project folder
include("codegen.jl")      # document → DSL files; save
include("deps.jl")         # expressions: dependencies, renames
include("ops.jl")          # operations → patches, undo
include("paste.jl")        # copy and paste: fragments, the paste operation
include("check.jl")        # build the Model from the document, units, diagnostics
include("functions.jl")    # function catalogue for autocompletion
# Import, runs (import/runs agent)
include("import.jl")       # .mdl/XMILE → project via PySD's translator
include("sketch.jl")       # MDL sketch / XMILE views → layout
include("runs.jl")         # runs queue, results, export
include("pymodel.jl")      # Python PySD models (.py): read-only, run with Python PySD
include("mtkmodel.jl")     # models of PySD's ModelingToolkit backend (.jl): read, run in Julia
include("mtksource.jl")    # MTK models edited in their own code: source map, edits
include("files.jl")        # uploads into a workspace, the project as a .zip
include("xmile.jl")        # the project as an XMILE 1.0 file (export)
include("mtkexport.jl")    # the project as ModelingToolkit code (export, PySD.jl's write_mtk)
include("theme.jl")        # a theme of one's own: a TOML file of colours
# HTTP
include("server.jl")       # routes, auth, SSE, static UI; studio()
include("assets.jl")       # where the built UI and the MCP server come from (release artifact)
include("precompile.jl")   # a session's work done while Julia precompiles the package

end
