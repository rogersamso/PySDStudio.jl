# Document → DSL files, in the translator's folder layout: the main file,
# dims.jl, units.jl, inputs.jl, one file per component, code.jl. The output is
# deterministic (declarations: parameters then variables, by name; equations
# by name), so saving an unchanged model writes the same bytes.

"""
    generate_code(project) -> Dict{String,String}

The DSL files of `project` (a Project Dict): relative path ⇒ content. The
layout file is not included (see [`write_project`](@ref)).
"""
function generate_code(project::AbstractDict)
    doc = project["doc"]
    name = project["name"]
    mainrel = "$name.jl"
    files = Dict{String,Vector{String}}()       # file → pieces
    order = String[]                             # include order
    add(file, piece) = (haskey(files, file) || (files[file] = String[]; push!(order, file)); push!(files[file], piece))

    # units: a module of the units Unitful lacks, then the code kept in units.jl
    isempty(doc["units"]) || add("units.jl", units_code(doc["units"]))
    # a block with nothing in it (just added, or emptied) writes no file
    blocks = [b for b in doc["code"] if !isempty(strip(something(get(b, "source", ""), "")))]
    for b in blocks
        _code_file(b, mainrel) == "units.jl" && add("units.jl", b["source"])
    end
    isempty(doc["dimensions"]) || add("dims.jl", dims_code(doc["dimensions"]))
    isempty(doc["inputs"]) || add("inputs.jl", inputs_code(doc["inputs"]))
    for b in blocks
        f = _code_file(b, mainrel)
        f == "units.jl" || add(f, b["source"])
    end
    first_unnamed = findfirst(c -> c["name"] === nothing, doc["components"])
    for (k, c) in enumerate(doc["components"])
        add(component_file(c, mainrel), component_code(doc, c; connections = k == first_unnamed))
    end

    out = Dict{String,String}()
    for f in order
        out[f] = _file_header(f, doc) * join(files[f], "\n\n") * "\n"
    end
    out[mainrel] = main_code(project, order)
    return out
end

_code_file(b, mainrel) = (f = get(b, "file", "code.jl"); (f === nothing || isempty(f) || f == mainrel) ? "code.jl" : f)

"""
    component_file(c, mainrel) -> String

The file a component is written in: its `file`, else `<id>.jl` (not the main
file's name).
"""
function component_file(c::AbstractDict, mainrel::AbstractString = "")
    f = get(c, "file", nothing)
    (f isa AbstractString && !isempty(f) && f != mainrel) && return f
    return default_component_file(c, mainrel)
end

"""
    default_component_file(c, mainrel = "") -> String

Where a component goes when it has no `file`: `<id>.jl` at the top level, or,
with a `group`, one folder per module of the path and the title as the name,
all snake_case (`climate/carbon_cycle.jl`).
"""
function default_component_file(c::AbstractDict, mainrel::AbstractString = "")
    g = get(c, "group", nothing)
    if g isa AbstractString && !isempty(strip(g))
        t = get(c, "title", nothing)
        stem = snake_case(t isa AbstractString && !isempty(strip(t)) ? t : c["id"])
        isempty(stem) && (stem = snake_case(c["id"]))
        return join([snake_case(x) for x in split(g, '/') if !isempty(strip(x))], "/") * "/" * stem * ".jl"
    end
    f = "$(c["id"]).jl"
    return f == mainrel ? "$(c["id"])_equations.jl" : f
end

"""
    snake_case(s) -> String

`s` as a file or folder name: lowercase words joined with `_`
(`"Carbon cycle"` → `"carbon_cycle"`).
"""
function snake_case(s::AbstractString)
    out = replace(lowercase(strip(s)), r"[^\p{L}\p{N}]+" => "_")
    return strip(out, '_')
end

function _file_header(f, doc)
    f == "dims.jl" && return ""
    f == "units.jl" && return ""
    f == "inputs.jl" && return ""
    f == "code.jl" && return "# Julia code kept verbatim: helper functions, types, values the equations use.\n\n"
    return ""
end

function main_code(project, order)
    doc, name = project["doc"], project["name"]
    io = IOBuffer()
    println(io, "# $name: a PySD.jl model (written by PySDStudio).")
    println(io, "using PySD, DimensionalData")
    # the PySD.jl it was saved with: an incompatible one says so when the model loads
    println(io, "check_compat(v\"", pkgversion(PySD), "\")")
    for f in order
        println(io, "include(", repr(f), ")")
    end
    println(io)
    sets = join((c["id"] for c in doc["components"]), ", ")
    t = doc["time"]
    settings = String[]
    isempty(doc["inputs"]) || push!(settings, "inputs")
    if all(x -> x isa Real, (t["start"], t["stop"], t["dt"]))
        push!(settings, "time = $(_lit(t["start"])):$(_lit(t["dt"])):$(_lit(t["stop"]))")
    else
        push!(settings, "time = ($(_setting(t["start"])), $(_setting(t["stop"]))), dt = $(_setting(t["dt"]))")
    end
    push!(settings, "saveat = $(_setting(t["saveat"]))")
    tail = String["time_unit = $(_unit_code(t["unit"]))"]
    get(doc, "numerics", "julia") == "python" && push!(tail, "numerics = :python")
    println(io, name, " = Model(", sets, ";")
    println(io, "    ", join(settings, ", "), ",")
    println(io, "    ", join(tail, ", "), ")")
    return String(take!(io))
end

_lit(x::Integer) = string(x)
_lit(x::Real) = isinteger(x) && abs(x) < 1e15 ? string(Int(x)) : repr(Float64(x))
_lit(x) = string(x)
_setting(x::Real) = _lit(x)
_setting(x::AbstractString) = (n = tryparse(Float64, x); n === nothing ? ":" * x : _lit(n))
_setting(x) = string(x)

_unit_code(u) = (u === nothing || isempty(u)) ? "NoUnits" : "u" * repr(String(u))

"""
    dims_code(dimensions) -> String

dims.jl: `const x_elements = [:a, :b]` and `const x = Dim{:x}(x_elements)` for
each dimension, in order.
"""
function dims_code(dims)
    io = IOBuffer()
    println(io, "# Dimensions and their subsets: plain Julia values.")
    println(io, "using DimensionalData: Dim")
    println(io)
    for (k, d) in enumerate(dims)
        n = d["name"]
        els = join((":" * _elem(e) for e in d["elements"]), ", ")
        println(io, "const $(n)_elements = [$els]")
        print(io, "const $n = Dim{:$n}($(n)_elements)")
        k < length(dims) && println(io)
    end
    return String(take!(io))
end
_elem(e) = Base.isidentifier(e) ? String(e) : "var" * repr(String(e))

"""
    inputs_code(inputs) -> String

inputs.jl: `inputs = (; name = excel(file, sheet), …)`. A relative file is
relative to the project folder (`joinpath(@__DIR__, file)`).
"""
function inputs_code(inputs)
    io = IOBuffer()
    println(io, "# Input sheets, given to Model by name; a different scenario is a different")
    println(io, "# sheet given to the run: run_model(model; inputs = (; name = excel(…))).")
    items = String[]
    for i in inputs
        ex = get(i, "expr", nothing)
        if ex isa AbstractString && !isempty(ex)
            push!(items, "$(i["name"]) = $(normalize_expr(ex))")
        else
            f = i["file"]
            path = isabspath(f) ? repr(f) : "joinpath(@__DIR__, $(repr(f)))"
            push!(items, "$(i["name"]) = excel($path, $(repr(i["sheet"])))")
        end
    end
    print(io, "inputs = (; ", join(items, ",\n            "), ")")
    return String(take!(io))
end

"""
    units_code(units) -> String

units.jl: a module `StudioUnits` declaring the units (`@unit symbol "symbol"
Name definition false`; a unit without a definition is a dimension of its own),
registered with Unitful.
"""
function units_code(units)
    io = IOBuffer()
    println(io, "# Units of the model that Unitful.jl and PySD.jl don't have.")
    println(io, "import Unitful")
    println(io, "module StudioUnits")
    println(io, "using Unitful")
    println(io, "using Unitful: @dimension, @refunit, @unit")
    for u in units
        s, n, d = u["symbol"], u["name"], strip(u["definition"])
        if isempty(d)
            println(io, "@dimension 𝐃$s ", repr(s), " Dim$n")
            println(io, "@refunit $s ", repr(s), " $n 𝐃$s false")
        else
            println(io, "@unit $s ", repr(s), " $n $(normalize_expr(d)) false")
        end
    end
    println(io, "const localfactors = copy(Unitful.basefactors)")
    println(io, "function __init__()")
    println(io, "    merge!(Unitful.basefactors, localfactors)")
    println(io, "    Unitful.register(StudioUnits)")
    println(io, "end")
    println(io, "end")
    print(io, "Unitful.register(StudioUnits)")
    return String(take!(io))
end

# ---------------------------------------------------------------------------
# a component

const _PARAM_KINDS = ("parameter", "lookup", "data")

"""
    component_code(doc, c; connections = false) -> String

The `@equations` block of component `c`. With `connections`, also the
equations that connect the inputs of named components (`retailer.x ~ …`).
"""
function component_code(doc, c; connections::Bool = false)
    vars = sort!([v for v in doc["variables"] if v["component"] == c["id"]]; by = v -> v["name"])
    params = filter(v -> v["kind"] in _PARAM_KINDS, vars)
    others = filter(v -> !(v["kind"] in _PARAM_KINDS), vars)
    named = c["name"] !== nothing
    io = IOBuffer()
    title = get(c, "title", nothing)
    println(io, "# ", title === nothing ? c["id"] : title, ": ", length(vars), length(vars) == 1 ? " variable." : " variables.")
    println(io)
    head = String[]
    named && push!(head, ":" * c["name"])
    title === nothing || push!(head, "title = " * repr(title))
    group = get(c, "group", nothing)
    group isa AbstractString && !isempty(group) && push!(head, "group = " * repr(group))
    for k in sort!(collect(keys(get(c, "metadata", Dict()))))
        push!(head, "$k = " * _meta_value(c["metadata"][k]))
    end
    println(io, c["id"], " = @equations ", join((h * " " for h in head)), "begin")
    if !isempty(params)
        println(io, "    @parameters begin")
        for v in params
            println(io, "        ", _decl_target(v, false), " = ", normalize_expr(get(v, "value", "")), ",")
            println(io, "            ", _meta_code(v))
        end
        println(io, "    end")
    end
    if !isempty(others)
        println(io, "    @variables begin")
        for v in others
            d = get(v, "inputDefault", nothing)
            dflt = d isa AbstractString && !isempty(strip(d)) ? " = " * normalize_expr(d) : ""
            println(io, "        ", _decl_target(v, v["kind"] != "initial"), dflt, ", ", _meta_code(v))
        end
        println(io, "    end")
    end
    eqs = String[]
    for v in others
        append!(eqs, _equations(v, named))
    end
    if connections
        comps = Dict(x["id"] => x for x in doc["components"])
        conn = sort!([v for v in doc["variables"] if get(v, "input", false) && haskey(v, "equation") &&
                      get(comps, v["component"], Dict("name" => nothing))["name"] !== nothing]; by = v -> v["id"])
        for v in conn
            push!(eqs, "$(v["component"]).$(v["name"]) ~ $(normalize_expr(v["equation"]))")
        end
    end
    if !isempty(eqs)
        println(io)
        for e in eqs
            println(io, "    ", e)
        end
    end
    print(io, "end")
    return String(take!(io))
end

function _decl_target(v, timevarying::Bool)
    s = v["name"] * (timevarying ? "(t)" : "")
    isempty(v["dims"]) || (s *= "[" * join(v["dims"], ", ") * "]")
    return s
end

function _equations(v, named_component::Bool)
    n = v["name"]
    out = String[]
    parts = get(v, "parts", Any[])
    # an input of a named component: its connection is written in the unnamed component
    conn = named_component && get(v, "input", false)
    if v["kind"] == "stock"
        if !isempty(parts)
            for p in parts
                push!(out, "∂t($n[$(p["selector"])]) ~ $(normalize_expr(p["equation"]))")
            end
        else
            push!(out, "∂t($n) ~ $(stock_rate(v))")
        end
        iv = get(v, "initialValue", nothing)
        iv isa AbstractString && !isempty(strip(iv)) && push!(out, "$n(t₀) ~ $(normalize_expr(iv))")
    else
        eq = get(v, "equation", nothing)
        if eq isa AbstractString && !isempty(strip(eq)) && !conn
            push!(out, "$n ~ $(normalize_expr(eq))")
        end
        for p in parts
            push!(out, "$n[$(p["selector"])] ~ $(normalize_expr(p["equation"]))")
        end
    end
    return out
end

"""
    stock_rate(v) -> String

A stock's rate: its inflows minus its outflows (`.+`/`.-` for arrays), or its
`rate` when it has no flows, or `0`.
"""
function stock_rate(v)
    ins, outs = get(v, "inflows", Any[]), get(v, "outflows", Any[])
    if isempty(ins) && isempty(outs)
        r = get(v, "rate", nothing)
        return r isa AbstractString && !isempty(strip(r)) ? normalize_expr(r) : "0"
    end
    arr = !isempty(v["dims"])
    plus, minus = arr ? (" .+ ", " .- ") : (" + ", " - ")
    local_name(id) = (i = findlast('.', id); i === nothing ? id : id[i+1:end])
    s = join((local_name(x) for x in ins), plus)
    for (k, x) in enumerate(outs)
        s = isempty(s) && k == 1 ? "-" * local_name(x) : s * minus * local_name(x)
    end
    return s
end

function _meta_code(v)
    items = String["unit = " * _unit_code(get(v, "unit", ""))]
    haskey(v, "description") && push!(items, "description = " * repr(String(v["description"])))
    haskey(v, "title") && push!(items, "title = " * repr(String(v["title"])))
    if haskey(v, "limits") && v["limits"] isa AbstractVector
        l = v["limits"]
        lo = l[1] === nothing ? "-Inf" : _lit(l[1])
        hi = l[2] === nothing ? "Inf" : _lit(l[2])
        push!(items, "limits = (" * join([lo; hi; (length(l) > 2 ? [_lit(l[3])] : String[])], ", ") * ")")
    end
    for k in ("nonnegative", "input", "output")
        haskey(v, k) && push!(items, "$k = $(v[k])")
    end
    extra = get(v, "extra", Dict())
    for k in sort!(collect(keys(extra)))
        k == "operators" && continue
        push!(items, "$k = " * _meta_value(extra[k]))
    end
    return "[" * join(items, ", ") * "]"
end

_meta_value(x::AbstractString) = repr(String(x))
_meta_value(x::Bool) = string(x)
_meta_value(x::Real) = _lit(x)
_meta_value(::Nothing) = "nothing"
_meta_value(x::AbstractVector) = "[" * join(map(_meta_value, x), ", ") * "]"
_meta_value(x::AbstractDict) = haskey(x, "julia") ? String(x["julia"]) : repr(JSON3.write(x))
_meta_value(x) = repr(x)

# ---------------------------------------------------------------------------
# writing

"""
    write_project(project, path) -> Vector{String}

Write the DSL files of `project` and its layout (`<name>.studio.json`) into
the folder `path` (created if needed). Returns the paths written. Files of the
folder that the project doesn't write are left alone.
"""
function write_project(project::AbstractDict, path::AbstractString)
    mkpath(path)
    written = String[]
    files = generate_code(project)
    for rel in sort!(collect(keys(files)))
        f = joinpath(path, rel)
        mkpath(dirname(f))
        write(f, files[rel])
        push!(written, f)
    end
    lf = joinpath(path, "$(project["name"]).studio.json")
    write(lf, layout_json(project["layout"]))
    push!(written, lf)
    neutral_wording!(path)
    return written
end

"""
    neutral_wording!(dir) -> Vector{String}

Rewrite, in neutral words, the comments of the files Python PySD's translator
writes in a project folder that the editor keeps without generating them:
`names.tsv` (a comment and the header of the original-name column) and a
`dims.jl` the editor doesn't rewrite (its first comment). Data rows and code
are kept. Returns the files changed. Called after an import and on every save.
"""
function neutral_wording!(dir::AbstractString)
    changed = String[]
    for (file, f) in (("names.tsv", _neutral_names_tsv), ("dims.jl", _neutral_dims))
        p = joinpath(dir, file)
        isfile(p) || continue
        old = read(p, String)
        new = f(old)
        new == old && continue
        write(p, new)
        push!(changed, p)
    end
    return changed
end

const NAMES_TSV_HEADER = "# The original names of the model's variables (as in the .mdl or XMILE file), for results and comparisons\noriginal\tjulia\n"

# names.tsv: our comment and header, then the translator's rows (original name ⇥ Julia name)
function _neutral_names_tsv(s::AbstractString)
    rows = String[]
    header = true
    for line in eachline(IOBuffer(s))
        (startswith(line, '#') || isempty(line)) && continue
        if header && occursin('\t', line) && strip(last(split(line, '\t'; limit = 2))) == "julia"
            header = false            # the translator's column header
            continue
        end
        header = false
        push!(rows, line)
    end
    return NAMES_TSV_HEADER * join(rows .* "\n")
end

# dims.jl: the translator's "# Dimensions (… subscript ranges) and subsets" comment
_neutral_dims(s::AbstractString) =
    replace(s, r"^# Dimensions \([^)\n]*\) and subsets"m => "# Dimensions (.mdl subscript ranges) and subsets")

"""
    layout_json(layout) -> String

The layout as JSON with sorted keys and two-space indentation (stable diffs).
"""
function layout_json(layout)
    io = IOBuffer()
    _json(io, layout, 0)
    println(io)
    return String(take!(io))
end

function _json(io, x::AbstractDict, ind)
    isempty(x) && return print(io, "{}")
    println(io, "{")
    ks = sort!(collect(keys(x)); by = string)
    for (k, key) in enumerate(ks)
        print(io, " "^(ind + 2), JSON3.write(string(key)), ": ")
        _json(io, x[key], ind + 2)
        println(io, k < length(ks) ? "," : "")
    end
    print(io, " "^ind, "}")
end
function _json(io, x::AbstractVector, ind)
    isempty(x) && return print(io, "[]")
    # short arrays of numbers on one line
    if all(y -> y isa Union{Real,Nothing,AbstractString}, x)
        print(io, "[", join((JSON3.write(y) for y in x), ", "), "]")
        return
    end
    println(io, "[")
    for (k, y) in enumerate(x)
        print(io, " "^(ind + 2))
        _json(io, y, ind + 2)
        println(io, k < length(x) ? "," : "")
    end
    print(io, " "^ind, "]")
end
_json(io, x, ind) = print(io, JSON3.write(x))
