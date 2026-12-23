using Test, PySDStudio, PySD, JSON3, HTTP
const P = PySDStudio
const FIXTURES = joinpath(@__DIR__, "fixtures")
const DSL = joinpath(FIXTURES, "dsl")

# the engine's own tests; the other parts add theirs to `test/` and here
@testset "PySDStudio" begin
    include("test_deps.jl")
    include("test_document.jl")
    include("test_ops.jl")
    include("test_server.jl")
    include("test_check.jl")
    for f in sort(readdir(@__DIR__))
        # tests of the other parts: test_import*.jl, test_runs*.jl, test_sketch*.jl
        (startswith(f, "test_import") || startswith(f, "test_runs") || startswith(f, "test_sketch")) &&
            include(f)
    end
end
