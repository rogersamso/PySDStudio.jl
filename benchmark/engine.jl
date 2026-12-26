# Times the engine's paths, as the web interface uses them, in a fresh Julia
# session: loading the package, studio() up to its first answers, then for
# each project opening it, encoding it as JSON, an edit (operation → patch),
# undo, checking the model, runs (the first one compiles the model), results
# and series, the exports and the events sent to many clients.
#
# usage:  julia -t auto --project=<an environment with PySDStudio and HTTP> benchmark/engine.jl [project …]
#
# A project is a folder (or main .jl) of a PySD.jl model, or a *.project.json
# fixture. Without any, it times test/fixtures/dsl/teacup, a synthetic model
# of 2,000 names (synthetic.jl, which runs), and the fixtures of 2,000
# variables, flat and in modules (they don't build: edits, JSON and checks only). Each line:
# the path, the seconds, the memory allocated (MiB) and, where it applies, a
# size (bytes of JSON, rows…).
t_load = @elapsed using PySDStudio
using PySDStudio: Session, open_project, plain, apply_ops!, undo!, check_project, submit_run, subscribe!,
                  runstore, run_series, run_variables, export_csv, export_long_csv, export_xlsx, emit!,
                  generate_code, studio, stop_studio, set_project!
using HTTP, JSON3

const REPO = dirname(@__DIR__)
const ROWS = Any[]

function row(name, f; size = nothing)
    s = @timed f()
    push!(ROWS, (name, s.time, s.bytes, size isa Function ? size(s.value) : size))
    println(rpad(name, 44), lpad(round(s.time; digits = 3), 10), " s", lpad(round(s.bytes / 2^20; digits = 1), 10), " MiB",
            ROWS[end][4] === nothing ? "" : "   " * string(ROWS[end][4]))
    flush(stdout)
    return s.value
end

println(rpad("using PySDStudio", 44), lpad(round(t_load; digits = 3), 10), " s")

# studio() up to the first answers (a placeholder UI: the engine's paths only)
ui = mktempdir()
write(joinpath(ui, "index.html"), "<!doctype html><title>PySDStudio</title>")
ENV["PYSDSTUDIO_UI"] = ui
token = "benchmark"
auth = ["Authorization" => "Bearer $token"]
url = Ref("")
row("studio() → first page", () -> begin
    server = studio(; port = parse(Int, get(ENV, "PYSDSTUDIO_BENCH_PORT", "0")), open = false, wait = false, warmup = false, token, info_file = nothing)
    url[] = "http://127.0.0.1:$(HTTP.port(server))"
    HTTP.get(url[] * "/")
end)
row("GET /api/project (empty)", () -> HTTP.get(url[] * "/api/project", auth))
row("GET /api/health", () -> HTTP.get(url[] * "/api/health", auth))

function load(path)
    endswith(path, ".project.json") && return plain(JSON3.read(read(path, String)))
    return open_project(path)
end

# an edit: an equation of an auxiliary (or flow) changed to itself plus zero
function an_edit(p)
    i = findfirst(v -> v["kind"] in ("auxiliary", "flow") && haskey(v, "equation") && isempty(v["dims"]), p["doc"]["variables"])
    i === nothing && return nothing
    v = p["doc"]["variables"][i]
    return Any[Dict{String,Any}("op" => "updateVariable", "id" => v["id"],
                                "set" => Dict{String,Any}("equation" => "(" * v["equation"] * ") + 0"))]
end

function run_and_wait(s)
    ch = subscribe!(s)
    id = submit_run(s)
    while true
        type, json = take!(ch)
        type == "run" || continue
        ev = JSON3.read(json)
        ev.run.id == id && ev.run.status in ("done", "error") || continue
        close(ch)
        ev.run.status == "error" && error(ev.run.error)
        return lock(() -> runstore(s).results[id], runstore(s).lock)
    end
end

function project_paths(path)
    name = basename(rstrip(path, '/'))
    println("\n== ", name)
    p = row("open (first)", () -> load(path); size = p -> "$(length(p["doc"]["variables"])) variables")
    p = row("open (again)", () -> load(path))
    s = Session(p)
    row("JSON of the project", () -> JSON3.write(s.project); size = length)
    row("HTTP open + GET /api/project", () -> begin
        isfile(path) && endswith(path, ".project.json") ? set_project!(PySDStudio.session(), load(path)) :
            HTTP.post(url[] * "/api/project/open", auth, JSON3.write(Dict("path" => abspath(path))))
        HTTP.get(url[] * "/api/project", auth)
    end; size = r -> length(r.body))
    row("generate code", () -> generate_code(s.project); size = f -> sum(length, values(f)))
    ops = an_edit(s.project)
    if ops !== nothing
        row("edit → patch (first)", () -> apply_ops!(s, ops))
        row("undo", () -> undo!(s))
        row("edit → patch (again)", () -> apply_ops!(s, ops))
        row("undo (again)", () -> undo!(s))
        row("POST /api/ops round trip", () -> HTTP.post(url[] * "/api/ops", auth, JSON3.write(Dict("ops" => ops))))
    end
    row("check model (build + units)", () -> check_project(s.project; session = s))
    row("check model (cached build)", () -> check_project(s.project; session = s))
    r = try
        row("first run (queue → done)", () -> run_and_wait(s); size = r -> "$(length(r.time)) times")
    catch e
        println(rpad("first run", 44), "  doesn't run: ", first(sprint(showerror, e), 120))
        return nothing
    end
    r = row("second run", () -> run_and_wait(s))
    ids = [String(v["id"]) for v in s.project["doc"]["variables"]]
    isempty(ids) && (ids = [String(v.name) for v in r.model.vars])
    row("run variables", () -> run_variables(s.project, r); size = length)
    row("series of every variable", () -> run_series(r, ids))
    row("JSON of those series", () -> JSON3.write(run_series(r, ids)); size = length)
    row("export CSV (wide)", () -> (io = IOBuffer(); export_csv(io, r); position(io)); size = identity)
    row("export CSV (long)", () -> (io = IOBuffer(); export_long_csv(io, r); position(io)); size = identity)
    row("export Excel", () -> (io = IOBuffer(); export_xlsx(io, r); position(io)); size = identity)
    # events: an edit's patch to 20 clients
    chans = [subscribe!(s; size = 16) for _ in 1:20]
    if ops !== nothing
        row("edit with 20 clients listening", () -> apply_ops!(s, ops))
    end
    row("event of the whole project to 20 clients", () -> emit!(s, "bench", Dict("project" => s.project)))
    foreach(close, chans)
    return nothing
end

# a runnable model of `n` names (synthetic.jl), as a project folder
include(joinpath(@__DIR__, "synthetic.jl"))
function synthetic_project(n)
    file = joinpath(mktempdir(), "synthetic_$n.jl")
    write(file, "using PySD, DimensionalData\n" * synthetic_model(n))
    return file
end

paths = isempty(ARGS) ? [joinpath(REPO, "test", "fixtures", "dsl", "teacup"),
                         synthetic_project(2000),
                         joinpath(REPO, "test", "fixtures", "synthetic-2000.project.json"),
                         joinpath(REPO, "test", "fixtures", "modules-2000.project.json")] : ARGS
for path in paths
    project_paths(path)
end
stop_studio()
println("\nmax RSS ", round(Sys.maxrss() / 2^30; digits = 2), " GiB")
