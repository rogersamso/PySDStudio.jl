# The HTTP server: routes of the engine core, auth, SSE, the UI's files;
# `studio()` starts it all.

const PKGDIR = dirname(@__DIR__)
const _MIME = Dict(".html" => "text/html; charset=utf-8", ".js" => "text/javascript; charset=utf-8",
                   ".mjs" => "text/javascript; charset=utf-8", ".css" => "text/css; charset=utf-8",
                   ".svg" => "image/svg+xml", ".png" => "image/png", ".ico" => "image/x-icon",
                   ".json" => "application/json", ".woff2" => "font/woff2", ".wasm" => "application/wasm",
                   ".map" => "application/json")

json_response(x; status::Integer = 200) =
    HTTP.Response(status, ["Content-Type" => "application/json", "Cache-Control" => "no-store"], JSON3.write(x))
_error_response(status, msg, details = nothing) =
    json_response(details === nothing ? Dict("error" => msg) : Dict("error" => msg, "details" => details); status)

# ---------------------------------------------------------------------------
# the request handler

"""
    handle(s::Session, req::HTTP.Request) -> HTTP.Response

Answer a request: `/api/…` through [`ROUTES`](@ref) (after the token), other
paths from the built web interface (see [`find_ui`](@ref)).
"""
function handle(s::Session, req::HTTP.Request)
    uri = HTTP.URIs.URI(req.target)
    path = uri.path
    startswith(path, "/api/") || path == "/api" || return _static(path)
    _authorized(s, req, path) || return _error_response(401, "missing or wrong token")
    f, params = match_route(req.method, path)
    f === nothing && return _error_response(params === :method ? 405 : 404, "no route $(req.method) $path")
    try
        x = f(req, params, s)
        return x isa HTTP.Response ? x : json_response(x)
    catch e
        e isa ApiError && return _error_response(e.status, e.msg, e.details)
        e isa ArgumentError && return _error_response(400, e.msg)
        @error "request failed: $(req.method) $path" exception = (e, catch_backtrace())
        return _error_response(500, sprint(showerror, e))
    end
end

function _authorized(s::Session, req, path)
    isempty(s.token) && return true
    h = HTTP.header(req, "Authorization", "")
    h == "Bearer $(s.token)" && return true
    if path == "/api/events" || endswith(path, "/export")
        return get(query_params(req), "token", "") == s.token
    end
    return false
end

function _static(path)
    dist = ui_dir()
    dist === nothing && return HTTP.Response(404, ["Content-Type" => "text/html; charset=utf-8"], _UI_MISSING_PAGE)
    rel = HTTP.URIs.unescapeuri(lstrip(path, '/'))
    occursin("..", rel) && return HTTP.Response(404)
    f = joinpath(dist, rel)
    isfile(f) || (f = joinpath(dist, "index.html"))       # the app's own routes
    isfile(f) || return HTTP.Response(404)
    cache = startswith(rel, "assets/") ? "public, max-age=31536000, immutable" : "no-cache"
    return HTTP.Response(200, ["Content-Type" => get(_MIME, lowercase(splitext(f)[2]), "application/octet-stream"),
                               "Cache-Control" => cache], read(f))
end

# ---------------------------------------------------------------------------
# events: SSE

const KEEPALIVE_SECONDS = Ref(15.0)

# Every KEEPALIVE_SECONDS a `ping` event `{version}` goes to the stream. Clients
# watch for it: a stream that stays silent is dead even when the socket looks
# open (a tablet waking up, a proxy that lost its upstream), so they reconnect;
# a version ahead of theirs means they missed events, so they re-fetch.
function _events(s::Session)
    resp = HTTP.sse_stream(200)
    stream = resp.body
    _sse_comment(stream, "connected")
    lock(() -> push!(s.clients, stream), s.lock)
    @async begin
        while isopen(stream)
            sleep(KEEPALIVE_SECONDS[])
            try
                _sse_ping(stream, lock(() -> s.project["version"], s.lock))
            catch
                break
            end
        end
        lock(() -> filter!(c -> c !== stream, s.clients), s.lock)
    end
    return resp
end

# an SSE comment line (`: text`), which EventSource ignores
_sse_comment(stream::HTTP.SSEStream, text) =
    lock(() -> write(stream.buffer, ": $text\n\n"), stream.lock)

_sse_ping(stream::HTTP.SSEStream, version) =
    isopen(stream) ? write(stream, HTTP.SSEEvent("{\"type\":\"ping\",\"version\":$version}"; event = "ping")) : error("closed")

# ---------------------------------------------------------------------------
# the engine core's routes

_project_answer(s) = s.project

route!("GET", "/api/health") do req, params, s
    Dict("ok" => true, "version" => string(pkgversion(PySDStudio)), "pysd" => string(pkgversion(PySD)))
end

route!("GET", "/api/project") do req, params, s
    lock(() -> s.project, s.lock)
end

route!("POST", "/api/project/new") do req, params, s
    b = json_body(req)
    name = get(b, "name", "model")
    (name isa AbstractString && Base.isidentifier(name)) || throw(ApiError(400, "the name must be a valid Julia name"))
    set_project!(s, empty_project(name); by = client_id(req))
end

route!("POST", "/api/project/open") do req, params, s
    b = json_body(req)
    path = get(b, "path", nothing)
    path isa AbstractString || throw(ApiError(400, "give the path of a project folder or its main .jl"))
    path = expanduser(path)
    ispath(path) || throw(ApiError(404, "no such file or folder: $path"))
    p = try
        open_project(path)
    catch e
        e isa ApiError && rethrow()
        e isa PythonModelError && throw(ApiError(422, e.msg, e.details))
        throw(ApiError(400, "can't open $path: " * first(sprint(showerror, e), 2000)))
    end
    set_project!(s, p; by = client_id(req))
end

"""
    open_project(path) -> Dict

Read the project at `path`: a PySD.jl project (folder or main `.jl`,
[`read_project`](@ref)) or a model translated by Python PySD (a `.py` file,
[`read_python_project`](@ref), read-only) or by its ModelingToolkit backend
(a `.jl` file that builds a `System`, [`read_mtk_project`](@ref), read-only).
"""
open_project(path::AbstractString) =
    isfile(path) && lowercase(splitext(path)[2]) == ".py" ? read_python_project(path) :
    is_mtk_file(path) ? read_mtk_project(path) : read_project(path)

route!("POST", "/api/project/save") do req, params, s
    b = json_body(req)
    save_project!(s, get(b, "path", nothing); name = get(b, "name", nothing), by = client_id(req))
end

route!("GET", "/api/project/code") do req, params, s
    p = lock(() -> s.project, s.lock)
    Dict("files" => is_python(p) ? python_code(p) : is_mtk(p) ? mtk_code(p; edited = true) : generate_code(p))
end

route!("POST", "/api/ops") do req, params, s
    b = json_body(req)
    ops = get(b, "ops", nothing)
    ops isa AbstractVector || throw(ApiError(400, "give ops: an array of operations"))
    apply_ops!(s, ops; by = client_id(req))
end

route!("POST", "/api/fragment") do req, params, s
    ids = get(json_body(req), "ids", nothing)
    ids isa AbstractVector || throw(ApiError(400, "give ids: the variables to copy (\"region:<key>\" for a whole region)"))
    p = lock(() -> s.project, s.lock)
    is_python(p) &&
        throw(ApiError(409, "can't copy from a Python PySD model: its equations are Python code. Convert it to PySD.jl first"))
    is_mtk(p) &&
        throw(ApiError(409, "can't copy from a ModelingToolkit model: its equations are ModelingToolkit code. Convert it to PySD.jl first"))
    lock(() -> fragment(s.project, collect(Any, ids)), s.lock)
end

route!((req, params, s) -> undo!(s; by = client_id(req)), "POST", "/api/undo")
route!((req, params, s) -> redo!(s; by = client_id(req)), "POST", "/api/redo")

route!((req, params, s) -> _events(s), "GET", "/api/events")

route!("POST", "/api/expr/deps") do req, params, s
    b = json_body(req)
    expr = get(b, "expr", "")
    expr isa AbstractString || throw(ApiError(400, "expr must be a string"))
    p = lock(() -> s.project, s.lock)
    comps = p["doc"]["components"]
    comp = get(b, "component", nothing)
    comp === nothing && (comp = isempty(comps) ? "" : comps[1]["id"])
    ctx = name_context(p["doc"], comp)
    ex = try_parse(expr)
    ex === nothing && return Dict("deps" => String[], "unknown" => String[],
                                  "error" => isempty(strip(expr)) ? "empty expression" : _parse_error(expr))
    deps, unknown = expr_deps(ex, ctx)
    Dict("deps" => deps, "unknown" => unknown)
end

function _parse_error(s)
    try
        Meta.parse(s; raise = true)
        return "can't read the expression"
    catch e
        return e isa Meta.ParseError ? e.msg : sprint(showerror, e)
    end
end

route!("GET", "/api/fs/list") do req, params, s
    q = query_params(req)
    path = get(q, "path", "")
    path = isempty(path) ? homedir() : expanduser(path)
    isdir(path) || throw(ApiError(404, "no such folder: $path"))
    rp = realpath(path)
    names = try
        readdir(rp)
    catch e
        e isa Base.IOError || rethrow()
        throw(ApiError(403, "can't read this folder: $rp"))
    end
    entries = Any[]
    for n in names
        startswith(n, '.') && continue
        f = joinpath(rp, n)
        dir = try
            isdir(f)
        catch
            false
        end
        push!(entries, Dict("name" => n, "dir" => dir))
    end
    sort!(entries; by = e -> (!e["dir"], lowercase(e["name"])))
    up = dirname(rp)                                       # a root (`/`, `C:\\`) is its own dirname
    Dict("path" => rp, "parent" => up == rp ? nothing : up, "entries" => entries)
end

"""
    save_project!(s::Session, path = nothing; name = nothing, by = "?") -> Dict

Write the open project into `path` (default: its own folder), mark it clean
and emit an `ops` event with patch `{dirty: false, path, name}`. Returns
`{path, name, files}`.

`name` renames the model while saving ("Save as" a new name): the project
name, so the main file `<name>.jl`, the model object `<name> = Model(…)` and
the layout `<name>.studio.json` all take it. It must be a Julia identifier
that no component, variable, dimension or input of the model uses. Saving
under a new name into the project's own folder removes the old main file and
layout there, so the folder holds one model.
"""
function save_project!(s::Session, path = nothing; name = nothing, by::AbstractString = "?")
    p0 = lock(() -> s.project, s.lock)
    is_mtk(p0) && return save_mtk_project!(s, path; name, by)
    is_readonly(p0) && return save_python_layout!(s, path; name, by)
    res = lock(s.lock) do
        p = s.project
        dir = path === nothing ? p["path"] : expanduser(String(path))
        dir === nothing && throw(ApiError(400, "the project has no folder yet: give a path"))
        dir = abspath(dir)
        q = copy(p)
        old = p["name"]
        if name !== nothing && name != old
            q["name"] = _check_model_name(p["doc"], name)
        end
        files = write_project(q, dir)
        if q["name"] != old && p["path"] !== nothing && abspath(p["path"]) == dir
            for f in ("$old.jl", "$old.studio.json")
                rm(joinpath(dir, f); force = true)
            end
        end
        q["path"] = dir
        q["dirty"] = false
        q["version"] = p["version"] + 1
        s.project = q
        s.saved = length(s.undo)
        (dir, q["name"], files, q["version"])
    end
    dir, newname, files, version = res
    emit!(s, "ops", Dict("ops" => Any[], "version" => version, "by" => by,
                         "patch" => Dict("dirty" => false, "path" => dir, "name" => newname)))
    return Dict("path" => dir, "name" => newname, "files" => files)
end

# a new model name: a Julia identifier that names nothing else in the model
function _check_model_name(doc, name)
    (name isa AbstractString && Base.isidentifier(name)) ||
        throw(ApiError(400, "the model name must be a valid Julia name"))
    taken = Set{String}()
    foreach(c -> push!(taken, c["id"]), doc["components"])
    foreach(v -> push!(taken, v["name"]), doc["variables"])
    foreach(d -> push!(taken, d["name"], d["name"] * "_elements"), doc["dimensions"])
    foreach(i -> push!(taken, i["name"]), doc["inputs"])
    isempty(doc["inputs"]) || push!(taken, "inputs")
    name in taken && throw(ApiError(400, "`$name` already names something in the model: choose another model name"))
    return String(name)
end

# ---------------------------------------------------------------------------
# threads

"""
    offload(f)

Run `f()` on Julia's default thread pool and wait for its value (its error is
rethrown as is). HTTP.jl serves requests on the `:interactive` pool when Julia
has one, so a long computation in a handler (an export, a build) leaves the
other requests and the event stream responsive.
"""
function offload(f)
    t = Threads.@spawn f()
    try
        fetch(t)
    catch e
        e isa TaskFailedException && throw(t.exception)
        rethrow()
    end
end

"""
    thread_advice(ndefault = Threads.nthreads(:default), ninteractive = Threads.nthreads(:interactive))

What [`studio`](@ref) tells the user about Julia's threads: `(level, message)`,
or `nothing` when there are enough. With one thread, a run or an export blocks
the editor until it ends; with no interactive thread, a busy run can still
slow the server down.
"""
function thread_advice(ndefault::Integer = Threads.nthreads(:default),
                       ninteractive::Integer = Threads.nthreads(:interactive))
    if ndefault + ninteractive <= 1
        return (:warn, "Julia is running on one thread: while a model builds, runs or exports, the editor " *
                       "won't respond. Start Julia with threads: `julia -t auto` (Julia 1.11: `julia -t auto,1`).")
    elseif ninteractive == 0
        return (:info, "Julia has no interactive thread: the editor may answer slowly during long runs. " *
                       "`julia -t auto,1` gives the server one of its own.")
    end
    return nothing
end

const _THREADS_ADVISED = Ref(false)

# tell once per Julia session
function _advise_threads(advice = thread_advice())
    (advice === nothing || _THREADS_ADVISED[]) && return false
    _THREADS_ADVISED[] = true
    level, msg = advice
    level === :warn ? @warn(msg) : @info(msg)
    return true
end

"""
    MODEL_PACKAGES

The packages a PySD.jl model's files load besides PySD (`using PySD, Unitful`,
`using DimensionalData: Dim`; the engine loads every model with them): they
must be in the Julia environment the editor runs in, as PySD.jl is.
"""
const MODEL_PACKAGES = ("Unitful", "DimensionalData")

"""
    missing_model_packages(find = Base.find_package) -> Vector{String}

The [`MODEL_PACKAGES`](@ref) the active Julia environment can't load: installed
only as dependencies of PySD.jl, a package can't be loaded by name.
"""
missing_model_packages(find = Base.find_package) = String[p for p in MODEL_PACKAGES if find(p) === nothing]

# warn at the start, with the command that adds them: without them no model opens, builds or runs
function _advise_packages(missing = missing_model_packages())
    isempty(missing) && return false
    @warn "Models load $(join(missing, " and ")), which this Julia environment can't load: models won't " *
          "open, build or run. Add $(length(missing) == 1 ? "it" : "them") to the environment: " *
          "using Pkg; Pkg.add([$(join(repr.(missing), ", "))])"
    return true
end

# ---------------------------------------------------------------------------
# starting

"""
    studio(; port = 8765, open = true, path = nothing, host = "127.0.0.1", wait = !isinteractive())

Start PySDStudio: the engine on `host:port` with a new token, written with
its URL and the process id to `~/.pysdstudio/server.json` (mode 600), and
open the browser (`open`) at the UI. `path` opens a project folder (or its main
`.jl`) first. Start Julia with threads (`julia -t auto`): with a single thread
a run or an export blocks the editor until it ends, and `studio` warns once. With threads it
also runs a tiny model in the background ([`PySDStudio.warmup`](@ref); `warmup = false` skips it),
so the first run of your model is quicker. Files uploaded from the browser (a tablet reaching
this engine) go into `workspace` (default `~/.pysdstudio/uploads`), each upload in a folder of
its own; `upload_limit` is the largest file accepted, in bytes (default 100 MiB). In a script (`wait`) it serves until interrupted; in the REPL it
returns the server ([`stop_studio`](@ref) stops it). The web interface comes from
[`find_ui`](@ref): an installed release downloads it on its first start. `theme` is a TOML file
of colours shown as a palette of its own (default `~/.pysdstudio/theme.toml`, when there is one;
see [`read_theme`](@ref)).

```julia
using PySDStudio
studio(path = "models/teacup")
```
"""
function studio(; port::Integer = 8765, open::Bool = true, path = nothing, host::AbstractString = "127.0.0.1",
                wait::Bool = !isinteractive(), token::AbstractString = randstring(RandomDevice(), 40),
                warmup::Bool = true, workspace::AbstractString = default_workspace(),
                upload_limit::Integer = DEFAULT_UPLOAD_LIMIT,
                info_file::Union{Nothing,AbstractString} = joinpath(homedir(), ".pysdstudio", "server.json"),
                theme::Union{Nothing,AbstractString} = nothing)
    _advise_threads()
    _advise_packages()
    s = session()
    s.token = token
    theme === nothing ? delete!(s.cache, "theme") : (s.cache["theme"] = abspath(expanduser(theme)))
    _advise_theme(theme_file(s))
    configure_files!(s; workspace, upload_limit)
    if path !== nothing
        set_project!(s, open_project(expanduser(path)))
    end
    stop_studio(s)
    server = HTTP.serve!(req -> handle(s, req), host, port; listenany = port == 0)
    s.server = server
    realport = HTTP.port(server)
    url = "http://$host:$realport"
    info_file === nothing || _write_info(info_file, url, token)
    println("PySDStudio: $url")
    println("  token: $token")
    _locate_ui!()
    open && _open_browser("$url/#token=$token")
    # compile the engine's code paths while the user looks around (never on the only thread: it would block the server)
    warmup && Threads.nthreads() > 1 && Threads.@spawn try
        PySDStudio.warmup()
    catch e
        @debug "warm-up failed" exception = e
    end
    if wait
        try
            Base.wait(server)
        catch e
            e isa InterruptException || rethrow()
            stop_studio(s)
        end
    end
    return server
end

"""
    stop_studio(s = session())

Stop the server: end the event streams (an open stream would keep `close`
waiting), then close it.
"""
function stop_studio(s::Session = session())
    lock(s.lock) do
        for c in s.clients
            try close(c) catch end
        end
        empty!(s.clients)
    end
    server, s.server = s.server, nothing
    server === nothing && return nothing
    try
        HTTP.forceclose(server)
    catch
    end
    return nothing
end

function _write_info(file, url, token)
    mkpath(dirname(file))
    tmp = file * ".tmp"
    Base.open(tmp, "w") do io
        chmod(tmp, 0o600)
        JSON3.write(io, Dict("url" => url, "token" => token, "pid" => getpid()))
    end
    mv(tmp, file; force = true)
    chmod(file, 0o600)
end

function _open_browser(url)
    cmd = Sys.isapple() ? `open $url` : Sys.iswindows() ? `cmd /c start "" $url` : `xdg-open $url`
    try
        run(pipeline(cmd; stdout = devnull, stderr = devnull); wait = false)
    catch e
        @warn "couldn't open the browser: open $url" exception = e
    end
end
