# The XMILE export's coverage: the DSL fixtures and every corpus model that
# Python PySD translates, exported to XMILE, imported again with Python PySD,
# run, compared. Needs PYSDSTUDIO_PYTHON (and PYSDSTUDIO_PYTHONPATH).
#   XMILE_WRITE=1 flock …/julia.lock julia --project=. test/xmile_corpus.jl
using PySDStudio, JSON3, Dates, Test
const S = PySDStudio
include("xmile_roundtrip.jl")

# the corpus's model files (as test/test_roundtrip_corpus.jl lists them)
const XCORPUS = joinpath(@__DIR__, "models")
function corpus_models()
    files = String[]
    for (root, _, fs) in walkdir(XCORPUS)
        occursin("/dsl", root) && continue
        for f in fs
            ext = lowercase(splitext(f)[2])
            ext == ".mdl" && occursin("/features/", root * "/") && !startswith(f, "test_") && continue
            ext in (".mdl", ".xmile", ".stmx") && push!(files, joinpath(root, f))
        end
    end
    sort!(files)
end
_corpus_name(file) = relpath(file, XCORPUS)

haskey(ENV, "PYSDSTUDIO_PYTHON") || error("set PYSDSTUDIO_PYTHON to a Python with PySD ≥ 3.15")
dsl = joinpath(@__DIR__, "fixtures", "dsl")
rows = Any[]
for (name, dir) in [("fixture: teacup", joinpath(dsl, "teacup")), ("fixture: xmile_features", joinpath(dsl, "xmile_features")),
                    ("fixture: regions", joinpath(dsl, "regions")), ("fixture: supply_chain", joinpath(dsl, "supply_chain")),
                    ("fixture: own_units", joinpath(dsl, "own_units")), ("models/dsl/arrays2d", joinpath(@__DIR__, "models", "dsl", "arrays2d"))]
    push!(rows, xmile_row(name, S.read_project(dir)))
    println(rows[end])
end
push!(rows, xmile_row("fixture: workforce-import (with its diagram)",
                      JSON3.read(read(joinpath(@__DIR__, "fixtures", "workforce-import.project.json"), String), Dict{String,Any})))
for file in corpus_models()
    name = _corpus_name(file)
    into = mktempdir()
    p = try
        S.read_project(dirname(S.translate(S.stage_source(file, into))))
    catch e
        println("skip $name: not translated")
        continue           # not translated: see the table above
    end
    push!(rows, xmile_row(name, p))
    println(rows[end])
end
println(xmile_table(rows))
get(ENV, "XMILE_WRITE", "") == "1" && write_xmile_md(rows)
