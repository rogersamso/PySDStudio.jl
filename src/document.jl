# Model (PySD.jl) → document: open a project folder.
#
# The main file is `include`d in a fresh module where `Model(…)` only captures
# its sets and settings (nothing is compiled: opening the large model takes
# seconds, not minutes). The files are also parsed (`Meta.parse`) to know where
# each set, dimension and input is written, and to keep the other top-level
# code verbatim as code blocks.


"""
    posix_path(p) -> String

A relative path with `/` separators, as the document stores file names on every
system (Windows' `relpath` gives `\\`; Julia's file functions accept `/` there).
"""
posix_path(p::AbstractString) = Sys.iswindows() ? replace(p, '\\' => '/') : String(p)

"What `Model(sets…; kwargs…)` was given, captured while a project is read."
struct CapturedModel
    sets::Vector{EquationSet}
    kwargs::Dict{Symbol,Any}
end

_capture_model(sets...; kwargs...) =
    CapturedModel(PySD._flatten_sets(collect(Any, sets)), Dict{Symbol,Any}(kwargs))

# ---------------------------------------------------------------------------
# the files: statements, with their text

"A top-level statement of a file: the expression, its text, its kind."
struct Statement
    ex::Any
    text::String
    kind::Symbol          # :using, :include, :compat, :dim, :dim_elements, :inputs, :component, :model, :units, :code
    name::String          # the name it defines (dim, component, model), or the included path
end

"""
    parse_statements(text) -> Vector{Statement}

The top-level statements of a file, each with its source text (and the
comment lines right above it).
"""
function parse_statements(text::AbstractString)
    text = String(text)
    out = Statement[]
    pos = 1
    while pos <= ncodeunits(text)
        ex, next = Meta.parse(text, pos; raise = true)
        ex === nothing && break
        chunk = text[pos:prevind(text, next)]
        kind, name = _classify(ex)
        push!(out, Statement(ex, _chunk_text(chunk), kind, name))
        pos = next
    end
    return out
end

# a statement's text: without blank lines around it, and without comments
# separated from it by a blank line (a file's header)
function _chunk_text(chunk)
    lines = split(rstrip(chunk), '\n')
    # the statement starts at the first line that isn't blank or a comment
    k = findfirst(l -> !isempty(strip(l)) && !startswith(strip(l), '#'), lines)
    k === nothing && return ""
    j = k
    while j > 1 && startswith(strip(lines[j-1]), '#')
        j -= 1
    end
    return join(lines[j:end], '\n')
end

_unconst(ex) = ex isa Expr && ex.head === :const ? ex.args[1] : ex

function _classify(ex)
    ex isa Expr || return (:code, "")
    ex.head in (:using, :import) && return (:using, "")
    if ex.head === :call && ex.args[1] === :include && length(ex.args) == 2 && ex.args[2] isa String
        return (:include, ex.args[2])
    end
    if ex.head === :module && ex.args[2] === :StudioUnits
        return (:units, "")
    end
    if ex.head === :call && ex.args[1] == :(Unitful.register) && ex.args[2] === :StudioUnits
        return (:units, "")
    end
    ex.head === :call && ex.args[1] === :Model && return (:model, "")
    # `check_compat(v"0.14.2")`: the PySD.jl version the model was written for
    ex.head === :call && ex.args[1] in (:check_compat, :(PySD.check_compat)) && return (:compat, "")
    a = _unconst(ex)
    if a isa Expr && a.head === :(=) && a.args[1] isa Symbol
        lhs, rhs = a.args
        if rhs isa Expr && rhs.head === :macrocall && rhs.args[1] === Symbol("@equations")
            return (:component, String(lhs))
        elseif rhs isa Expr && rhs.head === :call && rhs.args[1] === :Model
            return (:model, String(lhs))
        elseif rhs isa Expr && rhs.head === :call && rhs.args[1] isa Expr && rhs.args[1].head === :curly &&
               rhs.args[1].args[1] === :Dim
            return (:dim, String(lhs))
        elseif lhs === :inputs && rhs isa Expr && rhs.head === :tuple
            return (:inputs, "")
        elseif endswith(String(lhs), "_elements") && rhs isa Expr && rhs.head === :vect &&
               all(x -> x isa QuoteNode, rhs.args)
            return (:dim_elements, String(lhs)[1:end-length("_elements")])
        end
    end
    return (:code, "")
end

"A file of the project: its path relative to the folder, and its statements."
struct SourceFile
    rel::String
    statements::Vector{Statement}
end

# the main file and the files it includes, in order (each once)
function _source_files(main::AbstractString)
    dir = dirname(main)
    files = SourceFile[]
    seen = Set{String}()
    function visit(path)
        ap = abspath(path)
        ap in seen && return
        push!(seen, ap)
        isfile(ap) || return
        sts = parse_statements(read(ap, String))
        push!(files, SourceFile(posix_path(relpath(ap, dir)), sts))
        for s in sts
            s.kind === :include && visit(joinpath(dirname(ap), s.name))
        end
    end
    visit(main)
    return files
end

"""
    find_main(path) -> String

The main file of a project: `path` itself when it is a file, else the `.jl`
file of the folder that calls `Model(…)` at top level (the one named after a
`.studio.json` or the folder first).
"""
function find_main(path::AbstractString)
    isfile(path) && return abspath(path)
    isdir(path) || throw(ArgumentError("no such file or folder: $path"))
    jls = sort!(filter(f -> endswith(f, ".jl"), readdir(path)))
    stems = Set(replace(f, ".studio.json" => "") for f in readdir(path) if endswith(f, ".studio.json"))
    base = basename(rstrip(abspath(path), '/'))
    pref(f) = (splitext(f)[1] in stems ? 0 : splitext(f)[1] == base ? 1 : 2)
    cands = String[]
    for f in jls
        sts = try
            parse_statements(read(joinpath(path, f), String))
        catch
            continue
        end
        any(s -> s.kind === :model, sts) && push!(cands, f)
    end
    isempty(cands) && throw(ArgumentError("no main file in $path: none of its .jl files calls Model(…)"))
    sort!(cands; by = f -> (pref(f), f))
    return abspath(joinpath(path, first(cands)))
end

# ---------------------------------------------------------------------------
# evaluating the main file

# (`into` and `load`: the precompile workload's, src/precompile.jl)
function _eval_main(main::AbstractString; into::Module = Module(:StudioModel), load = Base.include)
    mod = into
    # `Model` of its own, before `using PySD`: the file's `Model(…)` calls it
    Core.eval(mod, :(function Model end))
    Core.eval(mod, :(Model(sets...; kwargs...) = $(_capture_model)(sets...; kwargs...)))
    Core.eval(mod, :(using PySD, DimensionalData, Unitful))
    Core.eval(mod, :(include(p) = $load($mod, p)))
    m = load(mod, main)
    if !(m isa CapturedModel || m isa PySD.Model)
        # the main file may end with something else: the last Model it made
        error("$(basename(main)) doesn't end with a Model(…)")
    end
    return mod, m
end

# (bindings the included files made: in the latest world)
_isdef(mod, n) = Base.invokelatest(isdefined, mod, n)
_get(mod, n) = Base.invokelatest(getglobal, mod, n)

_sets(m::CapturedModel) = m.sets
_sets(m::PySD.Model) = m.sets

function _kwargs(m::CapturedModel)
    return m.kwargs
end
function _kwargs(m::PySD.Model)
    kw = Dict{Symbol,Any}(:time => (m.t0, get(m.changing, :stop, m.tf)), :dt => get(m.changing, :dt, m.dt),
                          :saveat => get(m.changing, :saveat, m.saveat), :time_unit => m.time_unit,
                          :inputs => m.inputs)
    return kw
end

# ---------------------------------------------------------------------------
# values → JSON

"A number as JSON: an Int when it is whole."
_json_num(x::Integer) = Int(x)
_json_num(x::Real) = isfinite(x) && isinteger(x) && abs(x) < 1e15 ? Int(x) : Float64(x)
_json_num(x::Symbol) = String(x)
_json_num(x::QuoteNode) = _json_num(x.value)
_json_num(x) = string(x)

"""
    json_value(x)

A metadata value as JSON: strings, numbers, booleans and `nothing` as
themselves, vectors of those as arrays; anything else as `{"julia": "<code>"}`,
written back verbatim.
"""
json_value(x::Union{AbstractString,Bool,Nothing}) = x isa AbstractString ? String(x) : x
json_value(x::Real) = isfinite(x) ? _json_num(x) : Dict{String,Any}("julia" => repr(x))
json_value(x::AbstractVector) = all(y -> y isa Union{AbstractString,Real,Bool}, x) ? Any[json_value(y) for y in x] :
    Dict{String,Any}("julia" => repr(x))
json_value(x::Symbol) = Dict{String,Any}("julia" => repr(x))
json_value(x) = Dict{String,Any}("julia" => (x isa Expr ? expr_string(x) : repr(x)))

unit_text(u::PySD.DeclaredUnit) = u.text
unit_text(u) = u === Unitful.NoUnits ? "" : string(u)

function _limits_json(x)
    x isa Tuple && length(x) in (2, 3) || return json_value(x)
    lim = Any[isfinite(y) ? _json_num(y) : nothing for y in x]
    return lim
end

# ---------------------------------------------------------------------------
# reading a set's declarations and equations

const _META_KEYS = (:unit, :description, :title, :limits, :nonnegative, :input, :output)

_lhs_name(x::Symbol) = (x, nothing)
function _lhs_name(x::Expr)
    x.head === :ref && x.args[1] isa Symbol && return (x.args[1], x.args[2:end])
    x.head === :. && x.args[2] isa QuoteNode && return (x, nothing)
    return (nothing, nothing)
end

_selector(args) = join((expr_string(a) for a in args), ", ")

# the equations of a set, by target name: (rate, init, eq, parts, rate_parts)
mutable struct _Eqs
    rate::Any
    init::Any
    eq::Any
    parts::Vector{Any}       # (selector, rhs)
    rateparts::Vector{Any}   # ∂t(x[selector]) ~ rhs
end
_Eqs() = _Eqs(nothing, nothing, nothing, Any[], Any[])

function _collect_equations(s::EquationSet)
    eqs = Dict{Any,_Eqs}()
    for e in s.equations
        lhs = e.lhs
        if lhs isa Expr && lhs.head === :call && lhs.args[1] === :∂t
            n, sel = _lhs_name(lhs.args[2])
            q = get!(_Eqs, eqs, n)
            sel === nothing ? (q.rate = e.rhs) : push!(q.rateparts, (_selector(sel), e.rhs))
        elseif lhs isa Expr && lhs.head === :call && length(lhs.args) == 2 && lhs.args[2] === :t₀
            n, _ = _lhs_name(lhs.args[1])
            get!(_Eqs, eqs, n).init = e.rhs
        else
            n, sel = _lhs_name(lhs)
            q = get!(_Eqs, eqs, n)
            sel === nothing ? (q.eq = e.rhs) : push!(q.parts, (_selector(sel), e.rhs))
        end
    end
    return eqs
end

_is_call_to(x, names) = x isa Expr && x.head === :call && x.args[1] in names
function _param_kind(value)
    value isa Expr && value.head in (:vect, :hcat, :vcat, :row) && !isempty(value.args) &&
        return _param_kind(first(value.args))
    _is_call_to(value, (:piecewise_linear, :lookup)) && return "lookup"
    _is_call_to(value, (:data,)) && return "data"
    return "parameter"
end

# ---------------------------------------------------------------------------
# reading a project

"""
    read_project(path) -> Dict{String,Any}

Open a project: `path` is its folder or its main `.jl` file. Returns the
Project (docs/src/dev/design.md §3.1) with the document read from the model and the
layout from `<name>.studio.json` (empty when there is none). (Keywords: where
the files are evaluated and how they're read, for the precompile workload.)
"""
function read_project(path::AbstractString; kw...)
    main = find_main(path)
    dir = dirname(main)
    files = _source_files(main)
    mod, m = _eval_main(main; kw...)
    # (in the world where the bindings the files made exist)
    return Base.invokelatest(_read_document, main, files, mod, m)
end

function _read_document(main, files, mod, m)
    dir = dirname(main)
    sets = _sets(m)
    kw = _kwargs(m)
    mainfile = files[1]
    name = something(findfirst_name(mainfile), splitext(basename(main))[1])
    Base.isidentifier(name) || (name = "model")

    # where each set, dimension and input is written
    comp_file = Dict{String,String}()
    dim_stmts = Tuple{String,String}[]               # (name, file)
    elements_stmts = Set{String}()
    input_exprs = Dict{String,Any}()
    units_stmts = Statement[]
    for f in files, s in f.statements
        if s.kind === :component
            get!(comp_file, s.name, f.rel)
        elseif s.kind === :dim
            push!(dim_stmts, (s.name, f.rel))
        elseif s.kind === :dim_elements
            push!(elements_stmts, s.name)
        elseif s.kind === :inputs
            for a in _unconst(s.ex).args[2].args
                if a isa Expr && a.head === :parameters
                    for k in a.args
                        k isa Expr && k.head === :kw && (input_exprs[String(k.args[1])] = k.args[2])
                    end
                end
            end
        elseif s.kind === :units
            push!(units_stmts, s)
        end
    end

    # components: the Julia name holding each set
    ids = _set_ids(mod, sets, comp_file)
    dims = _read_dimensions(mod, dim_stmts)
    dimnames = _dim_names(mod, dims)
    components = Any[]
    for (k, s) in enumerate(sets)
        id = ids[k]
        meta = Dict{String,Any}(String(a) => json_value(b) for (a, b) in s.metadata if !(a in (:title, :group)))
        c = Dict{String,Any}("id" => id, "name" => s.name === nothing ? nothing : String(s.name), "metadata" => meta)
        haskey(s.metadata, :title) && (c["title"] = string(s.metadata[:title]))
        haskey(s.metadata, :group) && !isempty(string(s.metadata[:group])) && (c["group"] = string(s.metadata[:group]))
        f = get(comp_file, id, nothing)
        if f !== nothing && f != mainfile.rel && f != "$id.jl"
            c["file"] = f
        elseif haskey(c, "group")
            # a module's component: its file in the module's folder
            c["file"] = component_file(c, mainfile.rel)
        end
        push!(components, c)
    end

    variables = Any[]
    alleqs = [_collect_equations(s) for s in sets]
    # connections: equations of unnamed sets for a component's variable (`retailer.x ~ …`)
    conn = Dict{String,Any}()
    for (k, s) in enumerate(sets), (n, q) in alleqs[k]
        n isa Expr || continue
        setid = String(n.args[1])
        j = findfirst(==(setid), ids)
        j === nothing && continue
        full = string(sets[j].name, ".", n.args[2].value)
        q.eq === nothing || (conn[full] = q.eq)
    end
    for (k, s) in enumerate(sets)
        vs = Any[]
        # a set made by a function (`stage(; name, target)`): its arguments' values written in
        subst = haskey(comp_file, ids[k]) ? Dict{Symbol,Any}() : _literal_env(s)
        for d in s.declarations
            push!(vs, _read_variable(d, s, ids[k], get(alleqs[k], d.name, _Eqs()), dimnames, conn, subst))
        end
        sort!(vs; by = v -> v["name"])
        append!(variables, vs)
    end
    _classify_flows!(variables)

    doc = Dict{String,Any}(
        "time" => _read_time(kw, _static_kwarg(mainfile, :time_unit)),
        "numerics" => String(get(kw, :numerics, :julia)),
        "dimensions" => dims,
        "units" => _read_units(units_stmts),
        "inputs" => _read_inputs(get(kw, :inputs, (;)), input_exprs, dir),
        "components" => components,
        "variables" => variables,
        "code" => _read_code(files, mainfile, ids, elements_stmts, dims))
    refresh_deps!(doc)
    layout = read_layout(joinpath(dir, "$name.studio.json"))
    return Dict{String,Any}("format" => "pysdstudio/1", "name" => name, "path" => dir,
                            "doc" => doc, "layout" => layout, "version" => 0, "dirty" => false)
end

function findfirst_name(f::SourceFile)
    for s in f.statements
        s.kind === :model && !isempty(s.name) && return s.name
    end
    return nothing
end

function _set_ids(mod, sets, comp_file)
    ids = String[]
    bound = Dict{UInt,Vector{String}}()
    for n in names(mod; all = true)
        _isdef(mod, n) || continue
        startswith(String(n), '#') && continue
        v = _get(mod, n)
        v isa EquationSet && push!(get!(bound, objectid(v), String[]), String(n))
    end
    for (k, s) in enumerate(sets)
        cands = get(bound, objectid(s), String[])
        # prefer a name written `name = @equations …`, then a name equal to the set's own
        sort!(cands; by = c -> (haskey(comp_file, c) ? 0 : s.name !== nothing && String(s.name) == c ? 1 : 2, c))
        id = isempty(cands) ? "set$k" : first(cands)
        while id in ids
            id = id * "_$k"
        end
        push!(ids, id)
    end
    return ids
end

function _read_dimensions(mod, dim_stmts)
    dims = Any[]
    for (n, _) in dim_stmts
        _isdef(mod, Symbol(n)) || continue
        d = _get(mod, Symbol(n))
        d isa DimensionalData.Dimension || continue
        els = String[string(x) for x in DimensionalData.lookup(d)]
        push!(dims, Dict{String,Any}("name" => n, "elements" => els))
    end
    # subranges: a dimension whose elements are some of another's
    for d in dims
        e = Set(d["elements"])
        parents = [p for p in dims if p !== d && length(p["elements"]) > length(e) && e ⊆ Set(p["elements"])]
        isempty(parents) && continue
        sort!(parents; by = p -> (occursin(p["name"], d["name"]) ? 0 : 1, length(p["elements"]), p["name"]))
        d["subrangeOf"] = first(parents)["name"]
    end
    return dims
end

# Dim value → its Julia name: the dimensions of the document, then any Dim the module binds
function _dim_names(mod, dims)
    out = Pair{Any,String}[]
    for d in dims
        push!(out, _get(mod, Symbol(d["name"])) => d["name"])
    end
    for n in names(mod; all = true)
        _isdef(mod, n) || continue
        v = _get(mod, n)
        v isa DimensionalData.Dimension && push!(out, v => String(n))
    end
    return out
end

function _dim_name(dimnames, d)
    for (v, n) in dimnames
        v === d && return n
    end
    nm = DimensionalData.name(d)
    for (v, n) in dimnames
        (DimensionalData.name(v) == nm && collect(DimensionalData.lookup(v)) == collect(DimensionalData.lookup(d))) && return n
    end
    return string(nm)
end

# the values a set captured that are plain literals (numbers, strings, symbols), but not its own names
function _literal_env(s::EquationSet)
    own = Set(d.name for d in s.declarations)
    return Dict{Symbol,Any}(k => (v isa Symbol ? QuoteNode(v) : v) for (k, v) in s.env
                            if !(k in own) && v isa Union{Real,AbstractString,Symbol})
end

_subst(x::Symbol, d) = get(d, x, x)
_subst(x, d) = x
function _subst(ex::Expr, d)
    isempty(d) && return ex
    ex.head in (:quote, :inert) && return ex
    ex.head === :. && length(ex.args) == 2 && ex.args[2] isa QuoteNode && return Expr(:., _subst(ex.args[1], d), ex.args[2])
    ex.head in (:kw, :(=)) && ex.args[1] isa Symbol && return Expr(ex.head, ex.args[1], _subst(ex.args[2], d))
    return Expr(ex.head, (_subst(a, d) for a in ex.args)...)
end

function _read_variable(d::PySD.Declaration, s::EquationSet, comp::String, q::_Eqs, dimnames, conn,
                        subst = Dict{Symbol,Any}())
    expr_string(x) = PySDStudio.expr_string(_subst(x, subst))
    name = String(d.name)
    id = s.name === nothing ? name : string(s.name, ".", name)
    v = Dict{String,Any}("id" => id, "name" => name, "component" => comp)
    md = d.metadata
    v["dims"] = Any[_dim_name(dimnames, x) for x in d.dims]
    v["unit"] = unit_text(get(md, :unit, Unitful.NoUnits))
    haskey(md, :title) && (v["title"] = string(md[:title]))
    haskey(md, :description) && (v["description"] = string(md[:description]))
    haskey(md, :limits) && (v["limits"] = _limits_json(md[:limits]))
    for k in (:nonnegative, :input, :output)
        haskey(md, k) && md[k] isa Bool && (v[String(k)] = md[k])
    end
    extra = Dict{String,Any}()
    for (k, x) in md
        (k in _META_KEYS && !(k in (:nonnegative, :input, :output) && !(x isa Bool))) && continue
        extra[String(k)] = json_value(x)
    end
    isempty(extra) || (v["extra"] = extra)
    if d.kind === :parameter
        v["kind"] = _param_kind(d.default)
        v["value"] = d.default === nothing ? "" : expr_string(d.default)
        return v
    end
    d.default === nothing || (v["inputDefault"] = expr_string(d.default))
    parts = q.parts
    if q.rate !== nothing || !isempty(q.rateparts)
        # a stock; its parts are partial rates (∂t(x[selector]) ~ …)
        v["kind"] = "stock"
        q.rate === nothing || (v["rate"] = expr_string(q.rate))
        q.init === nothing || (v["initialValue"] = expr_string(q.init))
        parts = q.rateparts
    else
        v["kind"] = d.timevarying ? "auxiliary" : "initial"
        if q.eq !== nothing
            v["equation"] = expr_string(q.eq)
        elseif haskey(conn, id)
            v["equation"] = expr_string(conn[id])
        end
        q.init === nothing || (v["initialValue"] = expr_string(q.init))
    end
    isempty(parts) || (v["parts"] = Any[Dict{String,Any}("selector" => sel, "equation" => expr_string(r)) for (sel, r) in parts])
    return v
end

# the plain `+`/`-` terms of a rate: [(name, sign)], or nothing
function rate_terms(ex)
    out = Tuple{Symbol,Int}[]
    _terms!(out, ex, 1) ? out : nothing
end
_terms!(out, s::Symbol, sign) = (push!(out, (s, sign)); true)
_terms!(out, x, sign) = false
function _terms!(out, ex::Expr, sign)
    ex.head === :call || return false
    f = ex.args[1]
    if f in (:+, :.+)
        return all(a -> _terms!(out, a, sign), ex.args[2:end])
    elseif f in (:-, :.-) && length(ex.args) == 3
        return _terms!(out, ex.args[2], sign) && _terms!(out, ex.args[3], -sign)
    elseif f in (:-, :.-) && length(ex.args) == 2
        return _terms!(out, ex.args[2], -sign)
    end
    return false
end

# stocks whose rate is a sum of auxiliaries of their component get inflows and
# outflows; those auxiliaries become flows
function _classify_flows!(variables)
    byid = Dict(v["id"] => v for v in variables)
    flows = Set{String}()
    for v in variables
        (v["kind"] == "stock" && haskey(v, "rate")) || continue
        ex = try_parse(v["rate"])
        terms = ex === nothing ? nothing : rate_terms(ex)
        terms === nothing && continue
        prefix = occursin('.', v["id"]) ? v["id"][1:findlast('.', v["id"])] : ""
        ids = [string(prefix, n) for (n, _) in terms]
        ok = allunique(ids) && all(ids) do id
            w = get(byid, id, nothing)
            w !== nothing && w["component"] == v["component"] && w["kind"] in ("auxiliary", "flow") &&
                !get(w, "input", false)
        end
        ok || continue
        v["inflows"] = Any[id for (id, (_, sg)) in zip(ids, terms) if sg > 0]
        v["outflows"] = Any[id for (id, (_, sg)) in zip(ids, terms) if sg < 0]
        delete!(v, "rate")
        union!(flows, ids)
    end
    for id in flows
        byid[id]["kind"] = "flow"
    end
    return variables
end

# a keyword argument of the main file's Model(…) call, as written
function _static_kwarg(f::SourceFile, key::Symbol)
    for s in f.statements
        s.kind === :model || continue
        call = _unconst(s.ex)
        call.head === :(=) && (call = call.args[2])
        for a in call.args[2:end]
            if a isa Expr && a.head === :parameters
                for k in a.args
                    k isa Expr && k.head === :kw && k.args[1] === key && return k.args[2]
                end
            elseif a isa Expr && a.head === :kw && a.args[1] === key
                return a.args[2]
            end
        end
    end
    return nothing
end

function _read_time(kw, unit_expr = nothing)
    time = get(kw, :time, 0:1:100)
    if time isa AbstractRange
        start, stop, dt = first(time), last(time), step(time)
    elseif time isa Tuple && length(time) == 2
        start, stop = time
        dt = get(kw, :dt, 1)
    else
        start, stop, dt = 0, 100, 1
    end
    saveat = something(get(kw, :saveat, nothing), dt)
    tu = get(kw, :time_unit, nothing)
    unit = if unit_expr isa Expr && unit_expr.head === :macrocall && unit_expr.args[1] === Symbol("@u_str")
        String(unit_expr.args[end])
    else
        tu === nothing ? "" : unit_text(tu)
    end
    return Dict{String,Any}("start" => _json_num(start), "stop" => _json_num(stop), "dt" => _json_num(dt),
                            "saveat" => _json_num(saveat), "unit" => unit)
end

function _read_inputs(inputs, exprs, dir)
    out = Any[]
    inputs isa NamedTuple || return out
    for (k, x) in pairs(inputs)
        n = String(k)
        if x isa PySD.ExcelSheet
            file = _input_file(get(exprs, n, nothing), x.path, dir)
            push!(out, Dict{String,Any}("name" => n, "file" => file, "sheet" => x.sheet))
        else
            ex = get(exprs, n, nothing)
            push!(out, Dict{String,Any}("name" => n, "file" => "", "sheet" => "",
                                        "expr" => ex === nothing ? repr(x) : expr_string(ex)))
        end
    end
    return out
end

# an input's file as written: relative to the folder (`joinpath(@__DIR__, "…")`, a relative path) or absolute
function _input_file(ex, path, dir)
    if ex isa Expr && ex.head === :call && ex.args[1] === :excel
        p = ex.args[2]
        p isa String && return isabspath(p) ? p : posix_path(relpath(abspath(joinpath(dir, p)), dir))
        if p isa Expr && p.head === :call && p.args[1] === :joinpath && length(p.args) == 3 &&
           p.args[2] isa Expr && p.args[2].head === :macrocall && p.args[3] isa String
            return p.args[3]
        end
    end
    return startswith(path, dir) ? posix_path(relpath(path, dir)) : path
end

function _read_units(sts::Vector{Statement})
    out = Any[]
    for s in sts
        s.ex isa Expr && s.ex.head === :module || continue
        for x in s.ex.args[3].args
            x isa Expr && x.head === :macrocall || continue
            a = filter(y -> !(y isa LineNumberNode), x.args[2:end])
            if x.args[1] === Symbol("@unit") && length(a) >= 4
                push!(out, Dict{String,Any}("symbol" => String(a[1]), "name" => String(a[3]),
                                            "definition" => expr_string(a[4])))
            elseif x.args[1] === Symbol("@refunit") && length(a) >= 4
                push!(out, Dict{String,Any}("symbol" => String(a[1]), "name" => String(a[3]), "definition" => ""))
            end
        end
    end
    return out
end

# the code blocks: top-level statements that aren't the model's structure
function _read_code(files, mainfile, ids, elements_stmts, dims)
    dimset = Set(d["name"] for d in dims)
    idset = Set(ids)
    blocks = Any[]
    k = 0
    for f in files
        # `using`/`import` lines the model's code needs (`import Unitful` before a units
        # module, `using Statistics`) are code; the main file's `using PySD, DimensionalData`
        # and dims.jl's are written anew
        studio_units = any(s -> s.kind === :units, f.statements)
        drop_using = basename(f.rel) == "dims.jl" || studio_units
        for s in f.statements
            s.kind === :using && (drop_using || (f.rel == mainfile.rel && _model_usings(s.ex))) && continue
            # the version line is written anew too, with the PySD.jl that saves
            s.kind in (:include, :compat, :component, :model, :inputs, :units) && continue
            s.kind === :dim && s.name in dimset && continue
            s.kind === :dim_elements && s.name in dimset && continue
            _defines_sets(s.ex, idset) && continue
            isempty(s.text) && continue
            k += 1
            file = f.rel == mainfile.rel ? "code.jl" : f.rel
            push!(blocks, Dict{String,Any}("id" => "code$k", "file" => file, "source" => s.text))
        end
    end
    return blocks
end

# `using PySD, DimensionalData, Unitful` (or some of them): what every main file does
function _model_usings(ex)
    mods = Symbol[]
    for a in ex.args
        a isa Expr || continue
        a.head === :(:) && (a = a.args[1])
        a isa Expr && a.head === :. && push!(mods, a.args[1])
    end
    return !isempty(mods) && all(m -> m in (:PySD, :DimensionalData, :Unitful), mods)
end

# a statement that makes the model's sets: a function with @equations in it, or
# an assignment to the name of a set (`retailer, wholesaler = stage(…), stage(…)`)
function _defines_sets(ex, ids)
    _has_equations(ex) && return true
    a = _unconst(ex)
    if a isa Expr && a.head === :(=)
        names = Set{Symbol}()
        _lhs_names!(names, a.args[1])
        any(n -> String(n) in ids, names) && return true
    end
    return false
end
_has_equations(x) = false
_has_equations(ex::Expr) = (ex.head === :macrocall && ex.args[1] === Symbol("@equations")) ||
    any(_has_equations, ex.args)

"""
    read_layout(file) -> Dict{String,Any}

The layout in `file` (`<name>.studio.json`), with every key of an empty
layout; an empty layout when the file isn't there.
"""
function read_layout(file::AbstractString)
    layout = empty_layout()
    isfile(file) || return layout
    x = plain(JSON3.read(read(file, String)))
    x isa Dict{String,Any} || return layout
    for (k, v) in x
        layout[k] = v
    end
    return layout
end

# ---------------------------------------------------------------------------
# deps and diagnostics of the parse

"""
    refresh_deps!(doc[, ids]) -> doc

Recompute `deps`, `extra.operators` and the parse diagnostics of the
variables `ids` (all when not given).
"""
function refresh_deps!(doc::AbstractDict, ids = nothing)
    ctxs = Dict{String,NameContext}()
    first_unnamed = findfirst(c -> c["name"] === nothing, doc["components"])
    vars = doc["variables"]
    for (i, v) in enumerate(vars)
        ids === nothing || v["id"] in ids || continue
        vars[i] = with_deps(v, doc, ctxs, first_unnamed)
    end
    return doc
end

# the placeholders of an expression's text (none when it doesn't parse)
function _placeholders_of(s::AbstractString)
    occursin("python\"", s) || return String[]
    ex = try_parse(s)
    ex === nothing ? String[] : python_placeholders(ex)
end

function with_deps(v::AbstractDict, doc, ctxs = Dict{String,NameContext}(),
                   first_unnamed = findfirst(c -> c["name"] === nothing, doc["components"]))
    comp = v["component"]
    compdict = findfirst(c -> c["id"] == comp, doc["components"])
    ctx = get!(() -> name_context(doc, comp), ctxs, comp)
    # an input's connection is written in the first unnamed component, and read
    # with its names; the rest (its default) with its own component's
    if compdict !== nothing && doc["components"][compdict]["name"] !== nothing && get(v, "input", false) &&
       haskey(v, "equation") && first_unnamed !== nothing
        conn = doc["components"][first_unnamed]["id"]
        cctx = get!(() -> name_context(doc, conn), ctxs, conn)
        own = copy(v)
        delete!(own, "equation")
        found = (variable_deps(Dict{String,Any}("id" => v["id"], "equation" => v["equation"]), cctx),
                 variable_deps(own, ctx))
        deps, unknown, ops, errors = (sort!(union(first.(found)...)), sort!(union(getindex.(found, 2)...)),
                                      sort!(union(getindex.(found, 3)...)), vcat(last.(found)...))
    else
        deps, unknown, ops, errors = variable_deps(v, ctx)
    end
    w = copy(v)
    w["deps"] = Any[deps...]
    extra = copy(get(w, "extra", Dict{String,Any}()))
    if isempty(ops)
        delete!(extra, "operators")
    else
        extra["operators"] = Any[ops...]
    end
    isempty(extra) ? delete!(w, "extra") : (w["extra"] = extra)
    diags = Any[d for d in get(w, "diagnostics", Any[]) if d["source"] != "parse"]
    for e in errors
        push!(diags, Dict{String,Any}("severity" => "error", "message" => "can't read `$e`", "source" => "parse"))
    end
    for u in unknown
        push!(diags, Dict{String,Any}("severity" => "warning", "message" => "`$u` is not a variable of the model",
                                      "source" => "parse"))
    end
    for s in variable_exprs(w), code in _placeholders_of(s)
        push!(diags, Dict{String,Any}("severity" => "error", "source" => "parse",
                                      "message" => "not converted from Python: `$code`. Write it in Julia " *
                                                   "(the Python code shows what it computes)"))
    end
    isempty(diags) ? delete!(w, "diagnostics") : (w["diagnostics"] = diags)
    return w
end
