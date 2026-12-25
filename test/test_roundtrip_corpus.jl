# Round trip over the corpus (test/models): for every model,
#   translate (Python PySD) → read_project → write_project → read_project again
#   → same document?  and: run the translated model and the written one → same
#   results (largest relative difference)?
# Steps whose engine functions aren't there yet (write_project before the
# engine's codegen is merged) are reported "n/a".
#
# With CORPUS_WRITE=1 the table is written to docs/src/dev/corpus.md:
#   CORPUS_WRITE=1 julia --project=. test/run_import_tests.jl corpus
using JSON3, Tables, Dates, PySD

const CORPUS = joinpath(@__DIR__, "models")
const CORPUS_RTOL = 1e-9
# the folder of the .mdl corpus models (found by its teacup.mdl while it is being renamed)
if !@isdefined(MDL_DIR)
    const MDL_DIR = let root = joinpath(@__DIR__, "models")
        d = joinpath(root, "mdl")
        isfile(joinpath(d, "teacup.mdl")) ? d :
            only(p for p in readdir(root; join = true) if isfile(joinpath(p, "teacup.mdl")))
    end
end
_corpus_name(file) = startswith(file, MDL_DIR * "/") ? "mdl/" * relpath(file, MDL_DIR) : relpath(file, CORPUS)

"""The corpus's model files: the .mdl models, the features' `test_*.mdl`, the XMILE models."""
function corpus_models()
    files = String[]
    for (root, _, fs) in walkdir(CORPUS)
        occursin("/dsl", root) && continue
        for f in fs
            ext = lowercase(splitext(f)[2])
            if ext == ".mdl"
                # a features folder: only its test model (others make its data)
                occursin("/features/", root * "/") && !startswith(f, "test_") && continue
                push!(files, joinpath(root, f))
            elseif ext in (".xmile", ".stmx")
                push!(files, joinpath(root, f))
            end
        end
    end
    sort!(files)
end

# include a project's main file in a fresh module; the Model it defines
function corpus_load(folder)
    main = only(f for f in readdir(folder; join = true) if endswith(f, ".jl") && occursin("Model(", read(f, String)))
    mod = Module(gensym(:corpus))
    Core.eval(mod, :(include(p) = Base.include($mod, p)))
    Core.eval(mod, :(using PySD, DimensionalData))
    Base.include(mod, main)
    Base.invokelatest(m -> only(getfield(m, n) for n in names(m; all = true)
                                if isdefined(m, n) && getfield(m, n) isa PySD.Model), mod)
end

function corpus_run(folder)
    m = corpus_load(folder)
    Base.invokelatest(run_model, m)
end

# largest relative difference between two runs' tables (same columns)
function results_diff(r1, r2)
    c1, c2 = Tables.columns(r1), Tables.columns(r2)
    n1, n2 = Tables.columnnames(c1), Tables.columnnames(c2)
    Set(n1) == Set(n2) || return (Inf, "columns differ: $(length(setdiff(n1, n2))) only in the first, $(length(setdiff(n2, n1))) only in the second")
    worst, at = 0.0, ""
    for n in n1
        a, b = Tables.getcolumn(c1, n), Tables.getcolumn(c2, n)
        length(a) == length(b) || return (Inf, "$n: lengths differ")
        for (x, y) in zip(a, b)
            (x isa Real && y isa Real) || continue
            (isnan(x) && isnan(y)) && continue
            x == y && continue
            d = abs(x - y) / max(abs(x), abs(y), 1e-12)
            d > worst && ((worst, at) = (d, String(n)))
        end
    end
    worst, at
end

# a document as JSON values, for comparing (no path, nothing engine-computed)
function comparable(project)
    d = JSON3.read(JSON3.write(project["doc"]), Dict{String,Any})
    for v in get(d, "variables", Any[])
        delete!(v, "diagnostics")
    end
    d
end

# where two JSON values first differ
function first_difference(a, b, path = "doc")
    if a isa AbstractDict && b isa AbstractDict
        for k in sort!(collect(union(keys(a), keys(b))))
            haskey(a, k) || return "$path.$k: only after the round trip"
            haskey(b, k) || return "$path.$k: lost in the round trip"
            d = first_difference(a[k], b[k], "$path.$k")
            d === nothing || return d
        end
        return nothing
    elseif a isa AbstractVector && b isa AbstractVector
        length(a) == length(b) || return "$path: $(length(a)) → $(length(b)) items"
        for i in eachindex(a)
            d = first_difference(a[i], b[i], "$path[$(i-1)]")
            d === nothing || return d
        end
        return nothing
    end
    a == b ? nothing : "$path: $(repr(a)) → $(repr(b))"
end

_short(msg; n = 160) = (m = replace(strip(String(msg)), r"\s+" => " "); length(m) > n ? first(m, n) * "…" : m)

"""
    corpus_row(file) -> NamedTuple

Every step of the round trip for one model file: `"yes"`, `"no"`, `"n/a"`,
with notes on what failed.
"""
function corpus_row(file)
    row = Dict{Symbol,Any}(:model => _corpus_name(file), :translated => "no", :read => "n/a",
                           :roundtrip => "n/a", :results => "n/a", :notes => String[])
    note(s) = push!(row[:notes], _short(s))
    into = mktempdir()
    local main, p1
    try
        main = S.translate(S.stage_source(file, into))
        row[:translated] = "yes"
    catch e
        note(e isa S.TranslationError ? e.msg * ": " * last(split(string(e.details), '\n')) : sprint(showerror, e))
        return (; row...)
    end
    folder = dirname(main)
    try
        p1 = S.read_project(folder)
        row[:read] = "yes"
    catch e
        row[:read] = "no"; note("read: " * sprint(showerror, e))
    end
    r1 = try
        corpus_run(folder)
    catch e
        note("translated model doesn't run: " * sprint(showerror, e)); nothing
    end
    if row[:read] == "yes" && isdefined(S, :write_project)
        # next to the translated folder: data files keep their relative paths
        out = joinpath(dirname(folder), "roundtrip")
        mkpath(out)
        try
            Base.invokelatest(S.write_project, p1, out)
            p2 = S.read_project(out)
            d = first_difference(comparable(p1), comparable(p2))
            row[:roundtrip] = d === nothing ? "yes" : "no"
            d === nothing || note(d)
            if r1 !== nothing
                r2 = corpus_run(out)
                worst, at = results_diff(r1, r2)
                row[:results] = worst <= CORPUS_RTOL ? "yes" : "no"
                worst == 0 || note("max rel diff $(round(worst; sigdigits = 3))" * (isempty(at) ? "" : " ($at)"))
            end
        catch e
            row[:roundtrip] == "n/a" && (row[:roundtrip] = "no")
            note("write/read/run: " * sprint(showerror, e))
        end
    elseif !isdefined(S, :write_project)
        note("write_project not available yet (engine)")
    end
    r1 === nothing || row[:results] != "n/a" || note("translated model runs")
    (; row...)
end

function corpus_table(rows)
    io = IOBuffer()
    println(io, "| model | translated? | read? | round-trip equal? | results equal? | notes |")
    println(io, "|---|---|---|---|---|---|")
    for r in rows
        println(io, "| ", join((r.model, r.translated, r.read, r.roundtrip, r.results,
                                replace(join(r.notes, "; "), "|" => "\\|")), " | "), " |")
    end
    String(take!(io))
end

function write_corpus_md(rows, path = joinpath(@__DIR__, "..", "docs", "src", "dev", "corpus.md"))
    n(f) = count(r -> getfield(r, f) == "yes", rows)
    # the XMILE export's section (test/xmile_corpus.jl) stays
    old = isfile(path) ? read(path, String) : ""
    m = match(r"<!-- xmile-export:begin -->.*<!-- xmile-export:end -->"s, old)
    k = findfirst("<!-- py2dsl corpus -->", old)
    tail = k === nothing ? "" : "\n" * old[first(k):end]
    open(path, "w") do io
        println(io, "# Corpus round trip\n")
        println(io, "Every model of `test/models` (PySD's test models, MIT): translated by Python PySD")
        println(io, "(`translate_to_julia`, DSL backend), read into a document (`read_project`), written")
        println(io, "back (`write_project`) and read again; the translated model and the written one are run")
        println(io, "and their results compared (largest relative difference, tolerance $(CORPUS_RTOL)).\n")
        println(io, "Made by `test/test_roundtrip_corpus.jl` (`CORPUS_WRITE=1 julia --project=. test/run_import_tests.jl corpus`)")
        println(io, "on $(Dates.today()).\n")
        println(io, "Totals: $(length(rows)) models; translated $(n(:translated)), read $(n(:read)), ",
                "round trip equal $(n(:roundtrip)), results equal $(n(:results)).\n")
        print(io, corpus_table(rows))
        m === nothing || print(io, "\n", m.match, "\n")
        print(io, tail)
    end
end

@testset "corpus round trip" begin
    rows = [corpus_row(f) for f in corpus_models()]
    println(corpus_table(rows))
    get(ENV, "CORPUS_WRITE", "") == "1" && write_corpus_md(rows)
    # what must hold: whatever translates is read; a round trip, where it can run, is equal
    for r in rows
        r.translated == "yes" && @test r.read == "yes"
        r.roundtrip == "n/a" || @test r.roundtrip == "yes"
        r.results == "n/a" || @test r.results == "yes"
    end
end
