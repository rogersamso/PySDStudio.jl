# The import/sketch/runs tests on their own, before the engine's files are
# merged: test/stubs_engine.jl stands in for the engine's names.
#
#   flock …/julia.lock julia --project=. --startup-file=no test/run_import_tests.jl [sketch import runs corpus]
#
# Once merged, test/runtests.jl includes the same files with `S = PySDStudio`.
# Import tests need Python PySD with the Julia builder: PYSDSTUDIO_PYTHON
# (and PYSDSTUDIO_PYTHONPATH); they are skipped when it isn't there.

using Test

module ImportTest
using Random, Dates
include("stubs_engine.jl")
include("../src/sketch.jl")
include("../src/import.jl")
include("../src/runs.jl")
end

const S = ImportTest
const which = isempty(ARGS) ? ["sketch", "import", "runs"] : ARGS

@testset "PySDStudio import/runs" begin
    "sketch" in which && include("test_sketch.jl")
    "import" in which && include("test_import.jl")
    "runs" in which && include("test_runs.jl")
    "corpus" in which && include("test_roundtrip_corpus.jl")
end
