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

"""
A top-level statement of a file: the expression, its text (with the comment
lines right above it), its kind, and the comments before it: `direct`, the
lines right above it, and `before`, those separated from it by a blank line
(a file's header, for its first statement).
"""
struct Statement
    ex::Any
    text::String
    kind::Symbol          # :using, :include, :compat, :dim, :dim_elements, :inputs, :component, :model, :units, :code
    name::String          # the name it defines (dim, component, model), or the included path
    raw::String           # its text as in the file, from the end of the statement before
    direct::String        # the comment lines right above it (unindented)
    before::String        # the comments above those, past a blank line (unindented)
end

"""
    parse_statements(text) -> Vector{Statement}

The top-level statements of a file, each with its source text (and the
comment lines right above it).
"""
function parse_statements(text::AbstractString)
    text = _lf(text)
    out = Statement[]
    pos = 1
    while pos <= ncodeunits(text)
        ex, next = Meta.parse(text, pos; raise = true)
        ex === nothing && break
        chunk = text[pos:prevind(text, next)]
        kind, name = _classify(ex)
        direct, before = _chunk_comments(chunk)
        push!(out, Statement(ex, _chunk_text(chunk), kind, name, chunk, direct, before))
        pos = next
    end
    return out
end

_is_comment(l) = startswith(strip(l), '#')

# a file's text with Unix line ends (a Windows checkout has \r\n: the editor writes \n)
_lf(text::AbstractString) = replace(String(text), "\r\n" => "\n")

# a statement's text without the comment lines above it
_code_lines(text) = (ls = split(text, '\n'); join(ls[something(findfirst(_is_code, ls), 1):end], '\n'))
_is_code(l) = !isempty(strip(l)) && !_is_comment(l)

# a statement's text: without blank lines around it, and without comments
# separated from it by a blank line (a file's header)
function _chunk_text(chunk)
    lines = split(rstrip(chunk), '\n')
    # the statement starts at the first line that isn't blank or a comment
    k = findfirst(_is_code, lines)
    k === nothing && return ""
    j = k
    while j > 1 && _is_comment(lines[j-1])
        j -= 1
    end
    return join(lines[j:end], '\n')
end

# the comments before a statement: right above it, and above those past a blank line
function _chunk_comments(chunk)
    lines = split(rstrip(chunk), '\n')
    k = findfirst(_is_code, lines)
    k === nothing && return "", ""
    j = k
    while j > 1 && _is_comment(lines[j-1])
        j -= 1
    end
    return _comment_text(lines[j:k-1]), _comment_text(lines[1:j-1])
end

"""
    _comment_text(lines) -> String

Comment lines as the document keeps them: unindented, the blank lines between
them kept (empty), none around them.
"""
function _comment_text(lines)
    ls = [_is_comment(l) ? String(strip(l)) : "" for l in lines if _is_comment(l) || isempty(strip(l))]
    a = findfirst(!isempty, ls)
    a === nothing && return ""
    b = findlast(!isempty, ls)
    return join(ls[a:b], '\n')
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

# the equations of a set, by target name: (rate, init, eq, parts, rate_parts),
# and the comments right above them
mutable struct _Eqs
    rate::Any
    init::Any
    eq::Any
    parts::Vector{Any}       # (selector, rhs)
    rateparts::Vector{Any}   # ∂t(x[selector]) ~ rhs
    keyed::Vector{Any}       # each equation: (key, comment, lhs ~ rhs, where it is written)
end
_Eqs() = _Eqs(nothing, nothing, nothing, Any[], Any[], Any[])

# the name an equation is for: `x` of ∂t(x), x(t₀), x[…] ~ …, x ~ …; a component's
# variable (`retailer.x`) as an Expr
function _equation_target(lhs)
    if lhs isa Expr && lhs.head === :call && lhs.args[1] === :∂t
        return _lhs_name(lhs.args[2])[1]
    elseif lhs isa Expr && lhs.head === :call && length(lhs.args) == 2 && lhs.args[2] === :t₀
        return _lhs_name(lhs.args[1])[1]
    end
    return _lhs_name(lhs)[1]
end

function _collect_equations(s::EquationSet, lines = nothing)
    eqs = Dict{Any,_Eqs}()
    for e in s.equations
        lhs = e.lhs
        n = _equation_target(lhs)
        q = get!(_Eqs, eqs, n)
        if lhs isa Expr && lhs.head === :call && lhs.args[1] === :∂t
            sel = _lhs_name(lhs.args[2])[2]
            sel === nothing ? (q.rate = e.rhs) : push!(q.rateparts, (_selector(sel), e.rhs))
        elseif lhs isa Expr && lhs.head === :call && length(lhs.args) == 2 && lhs.args[2] === :t₀
            q.init = e.rhs
        else
            sel = _lhs_name(lhs)[2]
            sel === nothing ? (q.eq = e.rhs) : push!(q.parts, (_selector(sel), e.rhs))
        end
        c = lines === nothing ? "" : _comment_above(lines, e.source)
        push!(q.keyed, (_equation_key(lhs), c, Expr(:call, :~, e.lhs, e.rhs), e.source))
    end
    return eqs
end

"""
    _equation_key(lhs) -> String or nothing

An equation's key, as the editor writes it: `x` (∂t(x) ~ … or x ~ …),
`x(t₀)`, `x[selector]` (a part, of a rate too); nothing for a component's
variable (`retailer.x ~ …`: the connection's key is the variable's id).
"""
function _equation_key(lhs)
    if lhs isa Expr && lhs.head === :call && lhs.args[1] === :∂t
        n, sel = _lhs_name(lhs.args[2])
    elseif lhs isa Expr && lhs.head === :call && length(lhs.args) == 2 && lhs.args[2] === :t₀
        n, _ = _lhs_name(lhs.args[1])
        return n isa Symbol ? "$n(t₀)" : nothing
    else
        n, sel = _lhs_name(lhs)
    end
    n isa Symbol || return nothing
    return sel === nothing ? String(n) : "$n[$(_selector(sel))]"
end

# ---------------------------------------------------------------------------
# comments in the files

# the lines of the files the sets were read from, by path (LineNumberNode.file)
const _Lines = Dict{String,Vector{String}}
function _file_lines(lines::_Lines, file)
    f = file === nothing ? "" : String(file)
    return get!(lines, f) do
        isfile(f) ? String.(split(_lf(read(f, String)), '\n')) : String[]
    end
end

"""
    _comment_above(lines, source) -> String

What is written between the code before the line `source` of its file and
it: its comments and blank lines, as `leading_text` keeps them (those of a
declaration or an equation).
"""
function _comment_above(lines::_Lines, src::LineNumberNode)
    ls = _file_lines(lines, src.file)
    n = src.line
    (1 <= n <= length(ls)) || return ""
    i = n - 1
    while i >= 1 && !_is_code(ls[i])
        i -= 1
    end
    return leading_text(ls[i+1:n-1])
end

"""
    leading_text(lines) -> String

The lines above a declaration or an equation, as the document keeps them:
comments unindented and blank lines empty, joined by newlines (a blank line
before or after the comments is a newline at that end); blank lines alone, as
that many newlines.
"""
function leading_text(lines)
    ls = String[_is_comment(l) ? String(strip(l)) : "" for l in lines]
    return any(!isempty, ls) ? join(ls, '\n') : "\n"^length(ls)
end

"The lines of a `leading_text` (blank lines empty)."
leading_lines(text::AbstractString) =
    occursin('#', text) ? String.(split(text, '\n')) : fill("", count(==('\n'), text))

"""
    _item_text(lines, source) -> String or nothing

The text of the declaration or equation written at `source`, as written (its
lines, unindented, a comment at its end included): nothing when it can't be
told (it shares its line, it doesn't parse).
"""
function _item_text(lines::_Lines, src::LineNumberNode)
    ls = _file_lines(lines, src.file)
    n = src.line
    (1 <= n <= length(ls)) || return nothing
    buf = String[]
    for i in n:min(length(ls), n + 500)
        push!(buf, ls[i])
        ex = Meta.parse(join(buf, '\n'); raise = false)
        ex isa Expr && ex.head === :incomplete && continue
        (ex isa Expr && ex.head in (:error, :toplevel)) && return nothing
        return _dedent(buf)
    end
    return nothing
end

# lines without the indentation of the first
function _dedent(buf)
    ind = length(buf[1]) - length(lstrip(buf[1]))
    pre = buf[1][1:ind]
    return join((startswith(l, pre) ? l[ind+1:end] : lstrip(l) for l in buf), '\n')
end

# two texts that are the same code (formatting and comments apart): the same as the editor prints them
function _same_code(a, b)
    x, y = Meta.parse(a; raise = false), Meta.parse(b; raise = false)
    (x isa Expr && x.head in (:error, :incomplete)) && return false
    return _strip_lines(x) == _strip_lines(y) || expr_string(_strip_lines(x)) == expr_string(_strip_lines(y))
end

# an expression without its line numbers, to compare
_strip_lines(x) = x
_strip_lines(ex::Expr) = Expr(ex.head, (_strip_lines(a) for a in ex.args if !(a isa LineNumberNode))...)

# The comments PySDStudio writes itself, at the top of the files it writes:
# not the model's (reading them back would add them to the document)
const _WRITTEN_COMMENTS = [r"^# .+: \d+ variables?\.$", r"^# .+: a PySD\.jl model \(written by PySDStudio\)\.$",
    r"^# Julia code kept verbatim: helper functions, types, values the equations use\.$",
    r"^# Dimensions and their subsets: plain Julia values\.$",
    r"^# Units of the model that Unitful\.jl and PySD\.jl don't have\.$",
    r"^# Input sheets, given to Model by name; a different scenario is a different\n# sheet given to the run: run_model\(model; inputs = \(; name = excel\(…\)\)\)\.$"]

"Comments without the paragraphs PySDStudio writes itself."
function _own_comments(text::AbstractString)
    paras = filter(p -> !isempty(p) && !any(r -> occursin(r, p), _WRITTEN_COMMENTS), split(text, "\n\n"))
    return join(paras, "\n\n")
end

# two comments, one paragraph after the other
_join_comments(a, b) = isempty(a) ? String(b) : isempty(b) ? String(a) : string(a, "\n\n", b)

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
    # the comments of components, dimensions and the Model call (the files' headers: below)
    comp_comment, dim_comment = Dict{String,String}(), Dict{String,String}()
    model_comment = ""
    model_text = nothing
    for f in files, (i, s) in enumerate(f.statements)
        own = _own_comments(i == 1 ? s.direct : _join_comments(s.before, s.direct))
        if s.kind === :component
            get!(comp_file, s.name, f.rel)
            isempty(own) || get!(comp_comment, s.name, own)
        elseif s.kind === :model && f.rel == mainfile.rel
            model_comment = own
            # (the call, after `name = `)
            m = match(r"^\s*(?:const\s+)?[\p{L}_][\p{L}\p{N}_!]*\s*=\s*(Model\(.*)\z"s, _code_lines(s.text))
            model_text = m === nothing ? nothing : String(m[1])
        elseif s.kind in (:dim, :dim_elements)
            isempty(own) || get!(dim_comment, s.name, own)
        end
        if s.kind === :component
            nothing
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
        haskey(comp_comment, id) && (c["comment"] = comp_comment[id])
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
    lines = _Lines()
    firstkept = Set{String}()      # the files whose first statement is kept as code (with its comments)
    alleqs = [_collect_equations(s, lines) for s in sets]
    # connections: equations of unnamed sets for a component's variable (`retailer.x ~ …`)
    conn, conn_eqs = Dict{String,Any}(), Dict{String,Any}()
    # a connection's id: the variable it gives a value (`retailer.x` of set `retailer`)
    function conn_id(n)
        n isa Expr || return nothing
        j = findfirst(==(String(n.args[1])), ids)
        j === nothing && return nothing
        return string(sets[j].name, ".", n.args[2].value)
    end
    for (k, s) in enumerate(sets), (n, q) in alleqs[k]
        full = conn_id(n)
        full === nothing && continue
        q.eq === nothing || (conn[full] = q.eq)
        # (its key: the variable's id)
        q.eq === nothing || (conn_eqs[full] = Any[(full, c, ex, at) for (_, c, ex, at) in q.keyed])
    end
    kept = Any[]      # (variable, declaration, equations, named): their text, once the flows are known
    # where each set's first equation is written
    first_equations = Set{Any}(first(s.equations).source for s in sets if !isempty(s.equations))
    for (k, s) in enumerate(sets)
        vs = Any[]
        # a set made by a function (`stage(; name, target)`): its arguments' values written in
        subst = haskey(comp_file, ids[k]) ? Dict{Symbol,Any}() : _literal_env(s)
        for d in s.declarations
            q = get(alleqs[k], d.name, _Eqs())
            v = _read_variable(d, s, ids[k], q, dimnames, conn, subst; lines, conn_eqs, first_equations)
            push!(vs, v)
            # (a set made by a function: its text isn't this set's)
            isempty(subst) && haskey(comp_file, ids[k]) && push!(kept, (v, d, q, s.name !== nothing))
        end
        # the order the equations are written in, by their keys
        order = Any[]
        for e in s.equations
            key = something(_equation_key(e.lhs), conn_id(_equation_target(e.lhs)), Some(nothing))
            key === nothing || key in order || push!(order, key)
        end
        isempty(order) || (components[k]["equationOrder"] = order)
        append!(variables, vs)
    end
    _classify_flows!(variables)
    for (v, d, q, named) in kept
        keep_source!(v, d, q, get(conn_eqs, v["id"], Any[]), lines, named)
    end

    doc = Dict{String,Any}(
        "time" => _read_time(kw, _static_kwarg(mainfile, :time_unit)),
        "numerics" => String(get(kw, :numerics, :julia)),
        "dimensions" => dims,
        "units" => _read_units(units_stmts),
        "inputs" => _read_inputs(get(kw, :inputs, (;)), input_exprs, dir),
        "components" => components,
        "variables" => variables,
        "code" => _read_code(files, mainfile, ids, elements_stmts, dims, firstkept))
    for d in dims
        haskey(dim_comment, d["name"]) && (d["comment"] = dim_comment[d["name"]])
    end
    isempty(model_comment) || (doc["modelComment"] = model_comment)
    # the Model call as written, while the editor would write it as it was read
    if model_text !== nothing
        gen = model_call(Dict{String,Any}("doc" => doc, "name" => name))
        # (only when it says what the editor's says: not a name the editor no longer writes)
        model_text != gen && _same_code(model_text, gen) &&
            (doc["modelSource"] = Dict{String,Any}("text" => model_text, "written" => gen))
    end
    # each file's header: the comments at its top (those right above a first statement that
    # is kept too, unless it keeps them: a component, a dimension, code)
    headers = Dict{String,Any}()
    for f in files
        isempty(f.statements) && continue
        s1 = f.statements[1]
        keeps = s1.kind in (:component, :dim, :dim_elements) || f.rel in firstkept
        h0 = keeps ? s1.before : _join_comments(s1.before, s1.direct)
        h = _own_comments(h0)
        basename(f.rel) == "dims.jl" && (h = _neutral_dims(h))
        # none: "" (the editor would write one); one it wrote itself: as if none was kept
        (isempty(h) && !isempty(h0)) && continue
        f.rel == mainfile.rel ? (doc["mainHeader"] = h) : (headers[f.rel] = h)
    end
    # (of the files the editor writes)
    written, order = _generate(Dict{String,Any}("doc" => doc, "name" => name))
    filter!(kv -> haskey(written, first(kv)), headers)
    isempty(headers) || (doc["headers"] = headers)
    # the orders as written, when they aren't those the editor writes anyway:
    # each component's equations, and the files the main file includes
    first_unnamed = findfirst(c -> c["name"] === nothing, components)
    for (k, c) in enumerate(components)
        haskey(c, "equationOrder") || continue
        own = equation_keys(doc, c; connections = k == first_unnamed)
        at = Dict(String(n) => i for (i, n) in enumerate(c["equationOrder"]))
        sort(own; by = x -> get(at, x, length(at) + 1), alg = Base.Sort.DEFAULT_STABLE) == own && delete!(c, "equationOrder")
    end
    incl = [s.name for s in mainfile.statements if s.kind === :include]
    if !isempty(incl)
        include_order(order, incl) == order || (doc["includeOrder"] = Any[incl...])
    end
    refresh_deps!(doc)
    layout = read_layout(joinpath(dir, "$name.studio.json"))
    apply_subrange_choices!(dims, pop!(layout, "subranges", nothing))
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
    infer_subranges!(dims)
    return dims
end

"""
    infer_subranges!(dims) -> dims

Mark each dimension whose elements are all elements of a larger one as its
subrange (`"subrangeOf"`), as a subscript range of a model is: the code has no
other sign of one. The parent preferred is the one whose name is in the
dimension's own, then the smallest. Numbered index sets (`0`, `1`, `2`, …)
are left alone: one that starts as another does is not a part of it.
"""
function infer_subranges!(dims)
    for d in dims
        delete!(d, "subrangeOf")
        p = inferred_subrange(d, dims)
        p === nothing || (d["subrangeOf"] = p)
    end
    return dims
end

# the parent dimension's name `d` would have from its elements, or nothing
function inferred_subrange(d, dims)
    els = d["elements"]
    all(e -> tryparse(Int, string(e)) !== nothing, els) && return nothing
    e = Set(els)
    parents = [p for p in dims if p !== d && length(p["elements"]) > length(e) && e ⊆ Set(p["elements"])]
    isempty(parents) && return nothing
    sort!(parents; by = p -> (occursin(p["name"], d["name"]) ? 0 : 1, length(p["elements"]), p["name"]))
    return first(parents)["name"]
end

"""
    subrange_choices(dims) -> Dict{String,Any}

The subranges that the elements alone wouldn't give, by dimension: its parent,
or `nothing` for a dimension that is no subrange though its elements say so.
Kept in the layout (`"subranges"`), so a choice made in the editor stays.
"""
function subrange_choices(dims)
    out = Dict{String,Any}()
    for d in dims
        mine = get(d, "subrangeOf", nothing)
        mine == inferred_subrange(d, dims) || (out[d["name"]] = mine)
    end
    return out
end

# the layout's subrange choices applied to the dimensions read from the code
function apply_subrange_choices!(dims, choices)
    choices isa AbstractDict || return dims
    names = Set(d["name"] for d in dims)
    for d in dims
        haskey(choices, d["name"]) || continue
        p = choices[d["name"]]
        if p isa AbstractString && p in names && p != d["name"]
            d["subrangeOf"] = p
        elseif p === nothing
            delete!(d, "subrangeOf")
        end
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
                        subst = Dict{Symbol,Any}(); lines = nothing, conn_eqs = Dict{String,Any}(),
                        first_equations = Set{Any}())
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
    # the comments right above its declaration, and above its equations (or its connection)
    if lines !== nothing
        c = _comment_above(lines, d.source)
        isempty(c) || (v["comment"] = c)
        ecs = Dict{String,Any}()
        for (key, c, _, at) in (isempty(q.keyed) ? get(conn_eqs, id, Any[]) : q.keyed)
            # (what the editor writes above it: a blank line above a set's first equation)
            key === nothing || c == (at in first_equations ? "\n" : "") || (ecs[key] = c)
        end
        isempty(ecs) || (v["equationComments"] = ecs)
    end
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

"""
    keep_source!(v, d, q, conn_eqs, lines, named) -> v

The text of `v`'s declaration and equations as written (`source`), with what
the editor would write for them (`written`): saving writes the text as it was
while the variable is as it was read. Kept only when it differs from the
editor's own, and only when each equation is written once in the file (not by
a loop) and the set isn't made by a function.
"""
function keep_source!(v, d, q, conn_eqs, lines, named::Bool)
    text, written = Dict{String,Any}(), Dict{String,Any}()
    raw = _item_text(lines, d.source)
    gen = _declaration_code(v)
    if raw !== nothing && _declares(raw, d.name) && raw != gen && _same_code(raw, gen)
        text["declaration"], written["declaration"] = raw, gen
    end
    eqs = isempty(q.keyed) ? conn_eqs : q.keyed
    geneqs = Dict(isempty(q.keyed) && !isempty(conn_eqs) ? [(v["id"], _connection_code(v))] : _keyed_equations(v, named))
    # (a line read once: a loop writes several equations from one)
    count = Dict{Any,Int}()
    foreach(e -> count[e[4]] = get(count, e[4], 0) + 1, eqs)
    et, ew = Dict{String,Any}(), Dict{String,Any}()
    for (key, _, ex, at) in eqs
        (key === nothing || !haskey(geneqs, key) || count[at] > 1 || haskey(et, key)) && continue
        r = _item_text(lines, at)
        pe = r === nothing ? nothing : Meta.parse(r; raise = false)
        (pe !== nothing && _strip_lines(pe) == _strip_lines(ex)) || continue
        r == geneqs[key] && continue
        et[key], ew[key] = r, geneqs[key]
    end
    isempty(et) || (text["equations"] = et; written["equations"] = ew)
    isempty(text) || (v["source"] = Dict{String,Any}("text" => text, "written" => written))
    return v
end

# whether a declaration's text declares `name` (not a loop over several)
function _declares(text, name::Symbol)
    ex = Meta.parse(text; raise = false)
    ex isa Expr && ex.head === :tuple && (ex = ex.args[1])
    ex isa Expr && ex.head === :(=) && (ex = ex.args[1])
    ex isa Expr && ex.head === :ref && (ex = ex.args[1])
    ex isa Expr && ex.head === :call && (ex = ex.args[1])
    return ex === name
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
function _read_code(files, mainfile, ids, elements_stmts, dims, firstkept = Set{String}())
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
        # (statements one after the other make one block, as written: their blank lines and comments)
        last = 0
        for (i, s) in enumerate(f.statements)
            s.kind === :using && (drop_using || (f.rel == mainfile.rel && _model_usings(s.ex))) && continue
            # the version line is written anew too, with the PySD.jl that saves
            s.kind in (:include, :compat, :component, :model, :inputs, :units) && continue
            s.kind === :dim && s.name in dimset && continue
            s.kind === :dim_elements && s.name in dimset && continue
            _defines_sets(s.ex, idset) && continue
            isempty(s.text) && continue
            if last == i - 1 && last > 0
                b = blocks[end]
                b["source"] = rstrip(string(b["source"], "\n", s.raw))
            else
                k += 1
                file = f.rel == mainfile.rel ? "code.jl" : f.rel
                # (the comments above it past a blank line too, but for a file's header)
                text = i == 1 ? s.text : _join_comments(_own_comments(s.before), s.text)
                i == 1 && push!(firstkept, f.rel)
                push!(blocks, Dict{String,Any}("id" => "code$k", "file" => file, "source" => text))
            end
            last = i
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
