# Stand-ins for the engine's names (state.jl, document.jl, check.jl) that
# import.jl, sketch.jl and runs.jl use, so their tests run before the engine's
# files are merged. Test helper only: never included by the package.
#
# The shapes follow the engine's state.jl (Session, emit!, set_project!,
# route!, ApiError, json_body, plain, query_params, client_id, empty_layout);
# `read_project` and `build_model` are minimal: they include the translated
# main file and read what the import/run code needs (ids, names, titles, kinds,
# flows, dims, time), not the whole document.

using HTTP, JSON3, PySD, DimensionalData

struct ApiError <: Exception
    status::Int
    msg::String
    details::Any
end
ApiError(status::Integer, msg::AbstractString) = ApiError(Int(status), String(msg), nothing)

mutable struct Session
    project::Dict{String,Any}
    undo::Vector{Any}
    redo::Vector{Any}
    lock::ReentrantLock
    clients::Vector{Any}
    cache::Dict{String,Any}
    token::String
    server::Any
end
Session(project::Dict{String,Any} = Dict{String,Any}("doc" => Dict{String,Any}("variables" => Any[], "components" => Any[]))) =
    Session(project, Any[], Any[], ReentrantLock(), Any[], Dict{String,Any}(), "", nothing)

const SESSION = Ref{Session}()
session() = (isassigned(SESSION) || (SESSION[] = Session()); SESSION[])

function emit!(s::Session, type::String, payload)
    data = Dict{String,Any}(String(k) => v for (k, v) in pairs(payload))
    data["type"] = type
    json = JSON3.write(data)
    lock(s.lock) do
        for c in s.clients
            isopen(c) && put!(c, (type, json))
        end
    end
    nothing
end
function subscribe!(s::Session; size::Integer = 1024)
    c = Channel{Any}(size)
    lock(() -> push!(s.clients, c), s.lock)
    c
end
function set_project!(s::Session, project::Dict{String,Any}; by::AbstractString = "engine")
    lock(() -> (s.project = project), s.lock)
    emit!(s, "project", Dict("version" => get(project, "version", 0), "name" => project["name"],
                             "path" => project["path"], "by" => by))
    project
end

empty_layout() = Dict{String,Any}("format" => "pysdstudio-layout/1",
    "nodes" => Dict{String,Any}(), "flows" => Dict{String,Any}(), "clouds" => Dict{String,Any}(),
    "regions" => Dict{String,Any}(), "links" => Dict{String,Any}(), "lenses" => Any[], "stories" => Any[])

const ROUTES = Vector{Any}()
function route!(f, method::String, pattern::String)
    segs = split(strip(pattern, '/'), '/'; keepempty = false)
    entry = (method = uppercase(method), segments = String.(segs), handler = f, pattern = pattern)
    i = findfirst(r -> r.method == entry.method && r.pattern == pattern, ROUTES)
    i === nothing ? push!(ROUTES, entry) : (ROUTES[i] = entry)
    entry
end
function match_route(method::AbstractString, path::AbstractString)
    segs = split(strip(path, '/'), '/'; keepempty = false)
    for r in ROUTES
        length(r.segments) == length(segs) || continue
        params = Dict{String,String}()
        ok = true
        for (p, x) in zip(r.segments, segs)
            if startswith(p, ':')
                params[p[2:end]] = HTTP.URIs.unescapeuri(x)
            elseif p != x
                ok = false; break
            end
        end
        ok && r.method == uppercase(method) && return (r.handler, params)
    end
    (nothing, :notfound)
end
plain(x::JSON3.Object) = Dict{String,Any}(String(k) => plain(v) for (k, v) in pairs(x))
plain(x::AbstractDict) = Dict{String,Any}(String(k) => plain(v) for (k, v) in pairs(x))
plain(x::JSON3.Array) = Any[plain(v) for v in x]
plain(x::AbstractVector) = Any[plain(v) for v in x]
plain(x::AbstractString) = String(x)
plain(x) = x
function json_body(req::HTTP.Request)
    s = String(copy(req.body))
    isempty(strip(s)) && return Dict{String,Any}()
    plain(JSON3.read(s))
end
query_params(req::HTTP.Request) = Dict{String,String}(String(k) => String(v) for (k, v) in HTTP.URIs.queryparams(HTTP.URIs.URI(req.target)))
client_id(req::HTTP.Request) = (c = HTTP.header(req, "X-Client", ""); isempty(c) ? "?" : String(c))

# ---------------------------------------------------------------------------
# document.jl / check.jl stand-ins

_main_file(path) = isfile(path) ? path :
    only(f for f in readdir(path; join = true) if endswith(f, ".jl") && occursin("Model(", read(f, String)))

function _load_model(main)
    mod = Module(gensym(:stubmodel))
    Core.eval(mod, :(include(p) = Base.include($mod, p)))
    Core.eval(mod, :(using PySD, DimensionalData))
    Base.include(mod, main)
    Base.invokelatest(_find_model, mod)
end
function _find_model(mod)
    m = only(getfield(mod, n) for n in names(mod; all = true)
             if isdefined(mod, n) && getfield(mod, n) isa PySD.Model)
    sets = [(String(n), getfield(mod, n)) for n in names(mod; all = true)
            if isdefined(mod, n) && getfield(mod, n) isa PySD.EquationSet]
    m, sets
end

# the plain names added (+) and subtracted (-) in a rate expression
function _terms(ex, sign, ins, outs)
    if ex isa Symbol
        push!(sign > 0 ? ins : outs, String(ex))
    elseif Meta.isexpr(ex, :call) && ex.args[1] == :+
        foreach(a -> _terms(a, sign, ins, outs), ex.args[2:end])
    elseif Meta.isexpr(ex, :call) && ex.args[1] == :- && length(ex.args) == 2
        _terms(ex.args[2], -sign, ins, outs)
    elseif Meta.isexpr(ex, :call) && ex.args[1] == :-
        _terms(ex.args[2], sign, ins, outs); _terms(ex.args[3], -sign, ins, outs)
    end
end

"""Minimal stand-in for the engine's `read_project(path)`."""
function read_project(path::AbstractString)
    main = _main_file(path)
    m, sets = _load_model(main)
    vars = Any[]; comps = Any[]
    for (cid, set) in sets
        push!(comps, Dict{String,Any}("id" => cid, "name" => set.name === nothing ? nothing : String(set.name),
                                      "title" => get(set.metadata, :title, nothing), "metadata" => Dict{String,Any}()))
        rates = Dict{Symbol,Any}()
        for e in set.equations
            Meta.isexpr(e.lhs, :call) && e.lhs.args[1] == :∂t && (rates[e.lhs.args[2]] = e.rhs)
        end
        for d in set.declarations
            id = set.name === nothing ? String(d.name) : "$(set.name).$(d.name)"
            v = Dict{String,Any}("id" => id, "name" => String(d.name), "component" => cid,
                                 "dims" => [String(DimensionalData.name(x)) for x in d.dims], "unit" => "")
            t = get(d.metadata, :title, nothing)
            t === nothing || (v["title"] = t)
            if d.kind == :parameter
                v["kind"] = "parameter"
            elseif haskey(rates, d.name)
                ins, outs = String[], String[]
                _terms(rates[d.name], 1, ins, outs)
                v["kind"] = "stock"; v["inflows"] = ins; v["outflows"] = outs
            else
                v["kind"] = d.timevarying ? "auxiliary" : "initial"
            end
            push!(vars, v)
        end
    end
    flows = Set(Iterators.flatten([get(v, "inflows", String[]); get(v, "outflows", String[])] for v in vars))
    for v in vars
        v["kind"] == "auxiliary" && v["id"] in flows && (v["kind"] = "flow")
    end
    doc = Dict{String,Any}("time" => Dict{String,Any}("start" => m.t0, "stop" => m.tf, "dt" => m.dt,
                                                      "saveat" => m.saveat, "unit" => ""),
                           "numerics" => "julia", "dimensions" => Any[], "units" => Any[], "inputs" => Any[],
                           "components" => comps, "variables" => vars, "code" => Any[])
    Dict{String,Any}("format" => "pysdstudio/1", "name" => splitext(basename(main))[1],
                     "path" => isdir(path) ? path : dirname(path), "doc" => doc,
                     "layout" => empty_layout(), "version" => 0, "dirty" => false)
end

const _STUB_BUILDS = Dict{Any,Any}()

"""Minimal stand-in for the engine's `build_model(project)`: the translated
main file, built (time changes in `doc.time` are applied by rebuilding with
`Model`'s time keywords)."""
function build_model(project::AbstractDict)
    t = project["doc"]["time"]
    key = (project["path"], t["start"], t["stop"], t["dt"], t["saveat"])
    get!(_STUB_BUILDS, key) do
        m, sets = _load_model(_main_file(project["path"]))
        if (m.t0, m.tf, m.dt, m.saveat) == (t["start"], t["stop"], t["dt"], t["saveat"])
            m
        else
            Base.invokelatest(PySD.Model, (s for (_, s) in sets)...;
                time = t["start"]:t["dt"]:t["stop"], saveat = t["saveat"], time_unit = m.time_unit,
                inputs = m.inputs)
        end
    end
end

# ops.jl/document.jl stand-in (engine: exported `group_by_title_prefix!`):
# when most component titles have a module prefix ("ENERGY-SUPPLY-Nuclear"),
# group = the prefix path ("Energy/Supply", ALL CAPS Title-cased), title = the rest.
function group_by_title_prefix!(project)
    comps = [c for c in project["doc"]["components"] if get(c, "title", nothing) isa AbstractString]
    isempty(comps) && return project
    best = argmax(sep -> count(c -> occursin(sep, c["title"]), comps), ['-', ':', '.'])
    count(c -> occursin(best, c["title"]), comps) * 2 > length(comps) || return project
    tc(s) = (s = strip(s); all(ch -> !islowercase(ch), s) ? uppercasefirst(lowercase(s)) : s)
    for c in comps
        parts = split(c["title"], best)
        length(parts) >= 2 || continue
        c["group"] = join(tc.(parts[1:end-1]), '/')
        c["title"] = String(strip(parts[end]))
    end
    project
end
