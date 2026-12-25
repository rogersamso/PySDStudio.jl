# The engine's state: the open project, undo/redo, the clients listening for
# events, the build cache, and the registry of HTTP routes.
#
# Routes: every file registers its routes at load time with a top-level
# `route!(method, pattern) do req, params, s … end` (they are kept in `ROUTES`,
# precompiled with the package). server.jl dispatches every /api request through
# `ROUTES`, after checking the token. A handler returns a JSON-able value (sent
# as 200 JSON) or an `HTTP.Response`; it throws `ApiError(status, msg)` for an
# error answer.

"""
    ApiError(status, msg[, details])

An error answer of the HTTP API: `status` with body `{error: msg, details}`.
Throw it from a route handler.
"""
struct ApiError <: Exception
    status::Int
    msg::String
    details::Any
end
ApiError(status::Integer, msg::AbstractString) = ApiError(Int(status), String(msg), nothing)
Base.showerror(io::IO, e::ApiError) = print(io, "ApiError ", e.status, ": ", e.msg)

"""
    Session

The engine's state: the open `project` (Project JSON of docs/src/dev/design.md §3.1,
`Dict{String,Any}` with String keys), the `undo`/`redo` stacks (snapshots),
the `clients` that receive events (SSE streams or `Channel`s), a `lock`
serialising changes, and `cache` (builds, by the hash of their code; other
parts may keep their own keys there, prefixed with their name). `saved` is the
depth of the undo stack at which the project is as saved (or as opened), `-1`
when that state can't come back: undo and redo then tell whether the project
is dirty.
"""
mutable struct Session
    project::Dict{String,Any}
    undo::Vector{Any}
    redo::Vector{Any}
    lock::ReentrantLock
    clients::Vector{Any}
    cache::Dict{String,Any}
    token::String
    server::Any
    saved::Int
end

Session(project::Dict{String,Any} = empty_project("model")) =
    Session(project, Any[], Any[], ReentrantLock(), Any[], Dict{String,Any}(), "", nothing,
            get(project, "dirty", false) === true ? -1 : 0)

"The engine's one session (see [`session`](@ref))."
const SESSION = Ref{Session}()

"""
    session() -> Session

The engine's session, created (with an empty project) the first time.
"""
function session()
    isassigned(SESSION) || (SESSION[] = Session())
    return SESSION[]
end

# ---------------------------------------------------------------------------
# events

"""
    emit!(s::Session, type::String, payload)

Send an event of `type` to every client: an SSE `event: type` whose data is
`payload` as JSON, with `"type" => type` added. Clients that are gone are
dropped.
"""
function emit!(s::Session, type::String, payload)
    data = Dict{String,Any}(String(k) => v for (k, v) in pairs(payload))
    data["type"] = type
    json = JSON3.write(data)
    lock(s.lock) do
        filter!(s.clients) do c
            try
                _send_event(c, type, json)
                true
            catch
                false
            end
        end
    end
    return nothing
end

_send_event(c::HTTP.SSEStream, type, json) =
    isopen(c) ? write(c, HTTP.SSEEvent(json; event = type)) : error("closed")
_send_event(c::Channel, type, json) =
    isopen(c) ? put!(c, (type, json)) : error("closed")

"""
    subscribe!(s::Session; size = 1024) -> Channel

A channel that receives `(type, json)` for every event (tests, in-process
clients). Close it to unsubscribe.
"""
function subscribe!(s::Session; size::Integer = 1024)
    c = Channel{Any}(size)
    lock(() -> push!(s.clients, c), s.lock)
    return c
end

"""
    set_project!(s::Session, project::Dict{String,Any}; by = "engine")

Replace the open project, clear undo and redo, and emit a light `project`
event `{version, name, path, by}`: clients fetch the project with
`GET /api/project` (a large model is megabytes of JSON, too much for one SSE
message on a slow client). `project["version"]` continues from the replaced
project's (it never goes backwards while the server runs), so a client can
tell a project it already holds from a new one by the version alone.

The runs of the previous project are deleted when the new one is another
model, but kept with `keep_runs`, and when it is the other version of the
same model (the same name, one a Python PySD model and the other a PySD.jl
one), so the two can be compared.
"""
function set_project!(s::Session, project::Dict{String,Any}; by::AbstractString = "engine",
                      keep_runs::Bool = false)
    other = lock(s.lock) do
        old = s.project
        project["version"] = max(Int(get(project, "version", 0)), Int(old["version"]) + 1)
        s.project = project
        empty!(s.undo)
        empty!(s.redo)
        s.saved = get(project, "dirty", false) === true ? -1 : 0
        # another model (not the same project opened again): its runs don't belong to this one,
        # unless it is the other version (Python PySD / PySD.jl) of the same model: runs to compare
        other_version = project["name"] == old["name"] && get(project, "backend", "julia") != get(old, "backend", "julia")
        !keep_runs && !other_version &&
            (project["path"] === nothing || project["path"] != old["path"] || project["name"] != old["name"])
    end
    other && clear_runs!(s)
    emit!(s, "project", project_event(project, by))
    return project
end

"The light payload of a `project` event (docs/src/dev/design.md §5)."
project_event(project::AbstractDict, by::AbstractString) =
    Dict{String,Any}("version" => project["version"], "name" => project["name"],
                     "path" => project["path"], "by" => String(by))

"""
    empty_project(name) -> Dict{String,Any}

A new project: an empty model `name` with one unnamed component, time 0:1:100
in years.
"""
function empty_project(name::AbstractString)
    Base.isidentifier(name) || throw(ArgumentError("`$name` is not a valid Julia name"))
    view = name == "equations" ? "equations_view" : "equations"
    doc = Dict{String,Any}(
        "time" => Dict{String,Any}("start" => 0, "stop" => 100, "dt" => 1, "saveat" => 1, "unit" => "yr"),
        "numerics" => "julia",
        "dimensions" => Any[], "units" => Any[], "inputs" => Any[],
        "components" => Any[Dict{String,Any}("id" => view, "name" => nothing, "metadata" => Dict{String,Any}())],
        "variables" => Any[], "code" => Any[])
    return Dict{String,Any}("format" => "pysdstudio/1", "name" => String(name), "path" => nothing,
                            "doc" => doc, "layout" => empty_layout(), "version" => 0, "dirty" => false)
end

"An empty layout (docs/src/dev/design.md §3.3)."
empty_layout() = Dict{String,Any}("format" => "pysdstudio-layout/1",
    "nodes" => Dict{String,Any}(), "flows" => Dict{String,Any}(), "clouds" => Dict{String,Any}(),
    "regions" => Dict{String,Any}(), "links" => Dict{String,Any}(), "lenses" => Any[], "stories" => Any[])

# ---------------------------------------------------------------------------
# routes

"""
    ROUTES

The HTTP API's routes: `(method, segments, handler, pattern)`, registered with
[`route!`](@ref).
"""
const ROUTES = Vector{Any}()

"""
    route!(f, method::String, pattern::String)

Register `f(req::HTTP.Request, params::Dict{String,String}, s::Session)` for
`method` and `pattern` (`"/api/runs/:id/series"`: `:id` matches one path
segment, given in `params["id"]`). `f` returns a JSON-able value (200 JSON) or
an `HTTP.Response`, or throws [`ApiError`](@ref). Registering the same method
and pattern again replaces the handler.
"""
function route!(f, method::String, pattern::String)
    segs = split(strip(pattern, '/'), '/'; keepempty = false)
    entry = (method = uppercase(method), segments = String.(segs), handler = f, pattern = pattern)
    i = findfirst(r -> r.method == entry.method && r.pattern == pattern, ROUTES)
    i === nothing ? push!(ROUTES, entry) : (ROUTES[i] = entry)
    return entry
end

"""
    match_route(method, path) -> (handler, params) | (nothing, :notfound | :method)

The route for `method` and `path`.
"""
function match_route(method::AbstractString, path::AbstractString)
    segs = split(strip(path, '/'), '/'; keepempty = false)
    pathmatch = false
    for r in ROUTES
        length(r.segments) == length(segs) || continue
        params = Dict{String,String}()
        ok = true
        for (p, x) in zip(r.segments, segs)
            if startswith(p, ':')
                params[p[2:end]] = HTTP.URIs.unescapeuri(x)
            elseif p != x
                ok = false
                break
            end
        end
        ok || continue
        pathmatch = true
        r.method == uppercase(method) && return (r.handler, params)
    end
    return (nothing, pathmatch ? :method : :notfound)
end

# ---------------------------------------------------------------------------
# helpers for handlers

"""
    json_body(req) -> Dict{String,Any}

The request's JSON body as Dicts with String keys (empty body: empty Dict).
Throws `ApiError(400)` when it isn't JSON.
"""
function json_body(req::HTTP.Request)
    s = body_string(req)
    isempty(strip(s)) && return Dict{String,Any}()
    x = try
        JSON3.read(s)
    catch
        throw(ApiError(400, "the body is not JSON"))
    end
    v = plain(x)
    v isa Dict{String,Any} || throw(ApiError(400, "the body must be a JSON object"))
    return v
end

"The request body as a String."
function body_string(req::HTTP.Request)
    b = req.body
    b isa AbstractVector{UInt8} && return String(copy(b))
    b isa AbstractString && return String(b)
    applicable(String, b) && return String(b)
    io = IOBuffer()
    buf = Vector{UInt8}(undef, 65536)
    while true
        n = HTTP.body_read!(b, buf)
        n == 0 && break
        write(io, view(buf, 1:n))
    end
    return String(take!(io))
end

"""
    plain(x)

JSON3 values as plain Julia: objects → `Dict{String,Any}`, arrays →
`Vector{Any}`, `nothing` for null.
"""
plain(x::JSON3.Object) = Dict{String,Any}(String(k) => plain(v) for (k, v) in pairs(x))
plain(x::AbstractDict) = Dict{String,Any}(String(k) => plain(v) for (k, v) in pairs(x))
plain(x::JSON3.Array) = Any[plain(v) for v in x]
plain(x::AbstractVector) = Any[plain(v) for v in x]
plain(x::AbstractString) = String(x)
plain(x) = x

"""
    query_params(req) -> Dict{String,String}

The query string of the request.
"""
query_params(req::HTTP.Request) = Dict{String,String}(String(k) => String(v) for (k, v) in HTTP.URIs.queryparams(HTTP.URIs.URI(req.target)))

"The client id of a request: header `X-Client`, or \"?\"."
client_id(req::HTTP.Request) = (c = HTTP.header(req, "X-Client", ""); isempty(c) ? "?" : String(c))
