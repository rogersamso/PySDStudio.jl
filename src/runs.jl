# runs.jl — simulations of the open project: a queue, results in memory,
# series and export. See docs/src/dev/design.md §5 (POST/GET/DELETE /api/runs…).
#
# The runs live in the session: `s.cache["runs"]`, a `RunStore`. One run at a
# time (a worker task takes them from a queue); every change of a run's status
# emits a `run` event `{type: "run", run: RunRecord}`: queued → running →
# done | error, and `deleted` when it is deleted. A run builds the project as it was when the run was asked for
# (`build_model`, cached by the code's hash, so an unchanged model is built
# once), then `run_model`. The last `MAX_RUNS` runs are kept.
#
# A running run says how far it has got in its record: `phase` "building"
# (build_model), "starting" (run_model until its first step: mostly Julia
# compiling the model, the first time) and "stepping", with `progress` (the
# fraction of the time span done) and `at` (the time reached), from PySD.jl's
# progress (`run_model(…; progress = f)`), at most every PROGRESS_EVERY
# seconds. `startedAt` is when it started. A queued run can be
# cancelled at once; a running run of a PySD.jl model stops at its next
# progress call (status "cancelled"); a run of a Python or ModelingToolkit
# model finishes, and its results are dropped.

using XLSX: XLSX
using Tables: Tables

"How many runs a session keeps (the oldest finished ones go first)."
const MAX_RUNS = 50

"The least time between two progress events of a run, in seconds."
const PROGRESS_EVERY = 0.25

"A run stopped by `cancel_run!`."
struct RunCancelled <: Exception end

"""
    RunStore

A session's runs: `records` (RunRecords, docs/src/dev/design.md, oldest first),
`results` (id → PySD `Results`, for the runs that are done), the `queue` the
worker takes run ids from, and the `jobs` waiting in it (id → closure).
"""
mutable struct RunStore
    records::Vector{Dict{String,Any}}
    results::Dict{String,Any}
    jobs::Dict{String,Any}
    queue::Channel{String}
    worker::Union{Nothing,Task}
    lock::ReentrantLock
    counter::Int
    cancelled::Set{String}      # ids of runs asked to stop
end
RunStore() = RunStore(Dict{String,Any}[], Dict{String,Any}(), Dict{String,Any}(), Channel{String}(Inf),
                      nothing, ReentrantLock(), 0, Set{String}())

_runs_cancelled(st::RunStore, id) = lock(() -> id in st.cancelled, st.lock)
_runs_now() = Dates.format(Dates.now(Dates.UTC), dateformat"yyyy-mm-ddTHH:MM:SS") * "Z"

"""
    runstore(s::Session) -> RunStore

The session's runs (created the first time).
"""
runstore(s) = lock(() -> get!(RunStore, s.cache, "runs")::RunStore, s.lock)

_runs_record(st::RunStore, id) = (i = findfirst(r -> r["id"] == id, st.records); i === nothing ? nothing : st.records[i])

# what a run event and GET /api/runs show: a copy
_runs_public(rec) = Dict{String,Any}(k => v for (k, v) in rec)

function _runs_set_status!(s, st::RunStore, id, status; kw...)
    rec = lock(st.lock) do
        r = _runs_record(st, id)
        r === nothing && return nothing
        r["status"] = status
        for (k, v) in kw
            r[String(k)] = v
        end
        _runs_public(r)
    end
    rec === nothing || emit!(s, "run", Dict("type" => "run", "run" => rec))
    rec
end

"""
    submit_run(s; name, params, inputs, time) -> id

Queue a run of the session's project as it is now. `params`: Variable id →
number or numbers (an array's elements in the order of its element labels,
first dimension slowest); `inputs`: input name → `Dict("file" => …, "sheet" => …)`
(file relative to the project folder); `time`: TimeSettings to change.
"""
function submit_run(s; name = nothing, params = Dict{String,Any}(), inputs = Dict{String,Any}(),
                    time = Dict{String,Any}())
    project = deepcopy(s.project)
    _runs_check_params(project, params)
    if !isempty(time)
        bad = setdiff(keys(time), ("start", "stop", "dt", "saveat", "unit"))
        isempty(bad) || throw(ApiError(400, "time: unknown settings $(join(bad, ", "))"))
        merge!(project["doc"]["time"], time)
    end
    py, mtk = is_python(project), is_mtk(project)
    py && !isempty(inputs) && throw(ApiError(400, "inputs: a Python PySD model reads its own data files"))
    mtk && !isempty(inputs) && throw(ApiError(400, "inputs: a ModelingToolkit model reads its own data files"))
    ins = _runs_run_inputs(project, inputs)
    st = runstore(s)
    rec = lock(st.lock) do
        st.counter += 1
        id = "r$(st.counter)-" * randstring('a':'z', 4)
        label = py ? "Run $(st.counter) (Python)" : mtk ? "Run $(st.counter) (MTK)" : "Run $(st.counter)"
        r = Dict{String,Any}("id" => id, "name" => something(name, label),
                             "status" => "queued", "backend" => py ? "python" : mtk ? "mtk" : "julia",
                             "createdAt" => _runs_now(),
                             "params" => params)
        push!(st.records, r)
        st.jobs[id] = py ? () -> _runs_execute_python(s, st, id, project, params, time) :
                      mtk ? () -> _runs_execute_python(s, st, id, project, params, time; run = run_mtk) :
                           () -> _runs_execute(s, st, id, project, params, ins)
        _runs_public(r)
    end
    emit!(s, "run", Dict("type" => "run", "run" => rec))
    _runs_ensure_worker!(st)
    put!(st.queue, rec["id"])
    rec["id"]
end

function _runs_check_params(project, params)
    vars = project["doc"]["variables"]
    isempty(vars) && return     # (nothing to check against)
    kinds = Dict(String(v["id"]) => v["kind"] for v in vars)
    for (k, v) in params
        haskey(kinds, k) || throw(ApiError(400, "params: `$k` is not a variable of the model"))
        kinds[k] in ("parameter",) || throw(ApiError(400, "params: `$k` is a $(kinds[k]), not a parameter"))
        (v isa Real || (v isa AbstractVector && all(x -> x isa Real, v))) ||
            throw(ApiError(400, "params: `$k` must be a number or a list of numbers"))
    end
end

function _runs_run_inputs(project, inputs)
    folder = something(project["path"], pwd())
    pairs = Pair{Symbol,Any}[]
    for (k, v) in inputs
        (v isa AbstractDict && haskey(v, "file") && haskey(v, "sheet")) ||
            throw(ApiError(400, "inputs: `$k` must be {file, sheet}"))
        file = isabspath(v["file"]) ? v["file"] : joinpath(folder, v["file"])
        isfile(file) || throw(ApiError(400, "inputs: no file $(v["file"])"))
        push!(pairs, Symbol(k) => (file, String(v["sheet"])))
    end
    pairs
end

function _runs_ensure_worker!(st::RunStore)
    lock(st.lock) do
        (st.worker === nothing || istaskdone(st.worker)) || return
        # a thread of its own when there is one: the server stays responsive
        st.worker = Threads.@spawn for id in st.queue
            job = lock(() -> pop!(st.jobs, id, nothing), st.lock)
            job === nothing && continue          # deleted while queued
            try
                job()
            catch e
                @error "run $id" exception = (e, catch_backtrace())
            end
        end
    end
end

"""
    RunProgress(s, st, id)

What a run of a PySD.jl model gives `run_model` as `progress`:
`(fraction, t)` about every 1% of the steps become `run` events (`phase`
"stepping", `progress`, `at`), at most every `PROGRESS_EVERY` seconds; once the
run is cancelled it throws `RunCancelled` there, which stops the run.
"""
mutable struct RunProgress
    s::Any
    st::RunStore
    id::String
    last::Float64       # time() of the last event (0: none yet)
end
RunProgress(s, st, id) = RunProgress(s, st, id, 0.0)

function (p::RunProgress)(fraction, t)
    _runs_cancelled(p.st, p.id) && throw(RunCancelled())
    (fraction < 1 && time() - p.last < PROGRESS_EVERY) && return nothing
    p.last = time()
    _runs_set_status!(p.s, p.st, p.id, "running"; phase = "stepping", progress = round(fraction; digits = 4), at = t)
    return nothing
end

function _runs_execute(s, st::RunStore, id, project, params, ins)
    _runs_set_status!(s, st, id, "running"; phase = "building", startedAt = _runs_now())
    t0 = time()
    try
        m = build_model(project)
        p = _runs_model_params(m, params)
        inputs = (; (k => PySD.excel(f, sh) for (k, (f, sh)) in ins)...)
        _runs_cancelled(st, id) && throw(RunCancelled())
        _runs_set_status!(s, st, id, "running"; phase = "starting")
        r = Base.invokelatest(run_model, m; params = p, inputs, progress = RunProgress(s, st, id))
        secs = round(time() - t0; digits = 3)
        lock(st.lock) do
            _runs_record(st, id) === nothing || (st.results[id] = r)
        end
        _runs_set_status!(s, st, id, "done"; seconds = secs, times = length(r.time), elements = result_elements(r))
    catch e
        if e isa RunCancelled
            _runs_set_status!(s, st, id, "cancelled"; seconds = round(time() - t0; digits = 3))
        else
            msg = sprint(showerror, e)
            length(msg) > 4000 && (msg = msg[1:prevind(msg, 4000)] * " …")
            _runs_set_status!(s, st, id, "error"; error = msg, seconds = round(time() - t0; digits = 3))
        end
    end
    lock(() -> delete!(st.cancelled, id), st.lock)
    _runs_trim!(st)
end

# a run of a Python model, with Python PySD (pymodel.jl)
function _runs_execute_python(s, st::RunStore, id, project, params, time; run = run_python)
    _runs_set_status!(s, st, id, "running"; startedAt = _runs_now())
    t0 = Base.time()
    try
        r = run(project, params, time)
        _runs_cancelled(st, id) && throw(RunCancelled())      # (it ran to its end: dropped)
        secs = round(Base.time() - t0; digits = 3)
        lock(st.lock) do
            _runs_record(st, id) === nothing || (st.results[id] = r)
        end
        _runs_set_status!(s, st, id, "done"; seconds = secs, times = length(r.time), elements = result_elements(r))
    catch e
        if e isa RunCancelled
            _runs_set_status!(s, st, id, "cancelled"; seconds = round(Base.time() - t0; digits = 3))
        else
            msg = e isa PythonModelError ? e.msg * (e.details === nothing ? "" : "\n" * string(e.details)) :
                  e isa MtkModelError ? e.msg : sprint(showerror, e)
            length(msg) > 4000 && (msg = msg[1:prevind(msg, 4000)] * " …")
            _runs_set_status!(s, st, id, "error"; error = msg, seconds = round(Base.time() - t0; digits = 3))
        end
    end
    lock(() -> delete!(st.cancelled, id), st.lock)
    _runs_trim!(st)
end

# params for run_model: Variable ids (= the model's names, "comp.name" for a
# named component's) → numbers, arrays reshaped to the parameter's dims
function _runs_model_params(m, params)
    ps = Pair{Symbol,Any}[]
    for (k, v) in params
        var = get(m.byname, Symbol(k), nothing)
        var === nothing && error("`$k` is not a name of the model")
        if v isa Real
            push!(ps, Symbol(k) => Float64(v))
        else
            sz = Tuple(length(d) for d in var.dims)
            length(v) == prod(sz; init = 1) || error("`$k`: $(prod(sz; init = 1)) numbers needed, $(length(v)) given")
            push!(ps, Symbol(k) => _runs_unflat(Float64.(v), sz))
        end
    end
    (; ps...)
end

# numbers listed first dimension slowest (as the element labels) → an array
_runs_unflat(v::Vector{Float64}, sz::Tuple) =
    length(sz) <= 1 ? v : permutedims(reshape(v, reverse(sz)), reverse(1:length(sz)))

function _runs_trim!(st::RunStore)
    lock(st.lock) do
        while length(st.records) > MAX_RUNS
            i = findfirst(r -> r["status"] in ("done", "error", "cancelled"), st.records)
            i === nothing && break
            delete!(st.results, st.records[i]["id"])
            deleteat!(st.records, i)
        end
    end
end

# ---------------------------------------------------------------------------
# results

_runs_finite(x::Real) = isfinite(x) ? Float64(x) : nothing
_runs_finite(x) = nothing
_runs_clean(xs) = Union{Float64,Nothing}[_runs_finite(x) for x in xs]

_runs_isconstant(var) = var.kind in (:parameter, :constant)
_runs_tabular(x) = x isa Number || x isa AbstractArray{<:Number}
# a parameter's stored value (`r[name]` can't wrap an array of lookups in a DimArray)
_runs_stored(r, var) = getfield(r.par, var.id)

# (each dimension is a type of its own, and so each tuple of them: the helpers here go
# through them as values, so that Julia compiles them once, not again for each
# combination of dimensions of each name, seconds over the names of a large model)
_runs_dimlabels(@nospecialize(d)) = String[string(x) for x in parent(DimensionalData.lookup(d))]
_runs_dimname(@nospecialize(d)) = String(DimensionalData.name(d))
# a name's dimensions as a Vector{Any} (a loop over the tuple would be compiled for its type)
function _runs_dims(var)
    out = Any[]
    ds = var.dims
    for i in 1:nfields(ds)
        push!(out, getfield(ds, i))
    end
    out
end
_runs_size(var) = Tuple(Int[length(d) for d in _runs_dims(var)])

function _runs_labels(var)
    isempty(var.dims) && return [""]
    labels = [_runs_dimlabels(d) for d in _runs_dims(var)]
    vec([join((labels[k][I[k]] for k in eachindex(I)), ",")
         for I in (reverse(Tuple(J)) for J in CartesianIndices(reverse(_runs_size(var))))])
end

# an element's values over time (behind a function barrier: compiled for the arrays' type)
_runs_element(xs, I) = [y[I] for y in xs]

# a name's values at each saved time, the arrays as the run saved them (`r[name]`
# wraps each in a DimArray, a constructor compiled again for each combination of dimensions)
_runs_saved(r, var) = (i = r.index[var.name]; [s[i] for s in r.saved])

"""
    run_variables(project, r) -> Vector{Dict}

The names a run's results have values for, `{id, dims, elements}`: the
document's variables (in its order) that have values over time or a numeric
value (lookups and data series don't), or every such name of the model when
the document lists none.
"""
function run_variables(project, r)
    m = r.model
    ids = [String(v["id"]) for v in project["doc"]["variables"]]
    isempty(ids) && (ids = [String(v.name) for v in m.vars])
    out = Dict{String,Any}[]
    for id in ids
        var = get(m.byname, Symbol(id), nothing)
        var === nothing && continue
        _runs_isconstant(var) && !_runs_tabular(_runs_stored(r, var)) && continue
        push!(out, Dict{String,Any}("id" => id, "dims" => [_runs_dimname(d) for d in _runs_dims(var)],
                                    "elements" => _runs_labels(var)))
    end
    out
end

"""
    result_elements(r) -> Int

How many values a run's results have per saved time: the elements of every
name with numeric values (a scalar counts one). A wide export has this many
columns (and the time), a long one this many rows per time. The UI uses it to
tell whether an export fits in a spreadsheet.
"""
function result_elements(r)
    n = 0
    for var in r.model.vars
        _runs_isconstant(var) && !_runs_tabular(_runs_stored(r, var)) && continue
        n += prod(_runs_size(var); init = 1)
    end
    n
end

"""
    run_series(r, ids) -> Dict

`{time, series: {id: {elementLabel: values}}}` for the names `ids` (a scalar's
values under `""`; parameters repeat their value; NaN and Inf are `nothing`,
null in JSON). Names without values are left out.
"""
function run_series(r, ids)
    series = Dict{String,Any}()
    for id in ids
        var = get(r.model.byname, Symbol(id), nothing)
        var === nothing && continue
        es = _runs_element_series(r, var)
        es === nothing && continue
        series[id] = Dict{String,Any}(label => _runs_clean(ys) for (label, ys) in es)
    end
    Dict{String,Any}("time" => r.time, "series" => series)
end

# a name's values over time per element label (`""` for a scalar; parameters repeat their
# value), raw numbers; `nothing` for a name without numeric values (lookups, data series)
function _runs_element_series(r, var)
    n = length(r.time)
    c = _runs_isconstant(var)
    x = c ? _runs_stored(r, var) : _runs_saved(r, var)
    c && !_runs_tabular(x) && return nothing
    isempty(var.dims) && return ["" => (c ? fill(x, n) : x)]
    labels = _runs_labels(var)
    [labels[k] => (I = CartesianIndex(reverse(Tuple(J)));
                   c ? fill(parent(x)[I], n) : _runs_element(x, I))
     for (k, J) in enumerate(CartesianIndices(reverse(_runs_size(var))))]
end

"""
    export_table(r) -> (names, columns)

A run's results as a wide table: `time`, then a column per name and element
(`x[a,b]`), as PySD's Tables.jl interface gives them.
"""
function export_table(r)
    cols = Tables.columns(r)
    names = [String(n) for n in Tables.columnnames(cols)]
    names, [Tables.getcolumn(cols, i) for i in eachindex(names)]
end

_runs_csvfield(s::AbstractString) = occursin(r"[\",\n]", s) ? "\"" * replace(s, "\"" => "\"\"") * "\"" : s
_runs_csvnum(x) = x isa Real && isfinite(x) ? string(x) : x isa Real ? (isnan(x) ? "NaN" : x > 0 ? "Inf" : "-Inf") : string(x)
# the same, printed in place (a String per cell: millions of them for a large model)
_runs_printnum(io::IO, x) = x isa Real && isfinite(x) ? print(io, x) : print(io, _runs_csvnum(x))

"""
    export_csv(io, r)

Write a run's results as CSV (wide: a row per saved time).
"""
function export_csv(io::IO, r)
    names, cols = export_table(r)
    println(io, join(_runs_csvfield.(names), ','))
    for i in eachindex(r.time)
        for (k, c) in enumerate(cols)
            k > 1 && print(io, ',')
            _runs_printnum(io, c[i])
        end
        println(io)
    end
end

"""
    export_long_csv(io, r)

Write a run's results as a long ("tidy") CSV: one row per name, element and
saved time, with the columns `variable`, `element` (the element label, `a,b`),
one column per dimension of the model (the element of that dimension, empty
when the name doesn't have it), `time` and `value`. A large model's wide CSV
has tens of thousands of columns; this one has a few.

Temporary: this will be replaced by PySD.jl's `results_table`/`save_results`
once they are released.
"""
function export_long_csv(io::IO, r)
    vars = r.model.vars
    dimcols = String[]
    for v in vars, d in _runs_dims(v)
        n = _runs_dimname(d)
        n in dimcols || push!(dimcols, n)
    end
    col = Dict(n => k for (k, n) in enumerate(dimcols))
    println(io, join(_runs_csvfield.(["variable"; "element"; dimcols; "time"; "value"]), ','))
    times = [_runs_csvnum(t) for t in r.time]
    for v in vars
        es = _runs_element_series(r, v)
        es === nothing && continue
        vname = _runs_csvfield(String(v.name))
        vdims = [col[_runs_dimname(d)] for d in _runs_dims(v)]
        for (label, ys) in es
            cells = fill("", length(dimcols))
            for (k, part) in enumerate(splitelement(label))
                cells[vdims[k]] = _runs_csvfield(part)
            end
            _runs_long_rows(io, join([vname; _runs_csvfield(label); cells], ','), times, ys)
        end
    end
end

# an element's rows (behind a function barrier: compiled for the type of its values)
function _runs_long_rows(io, prefix, times, ys)
    for i in eachindex(times)
        print(io, prefix, ',', times[i], ',')
        _runs_printnum(io, ys[i])
        print(io, '\n')
    end
end

splitelement(label::AbstractString) = isempty(label) ? SubString{String}[] : split(label, ',')

const XLSX_MAX_COLUMNS = 16_000   # Excel's limit is 16384 columns a sheet

"""
    export_xlsx(io, r)

Write a run's results as an Excel workbook: sheet `results` (more sheets,
`results 2`…, when there are more columns than a sheet holds, each with the
time first). NaN and Inf are empty cells.
"""
function export_xlsx(io::IO, r)
    names, cols = export_table(r)
    clean = [Union{Missing,Float64}[x isa Real && isfinite(x) ? Float64(x) : missing for x in c] for c in cols[2:end]]
    tables = Tuple{String,Vector{Any},Vector{String}}[]
    for (k, rng) in enumerate(Iterators.partition(eachindex(clean), XLSX_MAX_COLUMNS))
        push!(tables, (k == 1 ? "results" : "results $k", Any[cols[1], clean[rng]...], ["time"; names[2:end][rng]]))
    end
    isempty(tables) && push!(tables, ("results", Any[cols[1]], ["time"]))
    XLSX.writetable(io, tables; overwrite = true)
end

# ---------------------------------------------------------------------------
# routes

function _runs_get_run(s, id)
    st = runstore(s)
    rec = lock(() -> _runs_record(st, id), st.lock)
    rec === nothing && throw(ApiError(404, "no run $id"))
    st, rec
end

function _runs_get_results(s, id)
    st, rec = _runs_get_run(s, id)
    r = lock(() -> get(st.results, id, nothing), st.lock)
    r === nothing && throw(ApiError(409, "run $id has no results (it is $(rec["status"]))"))
    rec, r
end

route!("POST", "/api/runs") do req, params, s
    body = json_body(req)
    name = get(body, "name", nothing)
    name isa Union{Nothing,AbstractString} || throw(ApiError(400, "`name` is a string"))
    ps = something(get(body, "params", nothing), Dict{String,Any}())
    ins = something(get(body, "inputs", nothing), Dict{String,Any}())
    tm = something(get(body, "time", nothing), Dict{String,Any}())
    (ps isa AbstractDict && ins isa AbstractDict && tm isa AbstractDict) ||
        throw(ApiError(400, "`params`, `inputs` and `time` are objects"))
    Dict("id" => submit_run(s; name, params = ps, inputs = ins, time = tm))
end

route!("GET", "/api/runs") do req, params, s
    st = runstore(s)
    lock(() -> [_runs_public(r) for r in st.records], st.lock)
end

route!("GET", "/api/runs/:id") do req, params, s
    st, rec = _runs_get_run(s, params["id"])
    out = lock(() -> _runs_public(rec), st.lock)
    r = lock(() -> get(st.results, params["id"], nothing), st.lock)
    out["variables"] = r === nothing ? Any[] : run_variables(s.project, r)
    out
end

route!("POST", "/api/runs/:id/series") do req, params, s
    body = json_body(req)
    ids = get(body, "ids", nothing)
    ids isa AbstractVector && all(x -> x isa AbstractString, ids) || throw(ApiError(400, "`ids`: a list of variable ids"))
    _, r = _runs_get_results(s, params["id"])
    run_series(r, ids)
end

"""
    cancel_run!(s, id) -> status

Stop run `id`: a queued one at once (status "cancelled"); a running one of a
PySD.jl model at its next progress call (then "cancelled"; meanwhile its
record has `cancelling = true`); a running one of a Python or ModelingToolkit
model when it ends, its results dropped. Returns the status then.
"""
function cancel_run!(s, id)
    st, rec = _runs_get_run(s, id)
    status = lock(st.lock) do
        r = rec["status"]
        r in ("queued", "running") || throw(ApiError(409, "run $id is $r: nothing to cancel"))
        push!(st.cancelled, id)
        r == "queued" && delete!(st.jobs, id)     # it won't start
        r
    end
    if status == "queued"
        lock(() -> delete!(st.cancelled, id), st.lock)
        _runs_set_status!(s, st, id, "cancelled"; seconds = 0.0)
        _runs_trim!(st)
        return "cancelled"
    end
    _runs_set_status!(s, st, id, "running"; cancelling = true)
    return "running"
end

route!("POST", "/api/runs/:id/cancel") do req, params, s
    Dict("status" => cancel_run!(s, params["id"]))
end

route!("DELETE", "/api/runs/:id") do req, params, s
    st, rec = _runs_get_run(s, params["id"])
    gone = lock(st.lock) do
        rec["status"] == "running" && push!(st.cancelled, params["id"])   # it stops where it can
        filter!(r -> r["id"] != params["id"], st.records)
        delete!(st.results, params["id"])
        delete!(st.jobs, params["id"])      # a queued run won't start
        g = _runs_public(rec)
        g["status"] = "deleted"
        g
    end
    # (a running run stops at its next progress call, or finishes; its results are dropped: it has no record)
    emit!(s, "run", Dict("type" => "run", "run" => gone))
    Dict("ok" => true)
end

"""
    clear_runs!(s)

Delete every run of the session (a `run` event with status `"deleted"` for each) and number
the next one 1 again: done when another model is opened, so its runs don't show with it. A
run still going finishes, but its results are dropped.
"""
function clear_runs!(s)
    haskey(s.cache, "runs") || return
    st = runstore(s)
    gone = lock(st.lock) do
        g = [(r = _runs_public(rec); r["status"] = "deleted"; r) for rec in st.records]
        foreach(r -> r["status"] == "running" && push!(st.cancelled, r["id"]), st.records)   # they stop where they can
        empty!(st.records)
        empty!(st.results)
        empty!(st.jobs)
        st.counter = 0
        g
    end
    for g in gone
        emit!(s, "run", Dict("type" => "run", "run" => g))
    end
end

route!("GET", "/api/runs/:id/export") do req, params, s
    q = query_params(req)
    format = get(q, "format", "csv")
    layout = get(q, "layout", "wide")
    rec, r = _runs_get_results(s, params["id"])
    fname = replace(rec["name"], r"[^\w\-. ]" => "_")
    if format == "csv"
        layout in ("wide", "long") || throw(ApiError(400, "layout: wide or long"))
        writer = layout == "long" ? export_long_csv : export_csv
        ctype = "text/csv; charset=utf-8"
    elseif format == "xlsx"
        writer = export_xlsx
        ctype = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    else
        throw(ApiError(400, "format: csv or xlsx"))
    end
    # a large model's export takes seconds: off the server's thread
    body = offload(() -> (io = IOBuffer(); writer(io, r); take!(io)))
    HTTP.Response(200, ["Content-Type" => ctype, "Cache-Control" => "no-store",
                        "Content-Disposition" => "attachment; filename=\"$fname.$format\""], body)
end

# ---------------------------------------------------------------------------
# warm-up

"""
    warmup()

Build, check, run and read back a tiny model in a throwaway session. `studio()` does it in the
background when it starts (with threads), so the user's first run doesn't also pay for compiling
the engine's and PySD.jl's code (about half a minute on a laptop).
"""
function warmup()
    s = Session(empty_project("warmup"))
    c = s.project["doc"]["components"][1]["id"]
    var(id, kind; kw...) = Dict{String,Any}("id" => id, "name" => id, "component" => c, "kind" => kind,
                                           "dims" => Any[], (String(k) => v for (k, v) in kw)...)
    apply_ops!(s, Any[
        Dict("op" => "addVariable", "variable" => var("stock", "stock"; unit = "people", initialValue = "100",
                                                     inflows = Any[], outflows = Any["outflow"])),
        Dict("op" => "addVariable", "variable" => var("outflow", "flow"; unit = "people/yr", equation = "stock * rate")),
        Dict("op" => "addVariable", "variable" => var("rate", "parameter"; unit = "1/yr", value = "0.1")),
    ])
    check_project(s.project; session = s)
    r = Base.invokelatest(run_model, build_model(s.project; session = s); params = (; rate = 0.2))
    JSON3.write(run_series(r, ["stock", "outflow", "rate"]))
    return nothing
end
