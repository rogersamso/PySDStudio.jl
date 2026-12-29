# Document → DSL files, in the translator's folder layout: the main file,
# dims.jl, units.jl, inputs.jl, one file per component, code.jl. The output is
# deterministic (declarations: parameters then variables, in the document's
# order; equations in the order they were written, `equationOrder`, then the
# document's), so saving an unchanged model writes the same bytes. The
# comments read with the model are written back: each file's header
# (`headers`), and the comments of components, dimensions, declarations,
# equations and the Model call.

"""
    generate_code(project) -> Dict{String,String}

The DSL files of `project` (a Project Dict): relative path ⇒ content. The
layout file is not included (see [`write_project`](@ref)).
"""
function generate_code(project::AbstractDict)
    files, order = _generate(project)
    order = include_order(order, get(project["doc"], "includeOrder", Any[]))
    doc = project["doc"]
    out = Dict{String,String}()
    for f in order
        out[f] = _file_header(f, doc) * join(files[f], "\n\n") * "\n"
    end
    out["$(project["name"]).jl"] = main_code(project, order)
    return out
end

# the pieces of each file, and the files in the order the editor includes them
function _generate(project::AbstractDict)
    doc = project["doc"]
    name = project["name"]
    mainrel = "$name.jl"
    files = Dict{String,Vector{String}}()       # file → pieces
    order = String[]                             # include order
    add(file, piece) = (haskey(files, file) || (files[file] = String[]; push!(order, file)); push!(files[file], piece))

    # units: a module of the units Unitful lacks, then the code kept in units.jl
    headers = get(doc, "headers", Dict{String,Any}())
    isempty(doc["units"]) || add("units.jl", units_code(doc["units"]; header = get(headers, "units.jl", nothing)))
    # a block with nothing in it (just added, or emptied) writes no file
    blocks = [b for b in doc["code"] if !isempty(strip(something(get(b, "source", ""), "")))]
    for b in blocks
        _code_file(b, mainrel) == "units.jl" && add("units.jl", b["source"])
    end
    isempty(doc["dimensions"]) || add("dims.jl", dims_code(doc["dimensions"]; header = get(headers, "dims.jl", nothing)))
    isempty(doc["inputs"]) || add("inputs.jl", inputs_code(doc["inputs"]; header = get(headers, "inputs.jl", nothing)))
    for b in blocks
        f = _code_file(b, mainrel)
        f == "units.jl" || add(f, b["source"])
    end
    first_unnamed = findfirst(c -> c["name"] === nothing, doc["components"])
    for (k, c) in enumerate(doc["components"])
        f = component_file(c, mainrel)
        # (the count of its variables when nothing else heads it)
        add(f, component_code(doc, c; connections = k == first_unnamed, header = haskey(headers, f) || haskey(files, f)))
    end

    return files, order
end

"""
    include_order(order, as_read) -> Vector{String}

The files in the order the main file includes them: those it included when it
was read in that order, in the places the editor gives them; the others (new,
or the editor's own, such as code.jl) where the editor puts them.
"""
function include_order(order, as_read)
    at = Dict(String(f) => k for (k, f) in enumerate(as_read))
    out = copy(order)
    slots = [i for (i, f) in enumerate(out) if haskey(at, f)]
    out[slots] = sort(out[slots]; by = f -> at[f])
    return out
end

"""
    equation_keys(doc, c; connections = false) -> Vector{String}

The keys of component `c`'s equations in the order the editor writes them
without an `equationOrder`: its variables' (in the document's order), then,
with `connections`, those connecting named components' inputs (by id).
"""
function equation_keys(doc, c; connections::Bool = false)
    named = c["name"] !== nothing
    keys = String[k for v in doc["variables"] if v["component"] == c["id"] && !(v["kind"] in _PARAM_KINDS)
                  for (k, _) in _keyed_equations(v, named)]
    if connections
        comps = Dict(x["id"] => x for x in doc["components"])
        append!(keys, sort!([v["id"] for v in doc["variables"] if get(v, "input", false) && haskey(v, "equation") &&
                             get(comps, v["component"], Dict("name" => nothing))["name"] !== nothing]))
    end
    return keys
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
    f in ("dims.jl", "inputs.jl") && return ""      # (their code writes it)
    f == "units.jl" && !isempty(doc["units"]) && return ""
    h = get(get(doc, "headers", Dict{String,Any}()), f, nothing)
    h isa AbstractString && return isempty(h) ? "" : h * "\n\n"     # ("": the file had none)
    f == "code.jl" && return "# Julia code kept verbatim: helper functions, types, values the equations use.\n\n"
    return ""
end

# comment lines at an indentation (the blank lines between them empty)
_comment_lines(text, indent = "") = join((isempty(l) ? "" : indent * l for l in split(text, '\n')), '\n')
_comment_of(x, key = "comment") = (c = get(x, key, nothing); c isa AbstractString ? c : "")

function main_code(project, order)
    doc, name = project["doc"], project["name"]
    io = IOBuffer()
    h = get(doc, "mainHeader", nothing)
    h isa AbstractString ? (isempty(h) || println(io, h)) : println(io, "# $name: a PySD.jl model (written by PySDStudio).")
    println(io, "using PySD, DimensionalData")
    # the PySD.jl it was saved with: an incompatible one says so when the model loads
    println(io, "check_compat(v\"", pkgversion(PySD), "\")")
    for f in order
        println(io, "include(", repr(f), ")")
    end
    println(io)
    mc = _comment_of(doc, "modelComment")
    isempty(mc) || println(io, mc)
    gen = model_call(project)
    ms = get(doc, "modelSource", nothing)
    # (as it was written while the editor would write it as it was read)
    if ms isa AbstractDict && get(ms, "written", nothing) == gen && get(ms, "text", nothing) isa AbstractString
        gen = ms["text"]
    end
    println(io, name, " = ", gen)
    return String(take!(io))
end

"""
    model_call(project) -> String

The main file's `Model(sets…; settings…)` (after `name = `), as the editor writes it.
"""
function model_call(project)
    doc, name = project["doc"], project["name"]
    io = IOBuffer()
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
    println(io, "Model(", sets, ";")
    println(io, "    ", join(settings, ", "), ",")
    println(io, "    ", join(tail, ", "), ")")
    return String(rstrip(String(take!(io))))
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
function dims_code(dims; header = nothing)
    io = IOBuffer()
    header isa AbstractString ? (isempty(header) || println(io, header)) : println(io, "# Dimensions and their subsets: plain Julia values.")
    println(io, "using DimensionalData: Dim")
    println(io)
    for (k, d) in enumerate(dims)
        n = d["name"]
        c = _comment_of(d)
        if !isempty(c)
            k > 1 && println(io)
            println(io, c)
        end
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
function inputs_code(inputs; header = nothing)
    io = IOBuffer()
    if header isa AbstractString
        isempty(header) || println(io, header)
    else
        println(io, "# Input sheets, given to Model by name; a different scenario is a different")
        println(io, "# sheet given to the run: run_model(model; inputs = (; name = excel(…))).")
    end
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
function units_code(units; header = nothing)
    io = IOBuffer()
    header isa AbstractString ? (isempty(header) || println(io, header)) : println(io, "# Units of the model that Unitful.jl and PySD.jl don't have.")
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
    component_code(doc, c; connections = false, header = false) -> String

The `@equations` block of component `c`, its declarations in the document's
order, its equations in `equationOrder` (as they were written) and then the
document's, each with its comment. With `connections`, also the equations
that connect the inputs of named components (`retailer.x ~ …`). Headed by the
component's comment; with neither that nor a `header` of its file, by the
count of its variables.
"""
function component_code(doc, c; connections::Bool = false, header::Bool = false)
    vars = [v for v in doc["variables"] if v["component"] == c["id"]]
    params = filter(v -> v["kind"] in _PARAM_KINDS, vars)
    others = filter(v -> !(v["kind"] in _PARAM_KINDS), vars)
    named = c["name"] !== nothing
    io = IOBuffer()
    title = get(c, "title", nothing)
    cc = _comment_of(c)
    if !isempty(cc)
        println(io, cc)
    elseif !header
        println(io, "# ", title === nothing ? c["id"] : title, ": ", length(vars), length(vars) == 1 ? " variable." : " variables.")
        println(io)
    end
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
            _print_leading(io, _comment_of(v), "        ")
            println(io, _indented(_as_written(v, "declaration", _declaration_code(v)), "        "))
        end
        println(io, "    end")
    end
    if !isempty(others)
        println(io, "    @variables begin")
        for v in others
            _print_leading(io, _comment_of(v), "        ")
            println(io, _indented(_as_written(v, "declaration", _declaration_code(v)), "        "))
        end
        println(io, "    end")
    end
    # the equations, each with its key (`x`, `x(t₀)`, `x[selector]`; a connection: the input's id),
    # its comment and its text
    eqs = Tuple{String,String,String}[]
    eqs_leading = Dict{String,Any}()      # key → Dict("x" => its leading text), when it has one
    for v in others, (key, line) in _keyed_equations(v, named)
        push!(eqs, (key, "", _as_written(v, (key,), line)))
        ec = get(get(v, "equationComments", Dict()), key, nothing)
        ec isa AbstractString && (eqs_leading[key] = Dict("x" => ec))
    end
    if connections
        comps = Dict(x["id"] => x for x in doc["components"])
        conn = sort!([v for v in doc["variables"] if get(v, "input", false) && haskey(v, "equation") &&
                      get(comps, v["component"], Dict("name" => nothing))["name"] !== nothing]; by = v -> v["id"])
        for v in conn
            push!(eqs, (v["id"], "", _as_written(v, (v["id"],), _connection_code(v))))
            ec = get(get(v, "equationComments", Dict()), v["id"], nothing)
            ec isa AbstractString && (eqs_leading[v["id"]] = Dict("x" => ec))
        end
    end
    # in the order they were written, then the rest as they come
    order = Dict(String(n) => k for (k, n) in enumerate(get(c, "equationOrder", Any[])))
    sort!(eqs; by = e -> get(order, e[1], length(order) + 1), alg = Base.Sort.DEFAULT_STABLE)
    # (what is above each: its comments and blank lines; by default a blank line above the first)
    for (k, (key, _, text)) in enumerate(eqs)
        lead = get(get(eqs_leading, key, Dict()), "x", nothing)
        _print_leading(io, something(lead, k == 1 ? "\n" : ""), "    ")
        println(io, _indented(text, "    "))
    end
    print(io, "end")
    return String(take!(io))
end

"""
    _declaration_code(v) -> String

A variable's declaration as the editor writes it (unindented): a parameter's
value and, on the next line, its metadata; a variable's name, its default and
its metadata.
"""
function _declaration_code(v)
    if v["kind"] in _PARAM_KINDS
        return string(_decl_target(v, false), " = ", normalize_expr(get(v, "value", "")), ",\n    ", _meta_code(v))
    end
    d = get(v, "inputDefault", nothing)
    dflt = d isa AbstractString && !isempty(strip(d)) ? " = " * normalize_expr(d) : ""
    return string(_decl_target(v, v["kind"] != "initial"), dflt, ", ", _meta_code(v))
end

"A named component's input connected: `retailer.x ~ …`."
_connection_code(v) = "$(v["component"]).$(v["name"]) ~ $(normalize_expr(v["equation"]))"

"""
    _as_written(v, key, code)

What to write for a variable's declaration (`key` "declaration") or one of
its equations (its key): the text it was read from while the editor would
still write `code` for it (it is as it was read), else `code`.
"""
function _as_written(v, key, code)
    s = get(v, "source", nothing)
    s isa AbstractDict || return code
    # (`key`: "declaration", or an equation's key in a tuple)
    pick(d) = key isa Tuple ? get(get(d, "equations", Dict()), key[1], nothing) : get(d, key, nothing)
    pick(get(s, "written", Dict())) == code || return code
    t = pick(get(s, "text", Dict()))
    return t isa AbstractString ? String(t) : code
end

# the comment above one of a variable's equations (by its key)
_equation_comment(v, key) = (c = get(get(v, "equationComments", Dict()), key, nothing); c isa AbstractString ? c : "")

# text at an indentation, line by line (blank lines empty)
_indented(text, indent) = join((isempty(strip(l)) ? "" : indent * l for l in split(text, '\n')), '\n')

# what is above a declaration or an equation: its comments and blank lines (`leading_text`)
function _print_leading(io, text, indent)
    for l in leading_lines(text)
        println(io, isempty(l) ? "" : indent * l)
    end
end

function _decl_target(v, timevarying::Bool)
    s = v["name"] * (timevarying ? "(t)" : "")
    isempty(v["dims"]) || (s *= "[" * join(v["dims"], ", ") * "]")
    return s
end

function _equations(v, named_component::Bool)
    return String[line for (_, line) in _keyed_equations(v, named_component)]
end

"""
    _keyed_equations(v, named_component) -> Vector{Tuple{String,String}}

A variable's equations as the editor writes them, each with its key: `x` (its
equation or rate), `x(t₀)` (its initial value), `x[selector]` (a part).
"""
function _keyed_equations(v, named_component::Bool)
    n = v["name"]
    out = Tuple{String,String}[]
    parts = get(v, "parts", Any[])
    # an input of a named component: its connection is written in the unnamed component
    conn = named_component && get(v, "input", false)
    if v["kind"] == "stock"
        if !isempty(parts)
            for p in parts
                push!(out, ("$n[$(p["selector"])]", "∂t($n[$(p["selector"])]) ~ $(normalize_expr(p["equation"]))"))
            end
        else
            push!(out, (n, "∂t($n) ~ $(stock_rate(v))"))
        end
        iv = get(v, "initialValue", nothing)
        iv isa AbstractString && !isempty(strip(iv)) && push!(out, ("$n(t₀)", "$n(t₀) ~ $(normalize_expr(iv))"))
    else
        eq = get(v, "equation", nothing)
        if eq isa AbstractString && !isempty(strip(eq)) && !conn
            push!(out, (n, "$n ~ $(normalize_expr(eq))"))
        end
        for p in parts
            push!(out, ("$n[$(p["selector"])]", "$n[$(p["selector"])] ~ $(normalize_expr(p["equation"]))"))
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
    write(lf, layout_json(saved_layout(project)))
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
# the layout to write: with the subrange choices of the dimensions
function saved_layout(project)
    layout = Dict{String,Any}(k => v for (k, v) in project["layout"] if k != "subranges")
    choices = subrange_choices(project["doc"]["dimensions"])
    isempty(choices) || (layout["subranges"] = choices)
    return layout
end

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
