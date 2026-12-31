# Building the Model from the document, checking its units, and turning
# errors into diagnostics per variable id.

"Builds by the hash of their code: `\"build:<sha>\" => (model, dir)`, in the session's cache."
const BUILD_LOCK = ReentrantLock()

"""
    BuildError(message, files)

The model's code doesn't build: `message` is the error, `files` the code
(relative path ⇒ content) that was built.
"""
struct BuildError <: Exception
    message::String
    files::Dict{String,String}
end
Base.showerror(io::IO, e::BuildError) = print(io, "the model doesn't build: ", e.message)

# the code to build: input files made absolute (the build runs in another folder)
function build_code(project::AbstractDict)
    p = project
    dir = get(p, "path", nothing)
    if dir !== nothing && !isempty(p["doc"]["inputs"])
        p = copy(project)
        d = copy(p["doc"])
        d["inputs"] = Any[(i2 = copy(i); f = get(i, "file", "");
                           (f isa AbstractString && !isempty(f) && !isabspath(f)) && (i2["file"] = abspath(joinpath(dir, f))); i2)
                          for i in d["inputs"]]
        p["doc"] = d
    end
    return generate_code(p)
end

"The hash of a project's code: what a build is cached by."
function code_hash(files::Dict{String,String})
    io = IOBuffer()
    for k in sort!(collect(keys(files)))
        print(io, k, '\0', files[k], '\0')
    end
    return bytes2hex(sha256(take!(io)))
end

"""
    build_model(project; session = session()) -> PySD.Model

Build `project`'s Model from its generated code, written in a temporary
folder and `include`d in a fresh module. Cached by the hash of the code (in
`session.cache`): a project that didn't change isn't built again. Throws
[`BuildError`](@ref) when the code doesn't build.
"""
build_model(project::AbstractDict; session::Session = session()) = first(build_model_dir(project; session))

"""
    build_model_dir(project; session = session()) -> (model, dir, hash)

As [`build_model`](@ref), with the folder the code was written in and its hash.
"""
function build_model_dir(project::AbstractDict; session::Session = session())
    files = build_code(project)
    left = placeholder_ids(project["doc"])
    isempty(left) || throw(BuildError(placeholder_message(left), files))
    h = code_hash(files)
    key = "build:" * h
    lock(BUILD_LOCK) do
        hit = lock(() -> get(session.cache, key, nothing), session.lock)
        hit === nothing || return (hit[1], hit[2], h)
        dir = mktempdir(; prefix = "pysdstudio_build_", cleanup = true)
        for (rel, text) in files
            f = joinpath(dir, rel)
            mkpath(dirname(f))
            write(f, text)
        end
        m = try
            _build(joinpath(dir, "$(project["name"]).jl"))
        catch e
            throw(BuildError(_unit_hint(_error_text(e), project["doc"]), files))
        end
        lock(() -> (session.cache[key] = (m, dir)), session.lock)
        return (m, dir, h)
    end
end

"""
    placeholder_ids(doc) -> Vector{String}

The variables that still hold Python code the converter of Python PySD
models couldn't write in Julia (`python"…"` placeholders), in the document's order.
"""
placeholder_ids(doc::AbstractDict) =
    String[v["id"] for v in doc["variables"] if any(s -> !isempty(_placeholders_of(s)), variable_exprs(v))]

function placeholder_message(ids)
    n = length(ids)
    shown = join(first(ids, 20), ", ") * (n > 20 ? " and $(n - 20) more" : "")
    "$n variable$(n == 1 ? "" : "s") still hold$(n == 1 ? "s" : "") Python code that wasn't converted " *
        "(python\"…\"): $shown. Write $(n == 1 ? "it" : "them") in Julia before the model can be built"
end

function _build(main)
    # a bare module: the model's files do all the `using` they need, as outside the engine
    mod = Module(:StudioBuild)
    Core.eval(mod, :(include(p) = Base.include($mod, p)))
    m = Base.include(mod, main)
    m isa PySD.Model || error("$(basename(main)) doesn't end with a Model")
    return m
end

_unwrap(e) = e isa LoadError ? _unwrap(e.error) : e
_error_text(e) = (x = _unwrap(e); x isa ErrorException ? x.msg : sprint(showerror, x))

# Unitful's "Symbol person could not be found in unit modules Module[…]" in plain words, naming the
# variables whose unit uses it (in backticks, so the diagnostic lands on them)
function _unit_hint(msg::AbstractString, doc)
    m = match(r"Symbol (\S+) could not be found in unit modules", msg)
    m === nothing && return msg
    u = m.captures[1]
    word = Regex("(?<![\\p{L}\\p{N}_])" * "\\Q" * u * "\\E" * "(?![\\p{L}\\p{N}_])")
    users = [v["name"] for v in doc["variables"] if occursin(word, string(get(v, "unit", "")))]
    where = isempty(users) ? "" : " (the unit of " * join(("`$n`" for n in users), ", ") * ")"
    return "unknown unit `$u`$where: neither Unitful nor PySD.jl defines it. Use a unit they know, " *
           "such as people, dollar, month or 1/yr, or define it in the Units tab."
end

# ---------------------------------------------------------------------------
# diagnostics

_diag(sev, msg, src) = Dict{String,Any}("severity" => sev, "message" => msg, "source" => src)

"""
    error_targets(message, doc, files) -> Vector{String}

The variable ids an error message is about: the names in backticks that are
variables, else the variable on the line it names (`file.jl:12`).
"""
function error_targets(message::AbstractString, doc, files)
    ids = Set(v["id"] for v in doc["variables"])
    byname = Dict{String,Vector{String}}()
    for v in doc["variables"]
        push!(get!(byname, v["name"], String[]), v["id"])
    end
    out = String[]
    for m in eachmatch(r"`([^`]+)`", message)
        t = m.captures[1]
        # `x(t₀)`, `∂t(x)`, `x[region = …]`: the name in it
        n = match(r"^(?:∂t\()?([\p{L}_][\p{L}\p{N}_!.′]*)", t)
        n === nothing && continue
        name = n.captures[1]
        if name in ids
            push!(out, name)
        elseif haskey(byname, name) && length(byname[name]) == 1
            push!(out, byname[name][1])
        end
    end
    isempty(out) || return unique(out)
    m = match(r"([\w./-]+\.jl):(\d+)", message)
    if m !== nothing
        rel, line = m.captures[1], parse(Int, m.captures[2])
        k = findfirst(f -> basename(f) == basename(rel), collect(keys(files)))
        if k !== nothing
            text = files[collect(keys(files))[k]]
            lines = split(text, '\n')
            if 1 <= line <= length(lines)
                n = match(r"^\s*(?:∂t\()?([\p{L}_][\p{L}\p{N}_!′]*)", lines[line])
                if n !== nothing
                    comp = _component_of_file(doc, basename(rel), files)
                    for v in doc["variables"]
                        v["name"] == n.captures[1] && (comp === nothing || v["component"] == comp) && push!(out, v["id"])
                    end
                end
            end
        end
    end
    return unique(out)
end

function _component_of_file(doc, rel, files)
    name = nothing
    for c in doc["components"]
        component_file(c) == rel && return c["id"]
    end
    return name
end

"""
    check_project(project; units = true, session = session()) -> Dict

Build the model (cached) and check its units: `{ok, diagnostics: {id =>
[Diagnostic]}, global: [Diagnostic]}`, with the parse diagnostics of the
document too. `ok` is false when there is an error.
"""
function check_project(project::AbstractDict; units::Bool = true, session::Session = session())
    doc = project["doc"]
    diags = Dict{String,Vector{Any}}()
    glob = Any[]
    add(id, d) = push!(get!(diags, id, Any[]), d)
    for v in doc["variables"], d in get(v, "diagnostics", Any[])
        get(d, "source", "") == "parse" && add(v["id"], d)
    end
    model = nothing
    try
        model = build_model(project; session)
    catch e
        e isa BuildError || rethrow()
        msg = e.message
        targets = error_targets(msg, doc, e.files)
        d = _diag("error", msg, "build")
        isempty(targets) ? push!(glob, d) : foreach(id -> add(id, d), targets)
    end
    if model !== nothing && units
        try
            for issue in check_units(model)
                id = String(issue.name)
                d = _diag("warning", issue.message, "units")
                any(v -> v["id"] == id, doc["variables"]) ? add(id, d) : push!(glob, _diag("warning", "$id: $(issue.message)", "units"))
            end
        catch e
            push!(glob, _diag("warning", "units not checked: " * _error_text(e), "units"))
        end
    end
    ok = model !== nothing && !any(d -> d["severity"] == "error", glob) &&
         !any(ds -> any(d -> d["severity"] == "error", ds), values(diags))
    return Dict{String,Any}("ok" => ok, "diagnostics" => diags, "global" => glob)
end

route!("POST", "/api/check") do req, params, s
    b = json_body(req)
    p = lock(() -> s.project, s.lock)
    if is_mtk(p)
        r = mtk_check(p)
        emit!(s, "diagnostics", Dict("diagnostics" => r["diagnostics"], "global" => r["global"]))
        return r
    end
    is_readonly(p) && return Dict("ok" => true, "diagnostics" => Dict{String,Any}(), "global" => Any[
        Dict("severity" => "info", "source" => "build",
             "message" => "a Python PySD model isn't checked by the editor: Python PySD reports its problems when it runs")])
    r = offload(() -> check_project(p; units = get(b, "units", true) !== false, session = s))
    emit!(s, "diagnostics", Dict("diagnostics" => r["diagnostics"], "global" => r["global"]))
    r
end
