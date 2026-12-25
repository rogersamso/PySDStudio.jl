# Copy and paste: model fragments (docs/src/dev/design.md §3.5) and the `paste`
# operation that adds one to the project, renaming what clashes.

export fragment

const FRAGMENT_FORMAT = "pysdstudio-fragment/1"

# ---------------------------------------------------------------------------
# building a fragment

"""
    fragment(project, ids) -> Dict

A model fragment (docs/src/dev/design.md §3.5) holding the variables `ids`
(variable ids; `"region:<key>"` takes a whole region: a component is copied as
a component, a view region as its variables), with what they need elsewhere:
the dimensions they use (and the parents of subranges), the custom units their
units name, and their layout (positions, pipes, the links between them).

A flow whose stock is not copied gets a cloud where that stock was; a stock
keeps only the flows that are copied with it.
"""
function fragment(p::AbstractDict, ids::AbstractVector)
    doc, L = p["doc"], p["layout"]
    vars = Dict(v["id"] => v for v in doc["variables"])
    comps = Dict(c["id"] => c for c in doc["components"])
    regionof(v) = get(get(L["nodes"], v["id"], Dict()), "region", v["component"])
    take = String[]
    whole = String[]
    for id in ids
        id isa AbstractString || _bad("ids are strings")
        if startswith(id, "region:")
            key = id[8:end]
            haskey(comps, key) && !(key in whole) && push!(whole, key)
            for v in doc["variables"]
                (regionof(v) == key || (haskey(comps, key) && v["component"] == key)) && push!(take, v["id"])
            end
        else
            haskey(vars, id) || _missing("no variable `$id`")
            push!(take, id)
        end
    end
    take = unique(take)
    inside = Set(take)
    out = Any[]
    for id in take
        v = Dict{String,Any}(k => x for (k, x) in vars[id] if !(k in ("deps", "diagnostics")))
        if v["kind"] == "stock"
            for k in ("inflows", "outflows")
                haskey(v, k) && (v[k] = Any[f for f in v[k] if f in inside])
            end
        end
        push!(out, v)
    end
    # dimensions: used ones, then subrange parents
    dims = Dict(d["name"] => d for d in doc["dimensions"])
    used = String[]
    queue = String[d for v in out for d in v["dims"]]
    while !isempty(queue)
        n = popfirst!(queue)
        (n in used || !haskey(dims, n)) && continue
        push!(used, n)
        parent = get(dims[n], "subrangeOf", nothing)
        parent === nothing || push!(queue, parent)
    end
    # parents first, so a paste can add them in order
    sort!(used; by = n -> (get(dims[n], "subrangeOf", nothing) !== nothing, n))
    units = Any[u for u in doc["units"] if any(v -> _mentions(v["unit"], u["symbol"]), out)]
    # layout
    nodes, flows, clouds, links, regions = (Dict{String,Any}() for _ in 1:5)
    for id in take
        haskey(L["nodes"], id) && (nodes[id] = L["nodes"][id])
        haskey(L["flows"], id) && (flows[id] = L["flows"][id])
    end
    stocks_of = Dict{Tuple{String,String},String}()      # (flow, end) → stock
    for v in doc["variables"]
        v["kind"] == "stock" || continue
        foreach(f -> stocks_of[(f, "sink")] = v["id"], get(v, "inflows", Any[]))
        foreach(f -> stocks_of[(f, "source")] = v["id"], get(v, "outflows", Any[]))
    end
    for id in take
        vars[id]["kind"] == "flow" || continue
        for e in ("source", "sink")
            key = "$id:$e"
            s = get(stocks_of, (id, e), nothing)
            if s === nothing
                haskey(L["clouds"], key) && (clouds[key] = L["clouds"][key])
            elseif !(s in inside) && haskey(L["nodes"], s)
                n = L["nodes"][s]
                clouds[key] = Dict{String,Any}("x" => n["x"], "y" => n["y"])   # the stock stays behind: a cloud there
            end
        end
    end
    for (k, x) in L["links"]
        a, b = split(k, "->"; limit = 2)
        (a in inside && b in inside) && (links[k] = x)
    end
    for c in whole
        haskey(L["regions"], c) && (regions[c] = L["regions"][c])
    end
    return Dict{String,Any}("format" => FRAGMENT_FORMAT, "model" => p["name"],
                            "variables" => out, "components" => Any[comps[c] for c in whole],
                            "dimensions" => Any[dims[n] for n in used], "units" => units,
                            "layout" => Dict{String,Any}("nodes" => nodes, "flows" => flows, "clouds" => clouds,
                                                         "links" => links, "regions" => regions))
end

# does a unit string name the unit symbol (as a whole word)?
_mentions(unit, sym) = unit isa AbstractString &&
    occursin(Regex("(?<![\\p{L}\\p{N}_])" * _reescape(sym) * "(?![\\p{L}\\p{N}_])"), unit)
_reescape(s) = replace(s, r"([\\^$.|?*+()\[\]{}])" => s"\\\1")

# ---------------------------------------------------------------------------
# free names

# "population" → "population_2", "population_2" → "population_3": the first free `<base>_<n>`
function _free_name(name::AbstractString, taken)
    name in taken || return String(name)
    m = match(r"^(.*?)_(\d+)$", name)
    base, n = m === nothing ? (name, 2) : (m[1], parse(Int, m[2]) + 1)
    while "$(base)_$n" in taken
        n += 1
    end
    return "$(base)_$n"
end

# "Population" → "Population 2", "Population 2" → "Population 3"
function _free_title(title::AbstractString, taken)
    title in taken || return String(title)
    m = match(r"^(.*?) (\d+)$", title)
    base, n = m === nothing ? (title, 2) : (m[1], parse(Int, m[2]) + 1)
    while "$base $n" in taken
        n += 1
    end
    return "$base $n"
end

# names a variable of component `comp` can't take: the variables of its namespace, dimensions, inputs
function _taken_names(p, comp)
    named = comp["name"] !== nothing
    unnamed = Set(c["id"] for c in _comps(p) if c["name"] === nothing)
    taken = Set{String}()
    for v in _vars(p)
        (named ? v["component"] == comp["id"] : v["component"] in unnamed) && push!(taken, v["name"])
    end
    foreach(d -> push!(taken, d["name"]), p["doc"]["dimensions"])
    foreach(i -> push!(taken, i["name"]), p["doc"]["inputs"])
    return taken
end

# ---------------------------------------------------------------------------
# the operation

_point(x) = x isa AbstractDict && get(x, "x", nothing) isa Real && get(x, "y", nothing) isa Real
_moved(pt, dx, dy) = (q = Dict{String,Any}(String(k) => v for (k, v) in pt); q["x"] = pt["x"] + dx; q["y"] = pt["y"] + dy; q)

function _check_fragment(f)
    f isa AbstractDict || _bad("fragment must be an object")
    get(f, "format", nothing) == FRAGMENT_FORMAT || _bad("not a model fragment (format `$FRAGMENT_FORMAT`)")
    for k in ("variables", "components", "dimensions", "units")
        x = get(f, k, Any[])
        (x isa AbstractVector && all(y -> y isa AbstractDict, x)) || _bad("fragment.$k must be an array of objects")
    end
    l = get(f, "layout", Dict())
    l isa AbstractDict || _bad("fragment.layout must be an object")
    for k in ("nodes", "flows", "clouds", "links", "regions")
        get(l, k, Dict()) isa AbstractDict || _bad("fragment.layout.$k must be an object")
    end
end

_OPS["paste"] = function (p, op, st)
    f = op["fragment"]
    _check_fragment(f)
    notes = Any[]
    note(sev, msg) = push!(notes, Dict{String,Any}("severity" => sev, "message" => msg))
    doc = p["doc"]
    fl = get(f, "layout", Dict())
    lget(k) = get(fl, k, Dict())

    # dimensions and units: add what's missing, keep this model's when they differ
    for d in get(f, "dimensions", Any[])
        name = get(d, "name", nothing)
        i = findfirst(x -> x["name"] == name, doc["dimensions"])
        if i === nothing
            _OPS["setDimension"](p, Dict("dimension" => d), st)
        elseif doc["dimensions"][i]["elements"] != get(d, "elements", nothing)
            note("warning", "dimension `$name` has other elements in this model: kept this model's")
        end
    end
    for u in get(f, "units", Any[])
        i = findfirst(x -> x["symbol"] == get(u, "symbol", nothing), doc["units"])
        if i === nothing
            _OPS["setUnit"](p, Dict("unit" => u), st)
        elseif doc["units"][i]["definition"] != get(u, "definition", nothing)
            note("warning", "unit `$(u["symbol"])` has another definition in this model: kept this model's")
        end
    end

    # components copied whole: new components (id, name and title made free)
    target = get(op, "component", nothing)
    target === nothing && (isempty(_comps(p)) ? _bad("the model has no component") : (target = _comps(p)[1]["id"]))
    _, tcomp = _getcomp(p, target)
    region = get(op, "region", nothing)
    region === nothing || region isa AbstractString || _bad("region must be a string")
    newcomp = Dict{String,Any}()          # source component id → new component
    newcomps = String[]
    for c in get(f, "components", Any[])
        x = Dict{String,Any}(String(k) => v for (k, v) in c)
        src = get(x, "id", nothing)
        _check_ident(src, "component id")
        x["id"] = _free_name(src, Set(String[y["id"] for y in _comps(p)]))
        n = get(x, "name", nothing)
        n === nothing || (x["name"] = _free_name(n, Set(String[y["name"] for y in _comps(p) if y["name"] !== nothing])))
        haskey(x, "title") && (x["title"] = _free_title(x["title"], Set(String[get(y, "title", y["id"]) for y in _comps(p)])))
        delete!(x, "file")                   # a file of its own, from its id and group
        haskey(x, "metadata") || (x["metadata"] = Dict{String,Any}())
        haskey(x, "name") || (x["name"] = nothing)
        _validate_component(p, x)
        push!(_comps(p), x)
        newcomp[src] = x
        push!(newcomps, x["id"])
    end

    # variables: their target component, then free names
    fvars = Any[_entity(v) for v in get(f, "variables", Any[])]
    srcids = String[]
    for v in fvars
        (get(v, "id", nothing) isa AbstractString && _ident(get(v, "name", nothing))) ||
            _bad("a fragment variable has an id and a valid name")
        v["id"] in srcids && _bad("variable `$(v["id"])` is twice in the fragment")
        push!(srcids, v["id"])
    end
    dest = Dict{String,Any}()             # source id → target component
    for v in fvars
        dest[v["id"]] = get(newcomp, get(v, "component", ""), tcomp)
    end
    taken = Dict{String,Set{String}}()    # namespace → names taken
    space(c) = c["name"] === nothing ? "" : c["id"]
    takenof(c) = get!(() -> _taken_names(p, c), taken, space(c))
    newname = Dict{String,String}()
    pending = Any[]
    for v in fvars                        # names that are free keep them
        t = takenof(dest[v["id"]])
        if v["name"] in t
            push!(pending, v)
        else
            newname[v["id"]] = v["name"]
            push!(t, v["name"])
        end
    end
    for v in pending                      # the others: the first free "<name>_<n>"
        t = takenof(dest[v["id"]])
        n = _free_name(v["name"], t)
        newname[v["id"]] = n
        push!(t, n)
    end
    newid = Dict(id => var_id(dest[id], newname[id]) for id in srcids)

    # rewrite references inside the fragment: plain names within a source namespace (the
    # unnamed components share one; a named component's variables have dotted ids), dotted
    # ones (`comp.x`) wherever a variable of a named component got a new id
    srcspace(v) = occursin('.', v["id"]) ? String(get(v, "component", "")) : ""
    renames = Dict{String,Vector{Tuple{String,String}}}()
    dotted = Tuple{String,String}[]
    for v in fvars
        old, new = v["name"], newname[v["id"]]
        old == new || push!(get!(renames, srcspace(v), Tuple{String,String}[]), (old, new))
        occursin('.', v["id"]) && newid[v["id"]] != v["id"] && push!(dotted, (v["id"], newid[v["id"]]))
    end
    pasted = String[]
    for v in fvars
        w = copy(v)
        delete!(w, "deps"); delete!(w, "diagnostics")
        for (old, new) in get(renames, srcspace(v), Tuple{String,String}[])
            w = _rename_fields(w, old, new)
        end
        for (old, new) in dotted
            w = _rename_fields(w, old, new)
        end
        c = dest[v["id"]]
        w["name"] = newname[v["id"]]
        w["component"] = c["id"]
        w["id"] = newid[v["id"]]
        if w["kind"] == "stock"
            for k in ("inflows", "outflows")
                haskey(w, k) || continue
                gone = [x for x in w[k] if !haskey(newid, x)]
                isempty(gone) || note("info", "`$(w["id"])`: $(join(gone, ", ")) not pasted with it, left out of its rate")
                w[k] = Any[newid[x] for x in w[k] if haskey(newid, x) && dest[x] === c]
            end
            push!(st.stocks, w["id"])
        end
        for d in get(w, "dims", Any[])
            any(x -> x["name"] == d, doc["dimensions"]) ||
                _bad("`$(v["id"])` uses dimension `$d`, which is neither in the fragment nor in this model")
        end
        _validate_variable!(p, w)
        _findvar(p, w["id"]) === nothing || throw(ApiError(409, "`$(w["id"])` exists"))
        push!(_vars(p), w)
        push!(pasted, w["id"])
    end
    renamed = Dict{String,Any}(id => newid[id] for id in srcids if newid[id] != id)

    # layout: the fragment's centre at `at` (default: 40 px right and down of where it was)
    nodes = lget("nodes")
    pts = [nodes[id] for id in srcids if haskey(nodes, id) && _point(nodes[id])]
    at = get(op, "at", nothing)
    at === nothing || _point(at) || _bad("at is a point {x, y}")
    dx = dy = 40
    if at !== nothing && !isempty(pts)
        cx = (minimum(q["x"] for q in pts) + maximum(q["x"] for q in pts)) / 2
        cy = (minimum(q["y"] for q in pts) + maximum(q["y"] for q in pts)) / 2
        dx, dy = round(Int, at["x"] - cx), round(Int, at["y"] - cy)
    end
    L = p["layout"]
    for id in srcids
        n = get(nodes, id, nothing)
        _point(n) || continue
        q = _moved(n, dx, dy)
        delete!(q, "region")
        dest[id] === tcomp && region !== nothing && (q["region"] = region)
        L["nodes"][newid[id]] = q
        fp = get(lget("flows"), id, nothing)
        if fp isa AbstractDict && get(fp, "points", nothing) isa AbstractVector && all(_point, fp["points"])
            L["flows"][newid[id]] = Dict{String,Any}("points" => Any[_moved(x, dx, dy) for x in fp["points"]])
        end
        for e in ("source", "sink")
            c = get(lget("clouds"), "$id:$e", nothing)
            _point(c) && (L["clouds"]["$(newid[id]):$e"] = _moved(c, dx, dy))
        end
    end
    for (k, x) in lget("links")
        ab = split(k, "->"; limit = 2)
        length(ab) == 2 && haskey(newid, ab[1]) && haskey(newid, ab[2]) && x isa AbstractDict &&
            (L["links"]["$(newid[ab[1]])->$(newid[ab[2]])"] = x)
    end
    for (src, c) in newcomp
        r = get(lget("regions"), src, nothing)
        if r isa AbstractDict && _point(r)
            q = _moved(r, dx, dy)
            haskey(c, "title") && (q["title"] = c["title"])
            L["regions"][c["id"]] = q
        end
    end

    # names the pasted expressions use that this model doesn't have
    ctxs = Dict{String,NameContext}()
    for id in pasted
        w = _vars(p)[_findvar(p, id)]
        ctx = get!(() -> name_context(doc, w["component"]), ctxs, w["component"])
        unknown = variable_deps(w, ctx)[2]
        isempty(unknown) || note("warning", "`$id` uses $(join(("`$u`" for u in unknown), ", ")), not in this model")
    end
    st.all = true
    st.result = Dict{String,Any}("ids" => pasted, "components" => newcomps, "renamed" => renamed, "notes" => notes)
end
