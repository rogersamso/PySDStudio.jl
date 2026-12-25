# The XMILE round trip: a project exported to XMILE (export_xmile), imported
# again with Python PySD's XMILE translator (import_model), both run; their
# results compared at the original's saved times. Used by test/test_xmile.jl
# and to write the coverage table in docs/src/dev/corpus.md.
using Tables, PySD

const XMILE_RTOL = 1e-6

_xrt_clean(s) = strip(replace(lowercase(String(s)), r"[^\p{L}\p{N}]+" => "_"), '_')

# a column name `name[a,b]` → (base, elements)
function _xrt_split(col)
    s = String(col)
    i = findfirst('[', s)
    i === nothing && return (s, String[])
    return (s[1:i-1], String.(split(s[i+1:end-1], ',')))
end

"""
    xmile_compare(r1, r2, names) -> (worst, at, compared, missing)

The largest relative difference between run `r1` (of the original project)
and `r2` (of its XMILE import), over the columns of `r1` that `r2` has (by the
exported `names`: id → XMILE name), at the times of `r1`.
"""
function xmile_compare(r1, r2, names)
    c1, c2 = Tables.columns(r1), Tables.columns(r2)
    t1, t2 = Tables.getcolumn(c1, :time), Tables.getcolumn(c2, :time)
    idx = Int[]
    for t in t1
        k = findfirst(x -> isapprox(x, t; atol = 1e-9), t2)
        k === nothing && return (Inf, "time $t not in the import's results", 0, String[])
        push!(idx, k)
    end
    by2 = Dict{Tuple{String,Vector{String}},Symbol}()
    for n in Tables.columnnames(c2)
        b, e = _xrt_split(n)
        by2[(_xrt_clean(b), _xrt_clean.(e))] = n
    end
    worst, at, compared, missing = 0.0, "", 0, String[]
    for n in Tables.columnnames(c1)
        n === :time && continue
        b, e = _xrt_split(n)
        key = (_xrt_clean(get(names, b, b)), _xrt_clean.(e))
        n2 = get(by2, key, nothing)
        if n2 === nothing
            push!(missing, String(n))
            continue
        end
        compared += 1
        a, bb = Tables.getcolumn(c1, n), Tables.getcolumn(c2, n2)[idx]
        for (x, y) in zip(a, bb)
            (x isa Real && y isa Real) || continue
            (isnan(x) && isnan(y)) && continue
            x == y && continue
            d = abs(x - y) / max(abs(x), abs(y), 1e-12)
            d > worst && ((worst, at) = (d, String(n)))
        end
    end
    return worst, at, compared, missing
end

"""
    xmile_roundtrip(project; dir) -> NamedTuple

Export, import with Python PySD, run both, compare. Fields: `exported`,
`warnings` (count), `imported`, `runs`, `worst`, `at`, `compared`, `missing`,
`notes` (what failed), `export` (the XmileExport), `imported_project`.
"""
function xmile_roundtrip(project; dir = mktempdir())
    row = Dict{Symbol,Any}(:exported => false, :warnings => 0, :imported => false, :runs => false,
                           :worst => NaN, :at => "", :compared => 0, :missing => String[], :notes => String[],
                           :export => nothing, :imported_project => nothing)
    x = S.export_xmile(project)
    row[:export] = x
    row[:exported] = true
    row[:warnings] = count(n -> n["severity"] == "warning", x.notes)
    f = joinpath(dir, project["name"] * ".xmile")
    write(f, x.xml)
    p2 = try
        S.import_model(f; into = joinpath(dir, "imported"))
    catch e
        push!(row[:notes], "import: " * first(sprint(showerror, e), 300))
        return (; row...)
    end
    row[:imported] = true
    row[:imported_project] = p2
    r1 = try
        Base.invokelatest(run_model, S.build_model(project; session = S.Session()))
    catch e
        push!(row[:notes], "the original doesn't run: " * first(sprint(showerror, e), 200))
        return (; row...)
    end
    r2 = try
        Base.invokelatest(run_model, S.build_model(p2; session = S.Session()))
    catch e
        push!(row[:notes], "the import doesn't run: " * first(sprint(showerror, e), 300))
        return (; row...)
    end
    row[:runs] = true
    worst, at, compared, missing = xmile_compare(r1, r2, x.names)
    row[:worst], row[:at], row[:compared], row[:missing] = worst, at, compared, missing
    return (; row...)
end

# ---------------------------------------------------------------------------
# the coverage table (docs/src/dev/corpus.md, section "XMILE export"):
#   XMILE_WRITE=1 julia --project=. test/xmile_corpus.jl

const XMILE_MD_BEGIN = "<!-- xmile-export:begin -->"
const XMILE_MD_END = "<!-- xmile-export:end -->"

_xrt_short(s; n = 150) = (m = replace(strip(String(s)), r"\s+" => " "); length(m) > n ? first(m, n) * "…" : m)

"""
    xmile_row(name, project) -> NamedTuple

One line of the table: exported (with how many warnings), imported by Python
PySD, both run, results equal (largest relative difference), notes.
"""
function xmile_row(name, project)
    r = try
        xmile_roundtrip(project)
    catch e
        return (; model = name, exported = "no", warnings = "", imported = "n/a", results = "n/a",
                notes = _xrt_short("export: " * sprint(showerror, e)))
    end
    notes = String[]
    x = r.export
    warns = [(haskey(n, "variable") ? "`$(n["variable"])`: " : "") * _xrt_short(n["message"]; n = 80)
             for n in x.notes if n["severity"] == "warning"]
    append!(notes, first(warns, 3))
    length(warns) > 3 && push!(notes, "and $(length(warns) - 3) more warnings")
    append!(notes, _xrt_short.(r.notes))
    res = !r.runs ? "n/a" : r.worst <= XMILE_RTOL && isempty(r.missing) ? "yes" : "no"
    r.runs && r.worst > 0 && push!(notes, "max rel diff $(round(r.worst; sigdigits = 3))" * (isempty(r.at) ? "" : " ($(r.at))"))
    r.runs && !isempty(r.missing) && push!(notes, "not in the import's results: " * join(first(r.missing, 5), ", ") *
                                                 (length(r.missing) > 5 ? " …" : ""))
    r.runs && push!(notes, "$(r.compared) columns compared")
    (; model = name, exported = "yes", warnings = string(r.warnings), imported = r.imported ? "yes" : "no",
     results = res, notes = join(notes, "; "))
end

function xmile_table(rows)
    io = IOBuffer()
    println(io, "| model | exported? | warnings | imported by Python PySD? | same results? | notes |")
    println(io, "|---|---|---|---|---|---|")
    for r in rows
        println(io, "| ", join((r.model, r.exported, r.warnings, r.imported, r.results, replace(r.notes, "|" => "\\|")), " | "), " |")
    end
    String(take!(io))
end

"Write (or replace) the XMILE section of docs/src/dev/corpus.md."
function write_xmile_md(rows; path = joinpath(@__DIR__, "..", "docs", "src", "dev", "corpus.md"))
    n(f) = count(r -> getfield(r, f) == "yes", rows)
    io = IOBuffer()
    println(io, XMILE_MD_BEGIN)
    println(io, "## XMILE export\n")
    println(io, "Each model is exported to XMILE (`export_xmile`), imported again with Python PySD's XMILE")
    println(io, "translator (`import_model`, the editor's import), and both are run; the results are compared at")
    println(io, "the original's saved times (largest relative difference, tolerance $(XMILE_RTOL)). Fixtures are")
    println(io, "the repository's DSL models; corpus models are first translated from their .mdl/XMILE file.")
    println(io, "Warnings name what the export wrote as a placeholder.\n")
    println(io, "Made by `test/xmile_corpus.jl` (`XMILE_WRITE=1 julia --project=. test/xmile_corpus.jl`) on $(Dates.today()).\n")
    println(io, "Totals: $(length(rows)) models; exported $(n(:exported)), imported $(n(:imported)), same results $(n(:results)).\n")
    print(io, xmile_table(rows))
    print(io, XMILE_MD_END)
    section = String(take!(io))
    text = isfile(path) ? read(path, String) : ""
    i, j = findfirst(XMILE_MD_BEGIN, text), findfirst(XMILE_MD_END, text)
    text = i === nothing || j === nothing ? rstrip(text) * "\n\n" * section * "\n" :
           text[1:first(i)-1] * section * text[last(j)+1:end]
    write(path, text)
end
