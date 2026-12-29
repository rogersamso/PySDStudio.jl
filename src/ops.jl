# Operations → patches, undo and redo (docs/src/dev/design.md §4).
#
# Entities (variables, components, layout entries…) are never changed in
# place: an operation puts a new Dict where the old one was. A snapshot of the
# project is then cheap (copies of the arrays and maps, sharing the entities),
# undo keeps snapshots, and a patch is the difference between two snapshots.

const VAR_KINDS = ("stock", "flow", "auxiliary", "initial", "parameter", "lookup", "data")
const _COMMON_FIELDS = Set(["id", "name", "component", "kind", "dims", "unit", "title", "description", "limits",
                            "nonnegative", "input", "output", "extra", "deps", "diagnostics",
                            "comment", "equationComments", "source"])
const _KIND_FIELDS = Dict(
    "stock" => Set(["rate", "inflows", "outflows", "initialValue", "parts", "inputDefault"]),
    "flow" => Set(["equation", "parts", "inputDefault"]),
    "auxiliary" => Set(["equation", "parts", "inputDefault"]),
    "initial" => Set(["equation", "parts", "inputDefault"]),
    "parameter" => Set(["value"]), "lookup" => Set(["value"]), "data" => Set(["value"]))
const _ALL_VAR_FIELDS = union(_COMMON_FIELDS, values(_KIND_FIELDS)...)
const _LAYOUT_MAPS = ("nodes", "flows", "clouds", "regions", "links")

_bad(msg) = throw(ApiError(400, msg))
_missing(msg) = throw(ApiError(404, msg))

# ---------------------------------------------------------------------------
# snapshots and patches

"""
    snapshot(project) -> Dict

A copy of `project` that shares its entities: arrays and maps are copied, the
Dicts in them are not (they are never changed in place).
"""
function snapshot(p::AbstractDict)
    q = copy(p)
    d = copy(p["doc"])
    for k in ("dimensions", "units", "inputs", "components", "variables", "code")
        d[k] = copy(d[k])
    end
    d["time"] = copy(d["time"])
    q["doc"] = d
    l = copy(p["layout"])
    for k in _LAYOUT_MAPS
        l[k] = copy(get(l, k, Dict{String,Any}()))
    end
    l["lenses"] = copy(get(l, "lenses", Any[]))
    l["stories"] = copy(get(l, "stories", Any[]))
    q["layout"] = l
    return q
end

_index(xs, key) = Dict{String,Any}(String(x[key]) => x for x in xs)

function _diff_entities!(patch, name, a, b, key)
    ia, ib = _index(a, key), _index(b, key)
    out = Dict{String,Any}()
    for (k, x) in ia
        haskey(ib, k) || (out[k] = nothing)
    end
    for (k, y) in ib
        x = get(ia, k, nothing)
        (x === y || x == y) || (out[k] = y)
    end
    isempty(out) || (patch[name] = out)
end

"""
    diff_patch(a, b) -> Dict

The Patch (types.ts) that takes project `a` to project `b`: the new state of
every entity that changed, `nothing` for those removed.
"""
function diff_patch(a::AbstractDict, b::AbstractDict)
    patch = Dict{String,Any}()
    da, db = a["doc"], b["doc"]
    _diff_entities!(patch, "variables", da["variables"], db["variables"], "id")
    _diff_entities!(patch, "components", da["components"], db["components"], "id")
    _diff_entities!(patch, "dimensions", da["dimensions"], db["dimensions"], "name")
    _diff_entities!(patch, "inputs", da["inputs"], db["inputs"], "name")
    _diff_entities!(patch, "units", da["units"], db["units"], "symbol")
    _diff_entities!(patch, "code", da["code"], db["code"], "id")
    da["time"] == db["time"] || (patch["time"] = db["time"])
    da["numerics"] == db["numerics"] || (patch["numerics"] = db["numerics"])
    la, lb = a["layout"], b["layout"]
    lp = Dict{String,Any}()
    for k in _LAYOUT_MAPS
        ma, mb = get(la, k, Dict()), get(lb, k, Dict())
        out = Dict{String,Any}()
        for key in keys(ma)
            haskey(mb, key) || (out[key] = nothing)
        end
        for (key, y) in mb
            x = get(ma, key, nothing)
            (x === y || x == y) || (out[key] = y)
        end
        isempty(out) || (lp[k] = out)
    end
    isempty(lp) || (patch["layout"] = lp)
    get(la, "lenses", Any[]) == get(lb, "lenses", Any[]) || (patch["lenses"] = lb["lenses"])
    get(la, "stories", Any[]) == get(lb, "stories", Any[]) || (patch["stories"] = lb["stories"])
    return patch
end

# ---------------------------------------------------------------------------
# applying a batch

"""
    apply_ops!(s::Session, ops; by = "?") -> Dict

Apply a batch of operations atomically: validate and apply each on a
snapshot, recompute deps, bump the version, mark the project dirty, push undo
and emit an `ops` event. Returns `{version, applied, patch}`, plus `results`
(one entry per operation, `nothing` for most) when an operation answers
something (`paste`: the ids it added, its renames and notes). Throws
[`ApiError`](@ref) (and changes nothing) when an operation is invalid.

A batch made only of automatic layout operations (`{op: "layout", auto: true}`:
positions a client computed for nodes that had none) is not an edit: it keeps
`dirty` as it was and touches neither undo nor redo (undoing an edit that
predates it may drop those positions; the client then places the nodes again).
"""
function apply_ops!(s::Session, ops::AbstractVector; by::AbstractString = "?")
    ops = Any[plain(op) for op in ops]
    result = lock(s.lock) do
        before = s.project
        check_editable(before, ops)        # a Python model: only layout, lenses, stories
        work = snapshot(before)
        st = _BatchState()
        results = Any[]
        for (k, op) in enumerate(ops)
            op isa AbstractDict || _bad("operation $k is not an object")
            st.result = nothing
            try
                apply_op!(work, op, st)
                push!(results, st.result)
            catch e
                e isa ApiError && throw(ApiError(e.status, "operation $k ($(get(op, "op", "?"))): $(e.msg)", e.details))
                e isa KeyError && throw(ApiError(400, "operation $k ($(get(op, "op", "?"))): missing field $(e.key)"))
                rethrow()
            end
        end
        _check_flows(work["doc"], st)
        _refresh!(work["doc"], st)
        patch = diff_patch(before, work)
        work["version"] = before["version"] + 1
        s.project = work
        if is_automatic(ops)
            work["dirty"] = get(before, "dirty", false)
        else
            work["dirty"] = true
            patch["dirty"] = true
            s.saved > length(s.undo) && (s.saved = -1)      # the saved state was undone: it goes with the redos
            push!(s.undo, before)
            if length(s.undo) > 500
                popfirst!(s.undo)
                s.saved = s.saved > 0 ? s.saved - 1 : -1
            end
            empty!(s.redo)
        end
        out = Dict{String,Any}("version" => work["version"], "applied" => ops, "patch" => patch)
        any(!isnothing, results) && (out["results"] = results)
        out
    end
    emit!(s, "ops", Dict("ops" => ops, "version" => result["version"], "by" => by, "patch" => result["patch"]))
    return result
end

"""
    apply_ops(project, ops) -> (project, patch)

Apply operations to a copy of `project` (no session, no undo, no events).
"""
function apply_ops(project::AbstractDict, ops::AbstractVector)
    work = snapshot(project)
    st = _BatchState()
    for op in ops
        apply_op!(work, plain(op), st)
    end
    _check_flows(work["doc"], st)
    _refresh!(work["doc"], st)
    patch = diff_patch(project, work)
    work["version"] = get(project, "version", 0) + 1
    work["dirty"] = true
    return work, patch
end

"""
    is_automatic(ops) -> Bool

True when a non-empty batch holds only automatic layout operations
(`{op: "layout", auto: true}`), which don't count as edits (see [`apply_ops!`](@ref)).
"""
is_automatic(ops::AbstractVector) =
    !isempty(ops) && all(op -> op isa AbstractDict && get(op, "op", nothing) == "layout" &&
                               get(op, "auto", false) === true, ops)

# what a batch touched: the variables whose deps to recompute (all, after a structural change)
mutable struct _BatchState
    all::Bool
    vars::Set{String}
    stocks::Set{String}
    result::Any          # what the current operation answers (`paste`: what it added), or nothing
end
_BatchState() = _BatchState(false, Set{String}(), Set{String}(), nothing)

function _refresh!(doc, st::_BatchState)
    if st.all
        refresh_deps!(doc)
    elseif !isempty(st.vars)
        refresh_deps!(doc, st.vars)
    end
end

"""
    undo!(s::Session; by = "?") -> Dict

Undo the last batch: `{version}`; emits an `ops` event with the inverse
patch (and no ops). Nothing to undo: the version, unchanged. The patch's
`dirty` is false when the project is back as it was saved or opened.
"""
undo!(s::Session; by::AbstractString = "?") = _undo_redo!(s, s.undo, s.redo, by)

"""
    redo!(s::Session; by = "?") -> Dict

Redo the last batch undone (see [`undo!`](@ref)).
"""
redo!(s::Session; by::AbstractString = "?") = _undo_redo!(s, s.redo, s.undo, by)

function _undo_redo!(s, from, to, by)
    result = lock(s.lock) do
        isempty(from) && return nothing
        current = s.project
        prev = pop!(from)
        push!(to, current)
        new = snapshot(prev)
        new["version"] = current["version"] + 1
        new["dirty"] = length(s.undo) != s.saved         # back at the saved state: clean again
        new["path"] = current["path"]
        new["name"] = current["name"]
        patch = diff_patch(current, new)
        patch["dirty"] = new["dirty"]
        s.project = new
        (new["version"], patch)
    end
    result === nothing && return Dict{String,Any}("version" => s.project["version"])
    emit!(s, "ops", Dict("ops" => Any[], "version" => result[1], "by" => by, "patch" => result[2]))
    return Dict{String,Any}("version" => result[1])
end

# ---------------------------------------------------------------------------
# one operation

"""
    apply_op!(project, op, state)

Apply one operation (a Dict, `op["op"]` its name) to a snapshot of a project.
"""
function apply_op!(p, op, st)
    name = get(op, "op", nothing)
    name isa AbstractString || _bad("no `op`")
    f = get(_OPS, name, nothing)
    f === nothing && _bad("unknown operation `$name`")
    f(p, op, st)
    return p
end

const _OPS = Dict{String,Function}()

_vars(p) = p["doc"]["variables"]
_comps(p) = p["doc"]["components"]
_findvar(p, id) = findfirst(v -> v["id"] == id, _vars(p))
function _getvar(p, id)
    i = _findvar(p, id)
    i === nothing && _missing("no variable `$id`")
    return i, _vars(p)[i]
end
_findcomp(p, id) = findfirst(c -> c["id"] == id, _comps(p))
function _getcomp(p, id)
    i = _findcomp(p, id)
    i === nothing && _missing("no component `$id`")
    return i, _comps(p)[i]
end

_ident(s) = s isa AbstractString && Base.isidentifier(s) && !(Symbol(s) in PySD._RESERVED)
_check_ident(s, what) = _ident(s) || _bad("$what `$s` is not a valid Julia name")

"The id of a variable `name` in component `comp` (a Component Dict)."
var_id(comp, name) = comp["name"] === nothing ? String(name) : string(comp["name"], ".", name)

# ----- variables

function _validate_variable!(p, v)
    for k in keys(v)
        k in _ALL_VAR_FIELDS || _bad("unknown field `$k`")
    end
    _check_ident(get(v, "name", nothing), "name")
    kind = get(v, "kind", nothing)
    kind in VAR_KINDS || _bad("kind must be one of $(join(VAR_KINDS, ", ")), not `$kind`")
    for k in keys(v)
        (k in _COMMON_FIELDS || k in _KIND_FIELDS[kind]) || _bad("a $kind has no `$k`")
    end
    _, comp = _getcomp(p, get(v, "component", ""))
    v["id"] == var_id(comp, v["name"]) || _bad("the id of `$(v["name"])` in `$(comp["id"])` is `$(var_id(comp, v["name"]))`, not `$(v["id"])`")
    dims = get(v, "dims", Any[])
    dims isa AbstractVector || _bad("dims must be an array")
    dimnames = Set(d["name"] for d in p["doc"]["dimensions"])
    for d in dims
        d in dimnames || _bad("no dimension `$d`")
    end
    get(v, "unit", "") isa AbstractString || _bad("unit must be a string")
    for k in ("equation", "value", "rate", "initialValue", "inputDefault", "title", "description", "comment")
        haskey(v, k) && !(v[k] isa AbstractString) && _bad("`$k` must be a string")
    end
    # comments: what is written above it in the code, so comment lines and blank lines only
    haskey(v, "comment") && _check_comment(v["comment"], "comment")
    if haskey(v, "equationComments")
        ec = v["equationComments"]
        ec isa AbstractDict || _bad("`equationComments` must be an object: equation key → comment")
        foreach(((k, c),) -> _check_comment(c, "the comment above `$k`"), ec)
    end
    for k in ("inflows", "outflows")
        haskey(v, k) && !(v[k] isa AbstractVector && all(x -> x isa AbstractString, v[k])) && _bad("`$k` must be an array of ids")
    end
    for k in ("nonnegative", "input", "output")
        haskey(v, k) && !(v[k] isa Bool) && _bad("`$k` must be true or false")
    end
    if haskey(v, "limits")
        l = v["limits"]
        (l isa AbstractVector && length(l) in (2, 3) && all(x -> x === nothing || x isa Real, l)) ||
            _bad("limits are [min, max] or [min, max, step], null for no bound")
    end
    if haskey(v, "parts")
        (v["parts"] isa AbstractVector && all(x -> x isa AbstractDict && get(x, "selector", nothing) isa AbstractString &&
                                                    get(x, "equation", nothing) isa AbstractString, v["parts"])) ||
            _bad("parts are [{selector, equation}]")
    end
    haskey(v, "extra") && !(v["extra"] isa AbstractDict) && _bad("extra must be an object")
    return v
end

function _new_variable(p, x)
    x isa AbstractDict || _bad("variable must be an object")
    v = Dict{String,Any}(String(k) => y for (k, y) in x if !(k in ("deps", "diagnostics")))
    haskey(v, "component") || (v["component"] = isempty(_comps(p)) ? _bad("the model has no component") : _comps(p)[1]["id"])
    haskey(v, "dims") || (v["dims"] = Any[])
    haskey(v, "unit") || (v["unit"] = "")
    if !haskey(v, "id") && haskey(v, "name")
        _, comp = _getcomp(p, v["component"])
        v["id"] = var_id(comp, v["name"])
    end
    get(v, "kind", "") == "stock" && !haskey(v, "rate") && (haskey(v, "inflows") || (v["inflows"] = Any[]);
                                                            haskey(v, "outflows") || (v["outflows"] = Any[]))
    return v
end

_OPS["addVariable"] = function (p, op, st)
    v = _new_variable(p, op["variable"])
    _validate_variable!(p, v)
    _findvar(p, v["id"]) === nothing || throw(ApiError(409, "`$(v["id"])` exists"))
    push!(_vars(p), v)
    if haskey(op, "layout") && op["layout"] !== nothing
        p["layout"]["nodes"][v["id"]] = op["layout"]
    end
    v["kind"] == "stock" && push!(st.stocks, v["id"])
    st.all = true
end

# changing the kind: carry the expression over (equation ⇄ value ⇄ rate), drop what the new kind can't have
function _rekind!(v, kind)
    old = v["kind"]
    old == kind && return v
    text = get(v, "equation", get(v, "value", get(v, "rate", nothing)))
    for k in ("equation", "value", "rate")
        delete!(v, k)
    end
    if text !== nothing
        if kind in _PARAM_KINDS
            v["value"] = text
        elseif kind == "stock"
            v["rate"] = text
        else
            v["equation"] = text
        end
    end
    if kind == "stock"
        haskey(v, "rate") || (haskey(v, "inflows") || (v["inflows"] = Any[]); haskey(v, "outflows") || (v["outflows"] = Any[]))
    end
    for k in collect(keys(v))
        (k in _COMMON_FIELDS || k in _KIND_FIELDS[kind]) || delete!(v, k)
    end
    v["kind"] = kind
    return v
end

_OPS["updateVariable"] = function (p, op, st)
    i, v = _getvar(p, op["id"])
    set = op["set"]
    set isa AbstractDict || _bad("set must be an object")
    w = copy(v)
    if haskey(set, "kind") && set["kind"] != w["kind"]
        set["kind"] in VAR_KINDS || _bad("kind must be one of $(join(VAR_KINDS, ", "))")
        _rekind!(w, set["kind"])
    end
    for (k, x) in set
        k in ("id", "deps", "diagnostics", "kind") && continue
        k == "name" && x != w["name"] && _bad("use renameVariable to change a name")
        k == "component" && x != w["component"] && _bad("use moveToComponent to change a component")
        k == "extra" && x isa AbstractDict && (x = Dict{String,Any}(a => b for (a, b) in x if b !== nothing))
        x === nothing ? delete!(w, k) : (w[k] = x)
    end
    if w["kind"] == "stock" && (haskey(set, "inflows") || haskey(set, "outflows"))
        delete!(w, "rate")
    end
    _validate_variable!(p, w)
    _vars(p)[i] = w
    w["kind"] == "stock" && push!(st.stocks, w["id"])
    # a kind change makes a flow of an auxiliary or the reverse: its stocks' flows still name it
    haskey(set, "kind") ? (st.all = true) : push!(st.vars, w["id"])
end

function _drop_layout!(p, id)
    l = p["layout"]
    delete!(l["nodes"], id)
    delete!(l["flows"], id)
    delete!(l["clouds"], "$id:source")
    delete!(l["clouds"], "$id:sink")
    for k in collect(keys(l["links"]))
        (startswith(k, "$id->") || endswith(k, "->$id")) && delete!(l["links"], k)
    end
end

function _delete_variable!(p, id)
    i, v = _getvar(p, id)
    deleteat!(_vars(p), i)
    vars = _vars(p)
    for (j, w) in enumerate(vars)
        w["kind"] == "stock" || continue
        (id in get(w, "inflows", Any[]) || id in get(w, "outflows", Any[])) || continue
        x = copy(w)
        x["inflows"] = Any[f for f in get(w, "inflows", Any[]) if f != id]
        x["outflows"] = Any[f for f in get(w, "outflows", Any[]) if f != id]
        vars[j] = x
    end
    _drop_layout!(p, id)
end

_OPS["deleteVariable"] = function (p, op, st)
    _delete_variable!(p, op["id"])
    st.all = true
end

# the variables whose expressions see a variable of component `comp` by its plain name
function _scope(p, comp)
    comps = Dict(c["id"] => c for c in _comps(p))
    c = comps[comp]
    unnamed(w) = comps[w["component"]]["name"] === nothing
    conn(w) = !unnamed(w) && get(w, "input", false) && haskey(w, "equation")
    if c["name"] === nothing
        return w -> unnamed(w), w -> conn(w)            # (all fields, connection equation only)
    else
        return w -> w["component"] == comp, w -> false
    end
end

function _rename_fields(w, old, new; only_equation = false, skip_equation = false)
    x = nothing
    fields = only_equation ? ("equation",) : EXPR_FIELDS
    for k in fields
        skip_equation && k == "equation" && continue
        s = get(w, k, nothing)
        s isa AbstractString || continue
        r = rename_in(s, old, new)
        r == s && continue
        x === nothing && (x = copy(w))
        x[k] = r
    end
    if !only_equation && haskey(w, "parts")
        parts = Any[]
        changed = false
        for pt in w["parts"]
            e, sel = rename_in(pt["equation"], old, new), rename_in(pt["selector"], old, new)
            changed |= e != pt["equation"] || sel != pt["selector"]
            push!(parts, Dict{String,Any}("selector" => sel, "equation" => e))
        end
        if changed
            x === nothing && (x = copy(w))
            x["parts"] = parts
        end
    end
    return x === nothing ? w : x
end

# replace id `old` by `new` in flows lists and layout keys
function _reid!(p, old, new)
    vars = _vars(p)
    for (j, w) in enumerate(vars)
        (old in get(w, "inflows", Any[]) || old in get(w, "outflows", Any[])) || continue
        x = copy(w)
        haskey(x, "inflows") && (x["inflows"] = Any[f == old ? new : f for f in x["inflows"]])
        haskey(x, "outflows") && (x["outflows"] = Any[f == old ? new : f for f in x["outflows"]])
        vars[j] = x
    end
    l = p["layout"]
    for k in ("nodes", "flows")
        haskey(l[k], old) && (l[k][new] = pop!(l[k], old))
    end
    for e in ("source", "sink")
        haskey(l["clouds"], "$old:$e") && (l["clouds"]["$new:$e"] = pop!(l["clouds"], "$old:$e"))
    end
    for k in collect(keys(l["links"]))
        a, b = split(k, "->"; limit = 2)
        (a == old || b == old) || continue
        l["links"][string(a == old ? new : a, "->", b == old ? new : b)] = pop!(l["links"], k)
    end
end

_OPS["renameVariable"] = function (p, op, st)
    i, v = _getvar(p, op["id"])
    newname = op["newName"]
    _check_ident(newname, "name")
    newname == v["name"] && return
    _, comp = _getcomp(p, v["component"])
    newid = var_id(comp, newname)
    _findvar(p, newid) === nothing || throw(ApiError(409, "`$newid` exists"))
    old = v["name"]
    vars = _vars(p)
    allf, connf = _scope(p, v["component"])
    dotted = comp["name"] === nothing ? nothing : ("$(comp["id"]).$old", "$(comp["id"]).$newname")
    for (j, w) in enumerate(vars)
        x = w
        if allf(w)
            # (a named component's input: its connection equation is in the unnamed scope)
            x = _rename_fields(x, old, newname; skip_equation = comp["name"] !== nothing && get(w, "input", false) &&
                                                               haskey(w, "equation") && _comps_named(p, w))
        elseif connf(w)
            x = _rename_fields(x, old, newname; only_equation = true)
        end
        dotted === nothing || (x = _rename_fields(x, dotted...))
        x === w || (vars[j] = x)
    end
    j = _findvar(p, v["id"])
    x = copy(vars[j])
    x["name"] = newname
    x["id"] = newid
    # its equations' comments, by their keys (`x`, `x(t₀)`, `x[…]`; a connection: its id)
    if haskey(x, "equationComments")
        x["equationComments"] = Dict{String,Any}(_rekey(_rekey(String(k), old, newname), v["id"], newid) => c
                                                 for (k, c) in x["equationComments"])
    end
    vars[j] = x
    _reid!(p, v["id"], newid)
    # where its equations are written: by their keys in its component, by its id among connections
    comps = _comps(p)
    for (k, c) in enumerate(comps)
        order = get(c, "equationOrder", nothing)
        order isa AbstractVector || continue
        own = c["id"] == comp["id"]
        new = Any[_rekey(own ? _rekey(String(n), old, newname) : String(n), v["id"], newid) for n in order]
        new == order || (comps[k] = merge(c, Dict{String,Any}("equationOrder" => new)))
    end
    # time settings that are this variable
    if comp["name"] === nothing
        t = p["doc"]["time"]
        for k in ("start", "stop", "dt", "saveat")
            t[k] == old && (t[k] = newname)
        end
    end
    st.all = true
end
_comps_named(p, w) = (i = _findcomp(p, w["component"]); i !== nothing && _comps(p)[i]["name"] !== nothing)

# a comment above a declaration or an equation: lines that are comments ("# …") or blank
function _check_comment(c, what)
    c isa AbstractString || _bad("$what must be a string")
    all(l -> isempty(strip(l)) || startswith(lstrip(l), '#'), split(c, '\n')) ||
        _bad("$what must be comment lines (each starting with #) or blank lines")
    return nothing
end

# an equation's key with a variable renamed: `x`, `x(t₀)`, `x[…]` (or an id) of `old` → of `new`
_rekey(k::AbstractString, old, new) =
    k == old ? String(new) : (startswith(k, old * "(") || startswith(k, old * "[")) ? new * k[ncodeunits(old)+1:end] : String(k)

_OPS["connectFlow"] = function (p, op, st)
    si, s = _getvar(p, op["stock"])
    fi, f = _getvar(p, op["flow"])
    s["kind"] == "stock" || _bad("`$(s["id"])` is not a stock")
    f["kind"] in ("flow", "auxiliary") || _bad("`$(f["id"])` is a $(f["kind"]): a flow is an auxiliary")
    s["component"] == f["component"] || _bad("a stock's flows are in its component")
    dir = op["direction"]
    dir in ("in", "out") || _bad("direction is \"in\" or \"out\"")
    x = copy(s)
    x["inflows"] = Any[id for id in get(s, "inflows", Any[]) if id != f["id"]]
    x["outflows"] = Any[id for id in get(s, "outflows", Any[]) if id != f["id"]]
    push!(dir == "in" ? x["inflows"] : x["outflows"], f["id"])
    delete!(x, "rate")
    _vars(p)[si] = x
    if f["kind"] != "flow"
        y = copy(f)
        y["kind"] = "flow"
        _vars(p)[fi] = y
        push!(st.vars, f["id"])
    end
    push!(st.vars, s["id"])
    push!(st.stocks, s["id"])
end

_OPS["disconnectFlow"] = function (p, op, st)
    si, s = _getvar(p, op["stock"])
    s["kind"] == "stock" || _bad("`$(s["id"])` is not a stock")
    x = copy(s)
    x["inflows"] = Any[id for id in get(s, "inflows", Any[]) if id != op["flow"]]
    x["outflows"] = Any[id for id in get(s, "outflows", Any[]) if id != op["flow"]]
    _vars(p)[si] = x
    push!(st.vars, s["id"])
end

# at the end of a batch: every stock's flows exist, are flows of its component
function _check_flows(doc, st)
    isempty(st.stocks) && !st.all && return
    byid = Dict(v["id"] => v for v in doc["variables"])
    for v in doc["variables"]
        v["kind"] == "stock" || continue
        (st.all || v["id"] in st.stocks) || continue
        for k in ("inflows", "outflows"), f in get(v, k, Any[])
            w = get(byid, f, nothing)
            w === nothing && _bad("stock `$(v["id"])`: no flow `$f`")
            w["kind"] in ("flow", "auxiliary") || _bad("stock `$(v["id"])`: `$f` is a $(w["kind"]), not a flow")
            w["component"] == v["component"] || _bad("stock `$(v["id"])`: flow `$f` is in another component")
        end
    end
end

# ----- components

function _validate_component(p, c, self = nothing)
    _check_ident(get(c, "id", nothing), "component id")
    n = get(c, "name", nothing)
    n === nothing || _check_ident(n, "component name")
    for x in _comps(p)
        x === self && continue
        x["id"] == c["id"] && throw(ApiError(409, "component `$(c["id"])` exists"))
        n !== nothing && x["name"] == n && throw(ApiError(409, "a component is already named `$n`"))
    end
    haskey(c, "metadata") && !(c["metadata"] isa AbstractDict) && _bad("metadata must be an object")
    if haskey(c, "group")
        g = c["group"]
        (g isa AbstractString && !isempty(strip(g)) && all(x -> !isempty(strip(x)), split(g, '/'))) ||
            _bad("a group is a module path: names separated by /")
    end
    for k in keys(c)
        k in ("id", "name", "title", "metadata", "file", "group", "comment", "equationOrder") || _bad("unknown field `$k`")
    end
end

_OPS["addComponent"] = function (p, op, st)
    c = Dict{String,Any}(String(k) => x for (k, x) in op["component"])
    haskey(c, "name") || (c["name"] = nothing)
    haskey(c, "metadata") || (c["metadata"] = Dict{String,Any}())
    _validate_component(p, c)
    push!(_comps(p), c)
    haskey(op, "region") && op["region"] !== nothing && (p["layout"]["regions"][c["id"]] = op["region"])
    st.all = true
end

_OPS["updateComponent"] = function (p, op, st)
    i, c = _getcomp(p, op["id"])
    x = copy(c)
    for (k, y) in op["set"]
        k == "id" && continue
        y === nothing && k != "name" ? delete!(x, k) : (x[k] = y)
    end
    _follow_module!(x, c, op["set"])
    _validate_component(p, x, c)
    _comps(p)[i] = x
    if get(x, "name", nothing) != get(c, "name", nothing)
        # its variables' ids change with the name
        for (j, v) in enumerate(_vars(p))
            v["component"] == c["id"] || continue
            newid = var_id(x, v["name"])
            w = copy(v)
            w["id"] = newid
            _vars(p)[j] = w
            _reid!(p, v["id"], newid)
        end
    end
    st.all = true
end

function _move!(p, ids, target)
    _, comp = _getcomp(p, target)
    for id in ids
        i, v = _getvar(p, id)
        v["component"] == target && continue
        newid = var_id(comp, v["name"])
        newid != id && _findvar(p, newid) !== nothing && throw(ApiError(409, "`$newid` exists"))
        w = copy(v)
        w["component"] = target
        w["id"] = newid
        _vars(p)[i] = w
        newid == id || _reid!(p, id, newid)
    end
end

_OPS["deleteComponent"] = function (p, op, st)
    i, c = _getcomp(p, op["id"])
    ids = [v["id"] for v in _vars(p) if v["component"] == c["id"]]
    to = get(op, "moveVariablesTo", nothing)
    if to !== nothing
        to == c["id"] && _bad("move the variables to another component")
        _move!(p, ids, to)
    else
        foreach(id -> _delete_variable!(p, id), ids)
    end
    deleteat!(_comps(p), _findcomp(p, c["id"]))
    delete!(p["layout"]["regions"], c["id"])
    st.all = true
end

_OPS["moveToComponent"] = function (p, op, st)
    _move!(p, op["ids"], op["component"])
    st.all = true
end

# ----- dimensions, inputs, units, code

function _set_entity!(xs, key, x)
    i = findfirst(y -> y[key] == x[key], xs)
    i === nothing ? push!(xs, x) : (xs[i] = x)
end
function _delete_entity!(xs, key, k, what)
    i = findfirst(y -> y[key] == k, xs)
    i === nothing && _missing("no $what `$k`")
    deleteat!(xs, i)
end
_entity(x) = (x isa AbstractDict || _bad("expected an object"); Dict{String,Any}(String(k) => y for (k, y) in x))

_OPS["setDimension"] = function (p, op, st)
    d = _entity(op["dimension"])
    _check_ident(get(d, "name", nothing), "dimension")
    els = get(d, "elements", nothing)
    (els isa AbstractVector && !isempty(els) && all(e -> e isa AbstractString && !isempty(e), els) && allunique(els)) ||
        _bad("a dimension has elements: a list of different names")
    sub = get(d, "subrangeOf", nothing)
    if sub !== nothing
        i = findfirst(x -> x["name"] == sub, p["doc"]["dimensions"])
        i === nothing && _bad("no dimension `$sub`")
        Set(els) ⊆ Set(p["doc"]["dimensions"][i]["elements"]) || _bad("the elements of a subrange are elements of `$sub`")
    end
    for k in keys(d)
        k in ("name", "elements", "subrangeOf", "description", "comment") || _bad("unknown field `$k`")
    end
    _set_entity!(p["doc"]["dimensions"], "name", d)
    st.all = true
end

_OPS["deleteDimension"] = function (p, op, st)
    n = op["name"]
    users = [v["id"] for v in _vars(p) if n in v["dims"]]
    isempty(users) || throw(ApiError(409, "dimension `$n` is used by $(join(users, ", "))"))
    _delete_entity!(p["doc"]["dimensions"], "name", n, "dimension")
    st.all = true
end

_OPS["setInput"] = function (p, op, st)
    x = _entity(op["input"])
    _check_ident(get(x, "name", nothing), "input")
    if !(get(x, "expr", nothing) isa AbstractString && !isempty(x["expr"]))
        (get(x, "file", nothing) isa AbstractString && !isempty(x["file"]) && get(x, "sheet", nothing) isa AbstractString) ||
            _bad("an input has a file and a sheet")
    end
    haskey(x, "file") || (x["file"] = "")
    haskey(x, "sheet") || (x["sheet"] = "")
    _set_entity!(p["doc"]["inputs"], "name", x)
    st.all = true
end
_OPS["deleteInput"] = (p, op, st) -> (_delete_entity!(p["doc"]["inputs"], "name", op["name"], "input"); st.all = true)

_OPS["setUnit"] = function (p, op, st)
    u = _entity(op["unit"])
    _check_ident(get(u, "symbol", nothing), "unit symbol")
    _check_ident(get(u, "name", nothing), "unit name")
    get(u, "definition", nothing) isa AbstractString || _bad("a unit has a definition (\"\" for a new dimension)")
    _set_entity!(p["doc"]["units"], "symbol", u)
end
_OPS["deleteUnit"] = (p, op, st) -> _delete_entity!(p["doc"]["units"], "symbol", op["symbol"], "unit")

_OPS["setCode"] = function (p, op, st)
    b = _entity(op["block"])
    (get(b, "id", nothing) isa AbstractString && !isempty(b["id"])) || _bad("a code block has an id")
    get(b, "source", nothing) isa AbstractString || _bad("a code block has a source")
    f = get(b, "file", "code.jl")
    (f isa AbstractString && endswith(f, ".jl") && !occursin("..", f) && !isabspath(f)) ||
        _bad("a code block's file is a .jl file of the project")
    b["file"] = f
    _set_entity!(p["doc"]["code"], "id", b)
    st.all = true
end
_OPS["deleteCode"] = (p, op, st) -> (_delete_entity!(p["doc"]["code"], "id", op["id"], "code block"); st.all = true)

# ----- settings

_OPS["setTime"] = function (p, op, st)
    t = p["doc"]["time"]
    for (k, x) in op["time"]
        k in ("start", "stop", "dt", "saveat", "unit") || _bad("unknown time setting `$k`")
        if k == "unit"
            x isa AbstractString || _bad("the time unit is a string")
        else
            (x isa Real || (x isa AbstractString && _ident(x))) || _bad("$k is a number or a variable's name")
        end
        t[k] = x
    end
end

_OPS["setNumerics"] = function (p, op, st)
    op["numerics"] in ("julia", "python") || _bad("numerics is \"julia\" or \"python\"")
    p["doc"]["numerics"] = op["numerics"]
end

# ----- layout

_OPS["layout"] = function (p, op, st)
    set = op["set"]
    set isa AbstractDict || _bad("set must be an object")
    for (k, m) in set
        k in _LAYOUT_MAPS || _bad("layout has no map `$k`")
        m isa AbstractDict || _bad("layout.$k must be an object")
        target = p["layout"][k]
        for (key, x) in m
            x === nothing ? delete!(target, key) : (target[key] = x)
        end
    end
end

_OPS["setLenses"] = (p, op, st) -> (op["lenses"] isa AbstractVector || _bad("lenses must be an array");
                                    p["layout"]["lenses"] = op["lenses"])
_OPS["setStories"] = (p, op, st) -> (op["stories"] isa AbstractVector || _bad("stories must be an array");
                                     p["layout"]["stories"] = op["stories"])

# a component whose module (or title) changes moves with it, unless its file was chosen
function _follow_module!(x, c, set)
    haskey(set, "file") && return x
    (get(x, "group", nothing) == get(c, "group", nothing) && get(x, "title", nothing) == get(c, "title", nothing)) && return x
    f = get(c, "file", nothing)
    if f === nothing || f == default_component_file(c)
        haskey(x, "group") ? (x["file"] = default_component_file(x)) : delete!(x, "file")
    end
    return x
end

# ----- modules from titles

export group_by_title_prefix!

"""
    group_by_title_prefix!(project; seps = ['-', ':', '.']) -> Dict

When most components without a `group` have a title with a module prefix
before a separator (`"CLIMATE-Carbon cycle"`, `"Energy: availability"`), set
their `group` to the prefix (as written in the first title that has it;
Title-cased when it is all capitals: `"CLIMATE"` → `"Climate"`) and their
`title` to the rest. Changes `project` and returns the patch (empty when
nothing changed).
"""
function group_by_title_prefix!(project::AbstractDict; seps = ['-', ':', '.'])
    before = snapshot(project)
    _group_by_title_prefix!(project, seps)
    return diff_patch(before, project)
end

function _title_split(title, seps)
    k = findfirst(ch -> ch in seps, title)
    k === nothing && return nothing
    pre, rest = strip(title[1:prevind(title, k)]), strip(title[nextind(title, k):end])
    (isempty(pre) || isempty(rest)) && return nothing
    return String(pre), String(rest)
end

function _module_name(pre)
    any(isletter, pre) && uppercase(pre) == pre || return pre
    return join((uppercasefirst(lowercase(w)) for w in split(pre, ' ')), ' ')
end

function _group_by_title_prefix!(p, seps)
    comps = p["doc"]["components"]
    cands = [i for (i, c) in enumerate(comps) if !haskey(c, "group") && get(c, "title", nothing) isa AbstractString]
    splits = Dict(i => _title_split(comps[i]["title"], seps) for i in cands)
    n = count(i -> splits[i] !== nothing, cands)
    (n > 0 && 2n > length(cands)) || return p
    names = Dict{String,String}()       # (lowercase prefix → module name, from the first)
    grouped = Int[]
    for i in cands
        sp = splits[i]
        sp === nothing && continue
        g = get!(names, lowercase(sp[1]), _module_name(sp[1]))
        x = copy(comps[i])
        x["group"] = g
        x["title"] = sp[2]
        x["file"] = default_component_file(x)   # grouping reorganises the files too
        comps[i] = x
        push!(grouped, i)
    end
    _nest_submodules!(comps, grouped, seps)
    return p
end

# Inside a module, titles that again share prefixes ("SUPPLY-Coal", "SUPPLY-Oil") make
# submodules ("Energy/Supply"), recursively.  A prefix is a submodule only when at least
# two of the module's components have it, so a separator inside a name ("CO2-eq") stays.
function _nest_submodules!(comps, idx, seps)
    bygroup = Dict{String,Vector{Int}}()
    for i in idx
        push!(get!(bygroup, comps[i]["group"], Int[]), i)
    end
    for (g, members) in bygroup
        length(members) >= 2 || continue
        splits = Dict(i => _title_split(comps[i]["title"], seps) for i in members)
        counts = Dict{String,Int}()
        for sp in values(splits)
            sp === nothing || (counts[lowercase(sp[1])] = get(counts, lowercase(sp[1]), 0) + 1)
        end
        names = Dict{String,String}()
        nested = Int[]
        for i in members
            sp = splits[i]
            (sp === nothing || counts[lowercase(sp[1])] < 2) && continue
            sub = get!(names, lowercase(sp[1]), _module_name(sp[1]))
            x = copy(comps[i])
            x["group"] = g * "/" * sub
            x["title"] = sp[2]
            x["file"] = default_component_file(x)   # grouping reorganises the files too
        comps[i] = x
            push!(nested, i)
        end
        isempty(nested) || _nest_submodules!(comps, nested, seps)
    end
    return comps
end

_OPS["groupByTitlePrefix"] = function (p, op, st)
    seps = get(op, "seps", nothing)
    seps = seps === nothing ? ['-', ':', '.'] :
        (seps isa AbstractVector && all(x -> x isa AbstractString && length(x) == 1, seps) ? [only(x) for x in seps] :
         _bad("seps are one-character strings"))
    _group_by_title_prefix!(p, seps)
end
