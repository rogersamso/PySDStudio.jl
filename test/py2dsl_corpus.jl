# The Python → DSL converter (src/python/py2dsl.py) over a corpus: the Python
# fixtures (test/fixtures/python) and PySD's own test models (tests/test-models of
# the PySD checkout in PYSDSTUDIO_PYTHONPATH). For every model:
#   .mdl/XMILE → .py (Python PySD's translator) → run with Python PySD
#   .py → DSL (the converter, without the original model) → run with PySD.jl
#   → the same results? (largest relative difference, the corpus round trip's tolerance)
#
#   flock …/julia.lock julia --project=. --startup-file=no test/py2dsl_corpus.jl
#
# With CORPUS_WRITE=1 the table goes into docs/src/dev/corpus.md (its own section).
# Needs Python PySD (PYSDSTUDIO_PYTHON, PYSDSTUDIO_PYTHONPATH).
using Test, PySDStudio, PySD, JSON3, Dates
const P = PySDStudio

const PY2DSL_RTOL = 1e-9          # as the corpus round trip (test_roundtrip_corpus.jl)
const PY2DSL_MARK = "<!-- py2dsl corpus -->"
const PY2DSL_FIXTURES = joinpath(@__DIR__, "fixtures", "python")
const PY2DSL_HELPER = joinpath(dirname(@__DIR__), "src", "python")

py2dsl_python() = get(ENV, "PYSDSTUDIO_PYTHON", "python3")
py2dsl_pythonpath() = get(ENV, "PYSDSTUDIO_PYTHONPATH", "")
py2dsl_testmodels() = (pp = py2dsl_pythonpath(); isempty(pp) ? "" : joinpath(pp, "tests", "test-models"))

"""The corpus: (name, file, translate?) — the Python fixtures, then PySD's test models."""
function py2dsl_models()
    out = Tuple{String,String,Bool}[]
    for f in sort(readdir(PY2DSL_FIXTURES))
        endswith(f, ".py") && f != "regenerate.py" && push!(out, ("fixtures/python/" * f, joinpath(PY2DSL_FIXTURES, f), false))
    end
    root = py2dsl_testmodels()
    isdir(root) || return out
    for sub in ("tests", "samples"), dir in sort(readdir(joinpath(root, sub); join = true))
        isdir(dir) || continue
        for f in sort(readdir(dir))
            ext = lowercase(splitext(f)[2])
            ext in (".mdl", ".xmile") || continue
            sub == "tests" && !startswith(f, "test_") && continue
            push!(out, ("$sub/$(basename(dir))/$f", joinpath(dir, f), true))
        end
    end
    out
end

# translate (when needed) and run every model with Python PySD, in one Python process
const PY2DSL_BATCH = raw"""
import sys, json, os, io, contextlib, warnings, subprocess
warnings.filterwarnings("ignore")
sys.path.insert(0, sys.argv[2])
import pysd, pysd_model
jobs = json.load(open(sys.argv[1]))
for j in jobs:
    f = j["file"]
    err = io.StringIO()
    try:
        with contextlib.redirect_stderr(err), contextlib.redirect_stdout(err):
            if j["translate"]:
                # PySD's own command line translates .mdl and XMILE alike (the .py next to the model)
                subprocess.run([sys.executable, "-m", "pysd", "--translate", f], check=True,
                               stdout=subprocess.DEVNULL, stderr=subprocess.STDOUT)
                try:
                    # the same model through PySD's Julia translator, for comparison
                    ref = pysd.translate_to_julia(f, backend="dsl", split_views=True)
                    j["ref"] = os.path.join(os.path.dirname(f), str(ref)) if not os.path.isabs(str(ref)) else str(ref)
                except Exception as e:
                    j["referror"] = repr(e)[:200]
                f = os.path.splitext(f)[0] + ".py"
        j["py"] = f
    except Exception as e:
        j["error"] = "Python PySD can't translate it: " + repr(e)[:200]
        continue
    req = os.path.join(j["dir"], "request.json")
    with open(req, "w") as q:
        json.dump({"params": {}, "time": {}, "ids": []}, q)
    with contextlib.redirect_stderr(err), contextlib.redirect_stdout(err):
        code = pysd_model.run(f, req, os.path.join(j["dir"], "results.json"))
    if code != 0:
        lines = [l for l in err.getvalue().splitlines() if l.strip()]
        j["error"] = "Python PySD can't run it: " + (lines[-1] if lines else "?")[:200]
json.dump(jobs, open(sys.argv[1], "w"))
"""

function py2dsl_python_runs(models)
    work = mktempdir()
    jobs = Any[]
    for (k, (name, file, translate)) in enumerate(models)
        dir = joinpath(work, string(k))
        mkpath(dir)
        # a copy of the model's folder: the translator and the runs write next to the model
        cp(dirname(file), joinpath(dir, "model"))
        push!(jobs, Dict("name" => name, "file" => joinpath(dir, "model", basename(file)),
                         "translate" => translate, "dir" => dir))
    end
    jf = joinpath(work, "jobs.json")
    write(jf, JSON3.write(jobs))
    cmd = `$(py2dsl_python()) -c $PY2DSL_BATCH $jf $PY2DSL_HELPER`
    pp = join(filter(!isempty, [py2dsl_pythonpath(), get(ENV, "PYTHONPATH", "")]), ':')
    isempty(pp) || (cmd = addenv(cmd, "PYTHONPATH" => pp))
    run(pipeline(cmd; stdout = devnull, stderr = devnull))
    JSON3.read(read(jf, String))
end

function py2dsl_load(main)
    mod = Module(gensym(:py2dsl))
    Core.eval(mod, :(include(p) = Base.include($mod, p)))
    Base.include(mod, main)
    Base.invokelatest(m -> only(getfield(m, n) for n in names(m; all = true)
                                if isdefined(m, n) && getfield(m, n) isa PySD.Model), mod)
end

# an element label as the DSL's (cleaned, as PySD's identifiers): "Entry 1,B" → "entry_1,b"
py2dsl_label(l) = join((strip(replace(replace(lowercase(x), r"[^a-z0-9]" => "_"), r"_+" => "_"), '_')
                        for x in split(l, ',')), ',')

# the largest relative difference between the Python and the Julia results, by
# variable and element (elements by label, else by position), and how many series were compared
function py2dsl_compare(py::P.PyResults, r)
    length(py.time) == length(r.time) && all(isapprox.(py.time, r.time; rtol = 1e-12)) ||
        return (Inf, "the saved times differ ($(length(py.time)) and $(length(r.time)))", 0)
    worst, at, n = 0.0, "", 0
    for id in py.ids
        var = get(r.model.byname, Symbol(id), get(r.model.byname, Symbol(id * "_var"), nothing))
        var === nothing && continue
        es = P._runs_element_series(r, var)
        es === nothing && continue
        byl = Dict(l => ys for (l, ys) in es)
        pairs_ = if all(l -> haskey(byl, py2dsl_label(l)), py.elements[id])
            [(xs, byl[py2dsl_label(l)]) for (l, xs) in zip(py.elements[id], py.values[id])]
        elseif length(es) == length(py.values[id])
            [(xs, ys) for ((_, ys), xs) in zip(es, py.values[id])]
        else
            return (Inf, "$id: $(length(py.values[id])) elements in Python, $(length(es)) in Julia", n)
        end
        for (xs, ys) in pairs_
            n += 1
            for (x, y) in zip(xs, ys)
                y isa Real || continue
                (isnan(x) && isnan(y)) && continue
                x == y && continue
                d = abs(x - y) / max(abs(x), abs(y), 1e-12)
                d > worst && ((worst, at) = (d, id))
            end
        end
    end
    worst, at, n
end

_py2dsl_short(msg; n = 150) = (m = replace(strip(String(msg)), r"\s+" => " ", "|" => "\\|"); length(m) > n ? first(m, n) * "…" : m)

function py2dsl_row(job)
    row = Dict{Symbol,Any}(:model => String(job["name"]), :variables => 0, :converted => 0,
                           :runs => "n/a", :results => "n/a", :translator => "n/a", :notes => String[])
    note(s) = push!(row[:notes], _py2dsl_short(s))
    if haskey(job, "error") && !haskey(job, "py")
        note(job["error"])
        return (; row...)
    end
    pyres = haskey(job, "error") ? nothing :
        P.py_results(Dict("doc" => Dict("dimensions" => Any[])), read(joinpath(String(job["dir"]), "results.json"), String))
    # PySD's Julia translator on the original model: does PySD.jl give Python's results there?
    if pyres !== nothing && haskey(job, "ref") && isfile(String(job["ref"]))
        row[:translator] = try
            w, _, _ = py2dsl_compare(pyres, Base.invokelatest(run_model, py2dsl_load(String(job["ref"]))))
            w <= PY2DSL_RTOL ? "yes" : "no"
        catch
            "no"
        end
    end
    py = String(job["py"])
    main, report = try
        P.python_to_dsl(py, joinpath(String(job["dir"]), "dsl"))
    catch e
        note("not converted: " * (e isa P.PythonModelError ? e.msg * ": " * last(split(string(e.details), '\n')) : sprint(showerror, e)))
        return (; row...)
    end
    row[:variables] = report["variables"]
    row[:converted] = report["converted"]
    for p in report["placeholders"]
        note("`$(p["id"])`: $(p["reason"])")
    end
    isempty(report["placeholders"]) || return (; row...)
    r = try
        Base.invokelatest(run_model, py2dsl_load(main))
    catch e
        row[:runs] = "no"
        note("doesn't run: " * sprint(showerror, e isa LoadError ? e.error : e))
        pyres === nothing && note(job["error"])
        return (; row...)
    end
    row[:runs] = "yes"
    if pyres === nothing
        note(job["error"])
        return (; row...)
    end
    worst, at, n = py2dsl_compare(pyres, r)
    row[:results] = worst <= PY2DSL_RTOL ? "yes" : "no"
    worst == 0 || note("max rel diff $(round(worst; sigdigits = 3))" * (isempty(at) ? "" : " ($at)"))
    (; row...)
end

function py2dsl_table(rows)
    io = IOBuffer()
    println(io, "| model | variables | converted | runs? | results equal? | translator equal? | notes |")
    println(io, "|---|---|---|---|---|---|---|")
    for r in rows
        println(io, "| ", join((r.model, r.variables, r.converted, r.runs, r.results, r.translator, join(r.notes, "; ")), " | "), " |")
    end
    String(take!(io))
end

function py2dsl_totals(rows)
    vars, conv = sum(r.variables for r in rows), sum(r.converted for r in rows)
    read_ = count(r -> r.variables > 0, rows)
    full = count(r -> r.variables > 0 && r.variables == r.converted, rows)
    "Totals: $(length(rows)) models; converted $(read_) ($(full) of them completely); variables converted " *
        "$(conv) of $(vars) ($(vars == 0 ? 0 : round(100conv / vars; digits = 1)) %); run with PySD.jl " *
        "$(count(r -> r.runs == "yes", rows)); results equal $(count(r -> r.results == "yes", rows)) (PySD's Julia " *
        "translator, on the same models: $(count(r -> r.translator == "yes", rows)))."
end

const PY2DSL_READING = """
Reading the table:

- Where the results differ, PySD's Julia translator gives the same difference on the
  same model ("translator equal?" no): PySD.jl's numerics, not the conversion
  (ALLOCATE AVAILABLE and ALLOCATE BY PRIORITY, DELAY N with a delay time that
  changes, last digits of long sums near zero, a saving step that isn't a multiple
  of the time step). The other way round, "translator equal?" can say no where the
  translator declares an array's dimensions differently from the original (in another
  order, or over a range of its own), which this comparison doesn't line up, so it
  isn't a measure of the translator.
- Models that don't run need what isn't in the model: another model's results
  (`data(parents, …)`), or data files that aren't there (Python PySD can't run them
  either).
- Variables left as placeholders: macros, GET TIME VALUE relative to the model's
  time in other measures than the time unit, constants read from several places of a
  sheet inside an :EXCEPT: mask, INVERT MATRIX of more than two dimensions,
  `np.random`, positions compared with a plain numpy array, lookups that don't
  define every element.
"""

function py2dsl_write_md(rows, path = joinpath(@__DIR__, "..", "docs", "src", "dev", "corpus.md"))
    text = read(path, String)
    k = findfirst(PY2DSL_MARK, text)
    head = k === nothing ? rstrip(text) * "\n\n" : text[1:prevind(text, first(k))]
    open(path, "w") do io
        print(io, head)
        println(io, PY2DSL_MARK)
        println(io, "## Python → DSL converter\n")
        println(io, "Python PySD models (`.py`) converted to the DSL without the model they were translated")
        println(io, "from (`src/python/py2dsl.py`, \"Convert to PySD.jl\" when the `.mdl`/XMILE file isn't next")
        println(io, "to the `.py`): the Python fixtures (`test/fixtures/python`) and PySD's own test models")
        println(io, "(`tests/test-models` of the PySD checkout, MIT), translated to `.py` by Python PySD and run")
        println(io, "with it; the converted model run with PySD.jl and the results compared, variable by")
        println(io, "variable and element by element (largest relative difference, tolerance $(PY2DSL_RTOL)).")
        println(io, "A model with variables left as placeholders isn't run. \"translator equal?\" is the same")
        println(io, "comparison for the model translated from its original by PySD's Julia translator (as Import")
        println(io, "does): where it is \"no\" too, the difference is PySD.jl's, not the converter's.\n")
        println(io, "Made by `test/py2dsl_corpus.jl` (`CORPUS_WRITE=1 julia --project=. test/py2dsl_corpus.jl`)")
        println(io, "on $(Dates.today()), PySD $(py2dsl_pysd_version()).\n")
        println(io, py2dsl_totals(rows), "\n")
        println(io, PY2DSL_READING)
        print(io, py2dsl_table(rows))
    end
end

function py2dsl_pysd_version()
    cmd = `$(py2dsl_python()) -c "import pysd; print(pysd.__version__)"`
    pp = py2dsl_pythonpath()
    isempty(pp) || (cmd = addenv(cmd, "PYTHONPATH" => pp))
    try strip(read(cmd, String)) catch; "?" end
end

if abspath(PROGRAM_FILE) == @__FILE__
    models = py2dsl_models()
    only_ = get(ENV, "PY2DSL_ONLY", "")
    isempty(only_) || filter!(m -> occursin(only_, m[1]), models)
    jobs = py2dsl_python_runs(models)
    rows = []
    for j in jobs
        t0 = time()
        row = py2dsl_row(j)
        push!(rows, row)
        println(row.model, " | ", row.variables, " | ", row.converted, " | ", row.runs, " | ", row.results, " | ",
                row.translator, " | ", join(row.notes, "; "), " | ", round(time() - t0; digits = 1), " s")
        flush(stdout)
    end
    println(py2dsl_totals(rows))
    get(ENV, "CORPUS_WRITE", "") == "1" && py2dsl_write_md(rows)
end
