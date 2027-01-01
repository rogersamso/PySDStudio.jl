using Test, PySDStudio, PySD, JSON3, HTTP
const P = PySDStudio
const S = PySDStudio          # the import/runs tests' name for the package
const FIXTURES = joinpath(@__DIR__, "fixtures")
const DSL = joinpath(FIXTURES, "dsl")

# the engine's own tests; the other parts add theirs to `test/` and here
@testset "PySDStudio" begin
    include("test_aqua.jl")
    include("test_deps.jl")
    include("test_document.jl")
    include("test_ops.jl")
    include("test_paste.jl")
    include("test_server.jl")
    include("test_check.jl")
    include("test_modules.jl")
    include("test_errors.jl")
    include("test_theme.jl")
    include("test_files.jl")
    include("test_release.jl")
    include("test_xmile.jl")
    for f in sort(readdir(@__DIR__))
        # tests of the other parts: test_import*.jl, test_runs*.jl, test_sketch*.jl, test_pymodel*.jl
        # (only .jl files: a coverage run leaves test_*.jl.<pid>.cov files beside them)
        endswith(f, ".jl") &&
            (startswith(f, "test_import") || startswith(f, "test_runs") || startswith(f, "test_sketch") ||
             startswith(f, "test_pymodel")) &&
            include(f)
    end
    include("test_mtkmodel.jl")      # (after test_pymodel.jl: its helpers)
    include("test_mtkedit.jl")       # (after test_mtkmodel.jl: its fixtures and stand-in)
    include("test_mtkexport.jl")     # (after test_mtkmodel.jl: have_mtk)
    # the corpus round trip needs Python PySD with the Julia translator (PYSDSTUDIO_PYTHON)
    if haskey(ENV, "PYSDSTUDIO_PYTHON")
        include("test_roundtrip_corpus.jl")
    end
end
