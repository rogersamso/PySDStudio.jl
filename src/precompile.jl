# What the engine does in a session, done once while Julia precompiles the
# package: requests through the router and their JSON, edits, undo, checking,
# building and running a small model, results, series and the exports, saving
# and opening a project. The code all that compiles is saved with the package,
# so `studio()` answers at once and the first run of a model compiles only what
# is the model's own (see docs/src/dev/performance.md).

using PrecompileTools: @setup_workload, @compile_workload

function _workload_request(s, method, target, body = nothing)
    req = HTTP.Request(method, target, ["Content-Type" => "application/json"],
                       body === nothing ? UInt8[] : Vector{UInt8}(JSON3.write(body)))
    resp = handle(s, req)
    resp.status < 300 || error("workload: $method $target answered $(resp.status): $(String(resp.body))")
    return resp
end

# The model run here is built in a module of the package's, as PySD's
# @precompile_model does (build_model makes a module for each build, which
# can't be written into while the package precompiles): the package keeps it,
# and with it its equations, which its compiled code needs. Its files are read
# as strings: a file `include`d while the package precompiles becomes a
# dependency of the package (gone with the temporary folder, the package
# would precompile again at every `using`). The project opened is read the same way.
baremodule WorkloadModel
using Base
end
baremodule WorkloadOpen
using Base
end

# (read as a string, relative to the main file's folder)
function _workload_load(dir)
    load(mod, rel) = Base.include_string(mod, read(joinpath(dir, rel), String), joinpath(dir, rel))
    return load
end

function _workload_model(project)
    dir = mktempdir()
    for (rel, text) in build_code(project)
        mkpath(dirname(joinpath(dir, rel)))
        write(joinpath(dir, rel), text)
    end
    load = _workload_load(dir)
    Core.eval(WorkloadModel, :(include(p) = $load($WorkloadModel, p)))
    return load(WorkloadModel, "$(project["name"]).jl")
end

function _workload()
    s = Session(empty_project("workload"))
    c = s.project["doc"]["components"][1]["id"]
    var(id, kind; kw...) = Dict{String,Any}("id" => id, "name" => id, "component" => c, "kind" => kind,
                                           "dims" => Any[], (String(k) => v for (k, v) in kw)...)
    ops = Any[
        Dict("op" => "setDimension", "dimension" => Dict("name" => "region", "elements" => ["north", "south"])),
        Dict("op" => "addVariable", "variable" => var("stock", "stock"; unit = "people", initialValue = "100",
                                                     inflows = Any[], outflows = Any["outflow"])),
        Dict("op" => "addVariable", "variable" => var("outflow", "flow"; unit = "people/yr",
                                                     equation = "stock * rate * effect(stock / 100)")),
        Dict("op" => "addVariable", "variable" => var("rate", "parameter"; unit = "1/yr", value = "0.1")),
        Dict("op" => "addVariable", "variable" => var("effect", "lookup"; unit = "",
                                                     value = "piecewise_linear(0 => 1.0, 1 => 0.8, 2 => 0.5)")),
        Dict("op" => "addVariable", "variable" => merge(var("share", "parameter"; unit = "", value = "[0.4, 0.6]"),
                                                       Dict{String,Any}("dims" => Any["region"]))),
        Dict("op" => "addVariable", "variable" => merge(var("by_region", "auxiliary"; unit = "people",
                                                           equation = "smooth(stock, 2) .* share"),
                                                       Dict{String,Any}("dims" => Any["region"]))),
    ]
    _workload_request(s, "POST", "/api/ops", Dict("ops" => ops))
    _workload_request(s, "POST", "/api/ops", Dict("ops" => Any[Dict("op" => "updateVariable", "id" => "rate",
                                                                      "set" => Dict("value" => "0.2"))]))
    _workload_request(s, "POST", "/api/undo")
    _workload_request(s, "POST", "/api/redo")
    _workload_request(s, "GET", "/api/project")
    _workload_request(s, "GET", "/api/project/code")
    _workload_request(s, "POST", "/api/expr/deps", Dict("expr" => "stock * rate"))
    m = _workload_model(s.project)
    Base.invokelatest(check_units, m)
    precompile(check_project, (Dict{String,Any},))
    r = Base.invokelatest(run_model, m; params = (; rate = 0.3))
    ids = [String(v["id"]) for v in s.project["doc"]["variables"]]
    JSON3.write(run_series(r, ids))
    JSON3.write(run_variables(s.project, r))
    result_elements(r)
    for writer in (export_csv, export_long_csv, export_xlsx)
        writer(IOBuffer(), r)
    end
    # saving and opening a project folder
    mktempdir() do dir
        write_project(s.project, joinpath(dir, "workload"))
        read_project(joinpath(dir, "workload"); into = WorkloadOpen, load = _workload_load(joinpath(dir, "workload")))
    end
    precompile(open_project, (String,))
    return nothing
end

@setup_workload begin
    @compile_workload begin
        _workload()
    end
end
