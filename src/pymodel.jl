# pymodel.jl — models translated by Python PySD (`.py`), opened read-only.
# See docs/src/dev/design.md §8 "Python PySD models".
#
# A Python project is a Project (§3.1) with `backend: "python"` and
# `python: {file, source, pysdVersion, notes}`. Its document is read by the
# helper `src/python/pysd_model.py structure` (Python's `ast`, without running
# the model) and mapped onto the usual Variables, so the map, lenses, modules,
# inspector and results work. Expressions are Python, shown as written
# (`x()` → `x`). Runs go through the helper's `run` (Python PySD's
# `model.run`). Operations that edit the model are refused; the layout, lenses
# and stories can change and are saved to `<name>.studio.json` next to the .py.
#
# Settings: PYSDSTUDIO_PYTHON (default "python3"), PYSDSTUDIO_PYTHONPATH.

"The helper script that reads and runs Python PySD models."
const PYTHON_HELPER = joinpath(@__DIR__, "python", "pysd_model.py")

"Operations allowed on a read-only (Python) project: they change only how it is drawn."
const VIEW_OPS = ("layout", "setLenses", "setStories")

const READ_ONLY_MESSAGE = "this is a Python PySD model, opened read-only: the editor can show and run it, " *
                          "not change it. Use \"Convert to PySD.jl\" to get a model you can edit"

"""
    PythonModelError(msg, details)

Reading or running a Python PySD model failed: Python missing, PySD missing,
or the model's code failed (`details` holds the end of Python's output).
"""
struct PythonModelError <: Exception
    msg::String
    details::Any
end
Base.showerror(io::IO, e::PythonModelError) =
    print(io, "PythonModelError: ", e.msg, e.details === nothing ? "" : "\n" * string(e.details))

"""
    is_python(project) -> Bool

Whether `project` is a Python PySD model (`backend: "python"`), read-only.
"""
is_python(p::AbstractDict) = get(p, "backend", "julia") == "python"

"""
    check_editable(project, ops)

Throw `ApiError(409)` when `project` is read-only (a Python model) and `ops`
holds an operation that edits the model (anything but layout, lenses and
stories).
"""
function check_editable(p::AbstractDict, ops)
    is_mtk(p) && return check_mtk_editable(p, ops)
    is_readonly(p) || return nothing
    for op in ops
        o = op isa AbstractDict ? get(op, "op", nothing) : nothing
        o in VIEW_OPS || throw(ApiError(409, "$(something(o, "?")): " * READ_ONLY_MESSAGE))
    end
    return nothing
end

# run the helper: (exitcode, stdout, stderr tail)
function _py_helper(args::Vector{String}; python::AbstractString, pythonpath::AbstractString)
    pp = join(filter(!isempty, [pythonpath, get(ENV, "PYTHONPATH", "")]), ':')
    cmd = `$python $PYTHON_HELPER $args`
    isempty(pp) || (cmd = addenv(cmd, "PYTHONPATH" => pp))
    out, err = IOBuffer(), IOBuffer()
    proc = try
        run(pipeline(ignorestatus(cmd); stdout = out, stderr = err))
    catch e
        throw(PythonModelError("Python can't be run (`$python`): set PYSDSTUDIO_PYTHON to a Python with PySD",
                               sprint(showerror, e)))
    end
    return proc.exitcode, String(take!(out)), _import_tail(String(take!(err)))
end

"""
    python_structure(file; python, pythonpath) -> JSON3.Object

What the helper reads from a Python PySD model `file` (components with
their metadata and expressions, subscripts, time, modules), in the file's
order. Python's standard library is enough: PySD need not be installed.
"""
function python_structure(file::AbstractString;
                          python::AbstractString = get(ENV, "PYSDSTUDIO_PYTHON", "python3"),
                          pythonpath::AbstractString = get(ENV, "PYSDSTUDIO_PYTHONPATH", ""))
    code, out, err = _py_helper(["structure", abspath(file)]; python, pythonpath)
    code == 0 || throw(PythonModelError("can't read $(basename(file)) as a Python PySD model", err))
    JSON3.read(out)
end

# a Julia-friendly name for a subscript range: "One Dimensional Subscript" → one_dimensional_subscript
function _py_ident(s::AbstractString)
    x = strip(replace(lowercase(s), r"[^\p{L}\p{N}_]+" => "_"), '_')
    isempty(x) && (x = "dim")
    isdigit(first(x)) && (x = "_" * x)
    String(x)
end

_py_pretty(s::AbstractString) = uppercasefirst(replace(s, '_' => ' '))

_py_value(x) = x === nothing ? nothing : x isa AbstractString ? String(x) : x

"""
    python_source(file) -> Union{String,Nothing}

The model the `.py` file was translated from, when it sits next to it with
the same name: `<name>.mdl`, `.xmile`, `.stmx` or `.itmx`.
"""
function python_source(file::AbstractString)
    dir, stem = dirname(abspath(file)), splitext(basename(file))[1]
    for ext in (".mdl", ".xmile", ".stmx", ".itmx")
        for e in (ext, uppercase(ext))
            f = joinpath(dir, stem * e)
            isfile(f) && return f
        end
    end
    return nothing
end

"""
    python_layout_file(project) -> String

Where a Python project's layout is saved: `<name>.studio.json` next to its `.py`.
"""
python_layout_file(p::AbstractDict) = readonly_layout_file(p)

"""
    readonly_file(project) -> String

The model file of a read-only project: the `.py` of a Python PySD model, the
main `.jl` of a ModelingToolkit one.
"""
readonly_file(p::AbstractDict) = get(p, "backend", "") == "mtk" ? p["mtk"]["file"] : p["python"]["file"]

"""
    readonly_layout_file(project) -> String

Where a read-only project's layout is saved: `<name>.studio.json` next to its file.
"""
readonly_layout_file(p::AbstractDict) =
    (f = readonly_file(p); joinpath(dirname(f), splitext(basename(f))[1] * ".studio.json"))

"""
    read_python_project(file; python, pythonpath) -> Dict

Open a model translated by Python PySD (`.py`), read-only: the Project
(docs/src/dev/design.md §3.1) with `backend = "python"`. The structure comes from
[`python_structure`](@ref); the layout from `<name>.studio.json` next to the
file, else from the original model's diagram when the `.mdl`/XMILE file is
next to it, else none (the map places it).

```julia
p = read_python_project("teacup.py")
p["backend"]                        # "python"
p["python"]["source"]               # "…/teacup.mdl" when it is there, else nothing
```
"""
function read_python_project(file::AbstractString;
                             python::AbstractString = get(ENV, "PYSDSTUDIO_PYTHON", "python3"),
                             pythonpath::AbstractString = get(ENV, "PYSDSTUDIO_PYTHONPATH", ""))
    isfile(file) || throw(ArgumentError("no such file: $file"))
    lowercase(splitext(file)[2]) == ".py" || throw(ArgumentError("$(basename(file)) is not a .py file"))
    file = abspath(file)
    s = python_structure(file; python, pythonpath)
    stem = String(s["name"])
    name = replace(stem, r"[^\p{L}\p{N}_]" => "_")
    (isempty(name) || isdigit(first(name))) && (name = "_" * name)

    # dimensions: the subscript ranges, a subrange when another range holds all its elements
    dims = Any[]
    dimname = Dict{String,String}()
    for (orig, els) in pairs(s["subscripts"])
        o = String(orig)
        id = _py_ident(o)
        while id in values(dimname)
            id *= "_"
        end
        dimname[o] = id
        d = Dict{String,Any}("name" => id, "elements" => Any[String(string(e)) for e in els])
        o == id || (d["description"] = o)
        push!(dims, d)
    end
    infer_subranges!(dims)

    # components: one per module of a model split in views, else one
    comps = Any[]
    compof = Dict{String,String}()          # module path "a/b" → component id
    taken = Set(String(c["id"]) for c in s["components"])
    freeid(x) = (while x in taken; x *= "_"; end; push!(taken, x); x)
    function walk(tree, path)
        for (k, v) in pairs(tree)
            p = [path; String(k)]
            if v isa AbstractDict
                walk(v, p)
            else
                c = Dict{String,Any}("id" => freeid(join(p, "_") * "_view"), "name" => nothing,
                                     "title" => _py_pretty(p[end]), "metadata" => Dict{String,Any}(),
                                     "file" => join(["modules_" * stem; p], '/') * ".py")
                length(p) > 1 && (c["group"] = join(_py_pretty.(p[1:end-1]), '/'))
                push!(comps, c)
                compof[join(p, '/')] = c["id"]
            end
        end
    end
    s["modules"] === nothing || walk(s["modules"], String[])
    _modpath(c) = c["module"] === nothing ? nothing : join(String.(c["module"]), '/')
    mainid = ""
    if isempty(comps) || any(c -> !haskey(compof, something(_modpath(c), "")), s["components"])
        mainid = freeid(name * "_view")
        pushfirst!(comps, Dict{String,Any}("id" => mainid, "name" => nothing, "title" => stem,
                                           "metadata" => Dict{String,Any}(), "file" => stem * ".py"))
    end

    # variables
    kinds = Dict(String(c["id"]) => (String(something(c["type"], "")), String(something(c["subtype"], "")))
                 for c in s["components"])
    vars = Any[]
    for c in s["components"]
        id = String(c["id"])
        comp = get(compof, something(_modpath(c), ""), mainid)
        t, st = kinds[id]
        v = Dict{String,Any}("id" => id, "name" => id, "component" => comp,
                             "dims" => Any[get(dimname, String(d), _py_ident(String(d))) for d in c["subscripts"]],
                             "unit" => String(something(c["units"], "")),
                             "title" => String(c["name"]))
        doc = c["doc"]
        doc === nothing || isempty(strip(doc)) || (v["description"] = String(doc))
        lim = c["limits"]
        if lim isa AbstractVector && length(lim) >= 2 && any(!isnothing, lim)
            v["limits"] = Any[_py_value(x) for x in lim]
        end
        extra = Dict{String,Any}("python" => Dict{String,Any}("type" => t, "subtype" => st))
        haskey(c, "object") && (extra["python"]["object"] = String(c["object"]))
        haskey(c, "operator") && (extra["operators"] = Any[String(c["operator"])])
        get(c, "nonnegative", false) === true && (v["nonnegative"] = true)
        v["extra"] = extra
        eq = String(c["equation"])
        if t == "Stateful" && st == "Integ" && haskey(c, "rate")
            v["kind"] = "stock"
            v["initialValue"] = String(c["initial"])
            v["rate"] = String(c["rate"])
            v["_terms"] = haskey(c, "inflows") ? (String.(c["inflows"]), String.(c["outflows"])) : nothing
        elseif t == "Stateful" && st == "Initial"
            v["kind"] = "initial"
            v["equation"] = eq
        elseif t == "Constant"
            v["kind"] = "parameter"
            v["value"] = eq
        elseif t == "Lookup"
            v["kind"] = "lookup"
            v["value"] = eq
        elseif t == "Data"
            v["kind"] = "data"
            v["value"] = eq
        else
            v["kind"] = "auxiliary"
            v["equation"] = eq
        end
        v["deps"] = Any[String(d) for d in c["deps"]]
        push!(vars, v)
    end
    # flows: the plain +/- terms of a stock's rate that are auxiliaries of its component
    byid = Dict(v["id"] => v for v in vars)
    for v in vars
        terms = pop!(v, "_terms", nothing)
        terms === nothing && continue
        ins, outs = terms
        all_ = [ins; outs]
        ok = !isempty(all_) && allunique(all_) && all(all_) do f
            w = get(byid, f, nothing)
            w !== nothing && w["component"] == v["component"] && w["kind"] in ("auxiliary", "flow") &&
                !haskey(w["extra"], "operators")
        end
        ok || continue
        v["inflows"], v["outflows"] = Any[ins...], Any[outs...]
        delete!(v, "rate")
        foreach(f -> byid[f]["kind"] = "flow", all_)
    end
    order = Dict(c["id"] => k for (k, c) in enumerate(comps))
    sort!(vars; by = v -> (order[v["component"]], v["name"]))

    tm = s["time"]
    num(k, default) = (x = get(tm, k, default); x isa Number ? x : String(x))
    dt = num("time_step", 1)
    saveat = num("saveper", dt)
    saveat == "time_step" && (saveat = dt)
    units = s["timeUnits"]
    tunit = String(something(get(units, "time_step", nothing), get(units, "final_time", nothing), ""))
    doc = Dict{String,Any}(
        "time" => Dict{String,Any}("start" => num("initial_time", 0), "stop" => num("final_time", 10),
                                   "dt" => dt, "saveat" => saveat, "unit" => tunit),
        "numerics" => "python", "dimensions" => dims, "units" => Any[], "inputs" => Any[],
        "components" => comps, "variables" => vars, "code" => Any[])
    source = python_source(file)
    project = Dict{String,Any}("format" => "pysdstudio/1", "name" => name, "path" => dirname(file),
                               "doc" => doc, "layout" => empty_layout(), "version" => 0, "dirty" => false,
                               "backend" => "python",
                               "python" => Dict{String,Any}("file" => file, "source" => source,
                                                            "pysdVersion" => _py_value(s["pysdVersion"]),
                                                            "notes" => Any[String(n) for n in s["notes"]]))
    lf = python_layout_file(project)
    if isfile(lf)
        project["layout"] = read_layout(lf)
        apply_subrange_choices!(doc["dimensions"], pop!(project["layout"], "subranges", nothing))
    elseif source !== nothing
        try
            project["layout"] = layout_from_source(source, project; names_tsv = nothing)
        catch e
            @debug "no layout from $source" exception = e
        end
    end
    project
end

"""
    python_code(project) -> Dict{String,String}

A Python project's code, for the code view: its `.py` file and the module
files, by path relative to its folder.
"""
function python_code(p::AbstractDict)
    file = p["python"]["file"]
    dir = dirname(file)
    files = Dict{String,String}()
    isfile(file) && (files[basename(file)] = read(file, String))
    for c in p["doc"]["components"]
        f = get(c, "file", nothing)
        f isa AbstractString || continue
        full = joinpath(dir, f)
        isfile(full) && (files[posix_path(f)] = read(full, String))
    end
    files
end

"""
    save_python_layout!(s, path; name, by) -> Dict

Save a Python project: only its layout, lenses and stories, into
`<name>.studio.json` next to the `.py` (the model itself is read-only).
"""
function save_python_layout!(s::Session, path = nothing; name = nothing, by::AbstractString = "?")
    res = lock(s.lock) do
        p = s.project
        dir = p["path"]
        if (path !== nothing && abspath(expanduser(String(path))) != abspath(dir)) ||
           (name !== nothing && name != p["name"])
            throw(ApiError(409, (is_mtk(p) ? "a ModelingToolkit model saves only its layout, next to its .jl file: " :
                                             "a Python PySD model saves only its layout, next to its .py file: ") *
                                "Convert to PySD.jl to save it as a PySD.jl project elsewhere or under another name"))
        end
        f = readonly_layout_file(p)
        write(f, layout_json(saved_layout(p)))
        q = copy(p)
        q["dirty"] = false
        q["version"] = p["version"] + 1
        s.project = q
        (dir, q["name"], [basename(f)], q["version"])
    end
    dir, nm, files, version = res
    emit!(s, "ops", Dict("ops" => Any[], "version" => version, "by" => by,
                         "patch" => Dict("dirty" => false, "path" => dir, "name" => nm)))
    Dict("path" => dir, "name" => nm, "files" => files)
end

"""
    python_to_dsl(file, folder; python, pythonpath) -> (main, report)

Convert a Python PySD model `file` to PySD.jl's DSL without the model it was
translated from: the helper's `convert` (`src/python/py2dsl.py`, Python's
`ast`; the model is never run) writes a project into `folder`. Returns its
main file and the report: `variables`, `converted`, `placeholders` (`[{id,
python, reason}]`: the variables written as `python"…"`, for the user to
finish) and `notes`.

```julia
main, report = python_to_dsl("teacup.py", mktempdir())
report["placeholders"]          # [] when everything converted
read_project(main)              # the PySD.jl project
```
"""
function python_to_dsl(file::AbstractString, folder::AbstractString;
                       python::AbstractString = get(ENV, "PYSDSTUDIO_PYTHON", "python3"),
                       pythonpath::AbstractString = get(ENV, "PYSDSTUDIO_PYTHONPATH", ""))
    isfile(file) || throw(ArgumentError("no such file: $file"))
    code, out, err = _py_helper(["convert", abspath(file), abspath(folder)]; python, pythonpath)
    code == 0 || throw(PythonModelError("can't convert $(basename(file)) to PySD.jl", err))
    report = JSON3.read(out, Dict{String,Any})
    return String(report["main"]), report
end

"""
    convert_python!(s; by) -> Dict

"Convert to PySD.jl": open the open Python project as a PySD.jl project. When
the model it was translated from is next to its `.py` (`python.source`, the
`.mdl`/XMILE file), that model is imported again ([`import_model`](@ref));
else the Python code itself is converted ([`python_to_dsl`](@ref)), into
`<name>_studio/<name>_dsl/` next to the `.py`, keeping the layout of the
Python project, and the variables it couldn't convert hold a placeholder with
an error. The runs of the Python model are kept, so they can be compared with
the PySD.jl runs. Returns the Project with `conversion`: `{from: "source" |
"python", file, variables, attention}` (`attention`: the ids of the variables
to finish). `ApiError(409)` when the project isn't a Python model.
"""
function convert_python!(s::Session; by::AbstractString = "?",
                         python::AbstractString = get(ENV, "PYSDSTUDIO_PYTHON", "python3"),
                         pythonpath::AbstractString = get(ENV, "PYSDSTUDIO_PYTHONPATH", ""))
    p = lock(() -> s.project, s.lock)
    is_translated(p) || throw(ApiError(409, "the open model is already a PySD.jl model"))
    file = readonly_file(p)
    source = python_source(file)
    is_mtk(p) && source === nothing && throw(ApiError(409,
        "a ModelingToolkit model is converted from the model it was translated from: put its .mdl or XMILE " *
        "file next to $(basename(file)), with the same name, or translate that model with backend = \"dsl\""))
    if source !== nothing
        project = try
            import_model(source; python, pythonpath)
        catch e
            e isa TranslationError && throw(ApiError(422, e.msg, e.details))
            rethrow()
        end
        conversion = Dict{String,Any}("from" => "source", "file" => source,
                                      "variables" => length(project["doc"]["variables"]), "attention" => Any[])
    else
        project = convert_python_code(p; python, pythonpath)
        conversion = pop!(project, "conversion")
    end
    project["name"] = p["name"]          # the other version of the same model: runs to compare
    out = copy(set_project!(s, project; by, keep_runs = true))
    out["conversion"] = conversion
    return out
end

"""
    carry_layout(from, to) -> Dict

The layout of project `from` for the variables `to` has too (same ids): their
nodes, flows, clouds and links, and the regions of the components they are in
(by the component each variable is in, in each project).
"""
function carry_layout(from::AbstractDict, to::AbstractDict)
    old = from["layout"]
    layout = empty_layout()
    ids = Set(String(v["id"]) for v in to["doc"]["variables"])
    newcomp = Dict(String(v["id"]) => String(v["component"]) for v in to["doc"]["variables"])
    compmap = Dict{String,String}()
    for v in from["doc"]["variables"]
        id = String(v["id"])
        haskey(newcomp, id) && get!(compmap, String(v["component"]), newcomp[id])
    end
    for (k, v) in get(old, "nodes", Dict())
        String(k) in ids || continue
        d = Dict{String,Any}(String(a) => b for (a, b) in v)
        r = get(d, "region", nothing)
        r === nothing || (haskey(compmap, String(r)) ? (d["region"] = compmap[String(r)]) : delete!(d, "region"))
        layout["nodes"][String(k)] = d
    end
    for (k, v) in get(old, "regions", Dict())
        haskey(compmap, String(k)) || continue
        d = Dict{String,Any}(String(a) => b for (a, b) in v)
        par = get(d, "parent", nothing)
        par === nothing || (haskey(compmap, String(par)) ? (d["parent"] = compmap[String(par)]) : delete!(d, "parent"))
        layout["regions"][compmap[String(k)]] = d
    end
    for (k, v) in get(old, "flows", Dict())
        String(k) in ids && (layout["flows"][String(k)] = v)
    end
    for (k, v) in get(old, "clouds", Dict())
        first(split(String(k), ':')) in ids && (layout["clouds"][String(k)] = v)
    end
    for (k, v) in get(old, "links", Dict())
        ends = split(String(k), "->")
        length(ends) == 2 && all(in(ids), ends) && (layout["links"][String(k)] = v)
    end
    for k in ("lenses", "stories")
        layout[k] = copy(get(old, k, Any[]))
    end
    layout
end

"""
    convert_python_code(project; python, pythonpath) -> Dict

The PySD.jl project of a Python project made from its code
([`python_to_dsl`](@ref)), in `<name>_studio/<name>_dsl/` next to its `.py`
(replaced when it is there), with the Python project's layout for the
variables it has, `dirty` (the layout isn't saved yet). `conversion` in it
says how it went (see [`convert_python!`](@ref)).
"""
function convert_python_code(p::AbstractDict;
                             python::AbstractString = get(ENV, "PYSDSTUDIO_PYTHON", "python3"),
                             pythonpath::AbstractString = get(ENV, "PYSDSTUDIO_PYTHONPATH", ""))
    file = p["python"]["file"]
    stem = splitext(basename(file))[1]
    folder = joinpath(dirname(file), stem * "_studio", stem * "_dsl")
    isdir(folder) && rm(folder; recursive = true)
    main, report = try
        python_to_dsl(file, folder; python, pythonpath)
    catch e
        e isa PythonModelError && throw(ApiError(422, e.msg, e.details))
        rethrow()
    end
    project = read_project(main)
    project["layout"] = carry_layout(p, project)
    project["dirty"] = true
    attention = Any[String(x["id"]) for x in report["placeholders"]]
    project["conversion"] = Dict{String,Any}("from" => "python", "file" => file,
                                             "variables" => report["variables"], "attention" => attention,
                                             "notes" => Any[String(n) for n in report["notes"]])
    project
end

# ---------------------------------------------------------------------------
# runs

"""
    PyResults

A run of a Python model: the saved `time`s and, per variable, its
dimensions (the project's names), element labels (`"a,b"`, first dimension
slowest; `""` for a scalar) and values per element (NaN for missing).
"""
struct PyResults
    time::Vector{Float64}
    ids::Vector{String}
    dims::Dict{String,Vector{String}}
    elements::Dict{String,Vector{String}}
    values::Dict{String,Vector{Vector{Float64}}}
end

"""
    run_python(project, params, time; python, pythonpath) -> PyResults

Run a Python project with Python PySD (`pysd.load`, `model.run(params = …)`):
`params` maps variable ids to a number, or to the numbers of an array (first
dimension slowest); `time` changes `start`, `stop`, `dt` or `saveat` (numbers).
"""
function run_python(project::AbstractDict, params::AbstractDict = Dict{String,Any}(),
                    time::AbstractDict = Dict{String,Any}();
                    python::AbstractString = get(ENV, "PYSDSTUDIO_PYTHON", "python3"),
                    pythonpath::AbstractString = get(ENV, "PYSDSTUDIO_PYTHONPATH", ""))
    dir = mktempdir()
    try
        req, res = joinpath(dir, "request.json"), joinpath(dir, "results.json")
        # (lookups have no values over time: Python PySD can't return them)
        ids = [String(v["id"]) for v in project["doc"]["variables"] if get(v, "kind", "") != "lookup"]
        write(req, JSON3.write(Dict("params" => params, "time" => time, "ids" => ids)))
        code, _, err = _py_helper(["run", project["python"]["file"], req, res]; python, pythonpath)
        code == 3 && throw(PythonModelError("PySD isn't installed for `$python` (set PYSDSTUDIO_PYTHON, or " *
                                            "PYSDSTUDIO_PYTHONPATH to a PySD checkout)", err))
        code == 0 || throw(PythonModelError("Python PySD couldn't run the model", err))
        py_results(project, read(res, String))
    finally
        rm(dir; recursive = true, force = true)
    end
end

"""
    py_results(project, json) -> PyResults

The results the helper's `run` wrote (JSON text), with the project's dimension names.
"""
function py_results(project::AbstractDict, json::AbstractString)
    x = JSON3.read(json)
    dimname = Dict(String(get(d, "description", d["name"])) => String(d["name"]) for d in project["doc"]["dimensions"])
    r = PyResults(Float64[t for t in x["time"]], String[], Dict(), Dict(), Dict())
    for v in x["variables"]
        id = String(v["id"])
        push!(r.ids, id)
        r.dims[id] = [get(dimname, String(d), String(d)) for d in v["dims"]]
        r.elements[id] = String.(v["elements"])
        r.values[id] = [Float64[y === nothing ? NaN : Float64(y) for y in ys] for ys in v["values"]]
    end
    r
end

function run_variables(project, r::PyResults)
    out = Dict{String,Any}[]
    for id in r.ids
        push!(out, Dict{String,Any}("id" => id, "dims" => r.dims[id], "elements" => r.elements[id]))
    end
    out
end

result_elements(r::PyResults) = sum((length(r.elements[id]) for id in r.ids); init = 0)

function run_series(r::PyResults, ids)
    series = Dict{String,Any}()
    for id in ids
        haskey(r.values, id) || continue
        series[id] = Dict{String,Any}(l => _runs_clean(ys) for (l, ys) in zip(r.elements[id], r.values[id]))
    end
    Dict{String,Any}("time" => r.time, "series" => series)
end

function export_table(r::PyResults)
    names = ["time"]
    cols = Any[r.time]
    for id in r.ids, (l, ys) in zip(r.elements[id], r.values[id])
        push!(names, isempty(l) ? id : "$id[$l]")
        push!(cols, ys)
    end
    names, cols
end

function export_long_csv(io::IO, r::PyResults)
    dimcols = String[]
    for id in r.ids, d in r.dims[id]
        d in dimcols || push!(dimcols, d)
    end
    col = Dict(n => k for (k, n) in enumerate(dimcols))
    println(io, join(_runs_csvfield.(["variable"; "element"; dimcols; "time"; "value"]), ','))
    times = [_runs_csvnum(t) for t in r.time]
    for id in r.ids
        vdims = [col[d] for d in r.dims[id]]
        for (label, ys) in zip(r.elements[id], r.values[id])
            cells = fill("", length(dimcols))
            for (k, part) in enumerate(splitelement(label))
                k <= length(vdims) && (cells[vdims[k]] = _runs_csvfield(part))
            end
            prefix = join([_runs_csvfield(id); _runs_csvfield(label); cells], ',')
            for i in eachindex(times)
                print(io, prefix, ',', times[i], ',', _runs_csvnum(ys[i]), '\n')
            end
        end
    end
end

# ---------------------------------------------------------------------------
# routes

route!("POST", "/api/project/convert") do req, params, s
    convert_python!(s; by = client_id(req))
end
