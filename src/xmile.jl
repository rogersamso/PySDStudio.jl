# xmile.jl — the open project as an XMILE 1.0 file (OASIS), for other system
# dynamics tools and for Python PySD's XMILE reader. See docs/src/dev/design.md
# §2 "Export" and the guide's import-export page.
#
#   export_xmile(project) -> XmileExport(xml, notes, names)
#
# What can't be written in XMILE is never written wrong: the variable gets a
# placeholder (`0`, or a one-point graphical function), an XML comment with the
# DSL text and the reason, and a warning in `notes`.

const XMILE_NS = "http://docs.oasis-open.org/xmile/ns/XMILE/v1.0"
const STUDIO_XMLNS = "urn:pysdstudio:xmile:1"

"""
    XmileExport

What [`export_xmile`](@ref) made: `xml` (the file's text), `notes` (warnings
and information, `Dict`s `{severity, message, variable?}`) and `names`
(variable id → its name in the file).
"""
struct XmileExport
    xml::String
    notes::Vector{Dict{String,Any}}
    names::Dict{String,String}
end

"An expression (or part of one) XMILE can't say."
struct XmileUnsupported <: Exception
    msg::String
end
Base.showerror(io::IO, e::XmileUnsupported) = print(io, "XmileUnsupported: ", e.msg)

# the state of one export
mutable struct _XState
    doc::Any
    vars::Dict{String,Any}                 # id → Variable
    names::Dict{String,String}             # id → XMILE name (as declared)
    dims::Dict{String,Vector{String}}      # dimension → elements
    ctxs::Dict{String,NameContext}         # by component id
    notes::Vector{Dict{String,Any}}
    noted::Set{String}                     # notes given once per export
    t0::String                             # the start time and time step, as written in sim_specs
    dt::String
end

# the context of one expression: names of `comp`, dimensions held at one element
# (an element's equation), dimensions summed over (`!`), the variable it's for
Base.@kwdef struct _XCtx
    st::_XState
    names::NameContext
    var::String
    fixed::Dict{String,String} = Dict{String,String}()
    bang::Set{String} = Set{String}()
end
_with(c::_XCtx; fixed = c.fixed, bang = c.bang) = _XCtx(; st = c.st, names = c.names, var = c.var, fixed, bang)

_xstate(doc) = _XState(doc, Dict(String(v["id"]) => v for v in doc["variables"]), _xnames(doc),
                       Dict(String(d["name"]) => String.(d["elements"]) for d in doc["dimensions"]),
                       Dict{String,NameContext}(), Dict{String,Any}[], Set{String}(), "STARTTIME", "DT")

# the context of an expression of component `comp` (tests, and the variables' own contexts)
_xctx(st::_XState, comp::AbstractString; var = "", fixed = Dict{String,String}(), bang = Set{String}()) =
    _XCtx(; st, names = get!(() -> name_context(st.doc, comp), st.ctxs, comp), var, fixed, bang)

function _xnote!(st::_XState, severity, message; variable = nothing, once = nothing)
    if once !== nothing
        once in st.noted && return
        push!(st.noted, once)
    end
    d = Dict{String,Any}("severity" => severity, "message" => message)
    variable === nothing || (d["variable"] = variable)
    push!(st.notes, d)
    return
end

# ---------------------------------------------------------------------------
# names

# XMILE's own names, which a variable's name can't take
const _XMILE_RESERVED = Set(["time", "dt", "starttime", "stoptime", "pi", "inf", "nan", "if", "then", "else",
                             "and", "or", "not", "mod", "self", "time_step", "initial_time", "final_time", "saveper"])

_xclean(s) = strip(replace(lowercase(s), r"[^\p{L}\p{N}]+" => "_"), '_')

"""
    xmile_ident(name) -> String

A name as XMILE equations write it: spaces as `_` when the result is a plain
identifier, else in double quotes.
"""
function xmile_ident(name::AbstractString)
    u = replace(strip(name), r"\s+" => "_")
    occursin(r"^[\p{L}_][\p{L}\p{N}_]*$", u) && return u
    return "\"" * replace(name, "\\" => "\\\\", "\"" => "\\\"") * "\""
end

# a dimension or element name in the file: `_` as a space (Python PySD's reader
# turns `_` in subscripts into spaces, and XMILE reads both the same)
_xsub(s) = replace(String(s), '_' => ' ')
# … and inside an equation's brackets
_xsubref(s) = (u = replace(String(s), ' ' => '_'); occursin(r"^[\p{L}\p{N}_]+$", u) ? u : "\"" * _xsub(s) * "\"")

function _xnames(doc)
    comps = Dict(String(c["id"]) => c for c in doc["components"])
    taken = Set{String}()
    names = Dict{String,String}()
    # unnamed components first: their names are the model's
    order = sort(doc["variables"]; by = v -> (comps[v["component"]]["name"] === nothing ? 0 : 1, v["id"]))
    for v in order
        c = comps[v["component"]]
        base = c["name"] === nothing ? String(v["name"]) : String(c["name"]) * "_" * String(v["name"])
        t = get(v, "title", nothing)
        # the title, when it is the same name (`Teacup Temperature` for teacup_temperature)
        if c["name"] === nothing && t isa AbstractString && !isempty(strip(t)) && _xclean(t) == _xclean(base) &&
           !(_xclean(t) in _XMILE_RESERVED) && !occursin(r"[\"\\\n]", t)
            base = String(strip(t))
        end
        name, k = base, 1
        while _xclean(name) in taken || _xclean(name) in _XMILE_RESERVED
            k += 1
            name = "$(base)_$k"
        end
        push!(taken, _xclean(name))
        names[String(v["id"])] = name
    end
    return names
end

# ---------------------------------------------------------------------------
# numbers and literals

_xnum(x::Integer) = string(x)
function _xnum(x::AbstractFloat)
    isnan(x) && throw(XmileUnsupported("NaN"))
    isinf(x) && return x > 0 ? "INF" : "-INF"
    isinteger(x) && abs(x) < 1e15 && return string(Int(x))
    return repr(Float64(x))
end
_xnum(x::Rational) = _xnum(Float64(x))
_xnum(x::Bool) = x ? "1" : "0"

"The number an expression is when it is a literal (with signs), else `nothing`."
_xliteral(x::Real) = Float64(x)
function _xliteral(ex::Expr)
    if ex.head === :call && length(ex.args) == 2 && ex.args[1] in (:-, :+)
        v = _xliteral(ex.args[2])
        return v === nothing ? nothing : (ex.args[1] === :- ? -v : v)
    elseif ex.head === :call && length(ex.args) == 3 && ex.args[1] === :/
        a, b = _xliteral(ex.args[2]), _xliteral(ex.args[3])
        return a === nothing || b === nothing ? nothing : a / b
    end
    return nothing
end
_xliteral(x) = nothing

# ---------------------------------------------------------------------------
# expressions: DSL (Julia) → XMILE
#
# Each translation gives (text, precedence). Precedences, tighter binding
# higher: atoms and calls, unary, ^, * /, + -, comparison, NOT, AND, OR, IF.

const XP_ATOM, XP_UNARY, XP_POW, XP_MUL, XP_ADD, XP_CMP, XP_NOT, XP_AND, XP_OR, XP_IF = 100, 90, 80, 70, 60, 50, 40, 30, 20, 0

_xwrap(t, p, min) = p < min ? "(" * t * ")" : t

const _XCMP = Dict(:(==) => "=", :(!=) => "<>", :≠ => "<>", :< => "<", :<= => "<=", :≤ => "<=",
                   :> => ">", :>= => ">=", :≥ => ">=")
const _XFUN1 = Dict(:abs => "ABS", :sqrt => "SQRT", :exp => "EXP", :sin => "SIN", :cos => "COS", :tan => "TAN",
                    :asin => "ARCSIN", :acos => "ARCCOS", :atan => "ARCTAN", :sinh => "SINH", :cosh => "COSH",
                    :tanh => "TANH", :trunc => "INT")
const _XREDUCE = Dict(:sum_over => "SUM", :prod_over => "PROD", :maximum_over => "VMAX", :minimum_over => "VMIN")
const _XREDUCE_ALL = Dict(:sum => "SUM", :prod => "PROD", :maximum => "VMAX", :minimum => "VMIN")

# the operator without its broadcasting dot: `.+` → `+`
function _xundot(f)
    f isa Symbol || return f
    s = String(f)
    return length(s) > 1 && startswith(s, '.') && Base.isoperator(Symbol(s[2:end])) ? Symbol(s[2:end]) : f
end

# positional and keyword arguments of a call's arguments
function _xargs(args)
    pos, kw = Any[], Dict{Symbol,Any}()
    for a in args
        if a isa Expr && a.head === :parameters
            for p in a.args
                p isa Expr && p.head === :kw ? (kw[p.args[1]] = p.args[2]) :
                    throw(XmileUnsupported("a keyword argument `$(expr_string(p))`"))
            end
        elseif a isa Expr && a.head === :kw
            kw[a.args[1]] = a.args[2]
        else
            push!(pos, a)
        end
    end
    return pos, kw
end

"""
    xmile_expr(text_or_expr, ctx) -> String

One DSL expression in XMILE's syntax. Throws [`XmileUnsupported`](@ref) for
what XMILE can't say.
"""
xmile_expr(ex, c::_XCtx) = first(_xe(ex, c))
function xmile_expr(s::AbstractString, c::_XCtx)
    ex = try_parse(s)
    ex === nothing && throw(XmileUnsupported("the equation doesn't parse"))
    return first(_xe(ex, c))
end

_xe(x::Bool, c) = (_xnum(x), XP_ATOM)
_xe(x::Real, c) = (t = _xnum(x); (t, startswith(t, '-') ? XP_UNARY : XP_ATOM))
_xe(x::LineNumberNode, c) = throw(XmileUnsupported("a block of code"))
_xe(x::AbstractString, c) = throw(XmileUnsupported("a text value"))
_xe(x::QuoteNode, c) = throw(XmileUnsupported("the symbol `$(expr_string(x))` outside a selector"))
_xe(x, c) = throw(XmileUnsupported("`$(repr(x))`"))

function _xe(s::Symbol, c::_XCtx)
    s === :t && return ("TIME", XP_ATOM)
    if s in (:t₀, :Δt)
        # their values: Python PySD's XMILE reader doesn't know STARTTIME and DT
        val = s === :t₀ ? c.st.t0 : c.st.dt
        _xnote!(c.st, "info", "$(s === :t₀ ? "t₀ (the start time)" : "Δt (the time step)") is written as its value, $val, in equations: Python PySD's XMILE reader doesn't know $(s === :t₀ ? "STARTTIME" : "DT").";
                once = String(s))
        return (val, startswith(val, '-') ? XP_UNARY : XP_ATOM)
    end
    s === :π && return (_xnum(Float64(π)), XP_ATOM)
    s === :ℯ && return (_xnum(Float64(ℯ)), XP_ATOM)
    s === :Inf && return ("INF", XP_ATOM)
    s === :true && return ("1", XP_ATOM)
    s === :false && return ("0", XP_ATOM)
    id = get(c.names.locals, s, nothing)
    id === nothing && throw(XmileUnsupported("`$s` is not a variable of the model"))
    return (_xref(id, Dict{String,Any}(), c), XP_ATOM)
end

# a reference to variable `id` with selectors `sel` (dimension → At/Not/…)
function _xref(id, sel, c::_XCtx)
    v = c.st.vars[id]
    name = xmile_ident(c.st.names[id])
    dims = String.(v["dims"])
    isempty(dims) && return name
    subs = String[]
    for d in dims
        s = get(sel, d, nothing)
        if s === nothing
            if haskey(c.fixed, d)
                push!(subs, _xsubref(c.fixed[d]))
            else
                push!(subs, _xsubref(d) * (d in c.bang ? "!" : ""))
            end
            continue
        end
        if s isa _XAs
            push!(subs, haskey(c.fixed, s.dim) ? _xsubref(c.fixed[s.dim]) : _xsubref(s.dim) * (s.dim in c.bang ? "!" : ""))
            continue
        end
        els, single = _xselect(s, d, c)
        if single
            push!(subs, _xsubref(els[1]))
        elseif haskey(c.fixed, d) && c.fixed[d] in els
            push!(subs, _xsubref(c.fixed[d]))
        else
            sub = _xsubrange(d, els, c)
            sub === nothing && throw(XmileUnsupported("the elements $(join(els, ", ")) of `$d` (no dimension has just them)"))
            push!(subs, _xsubref(sub) * (sub in c.bang ? "!" : ""))
        end
    end
    return name * "[" * join(subs, ", ") * "]"
end

# the elements a selector picks (At(:a), At([:a, :b]), Not(…), :a), and whether it
# picks one element (the dimension goes) or a set (it stays, even of one)
function _xselect(s, d, c::_XCtx)
    elems = get(c.st.dims, d, nothing)
    elems === nothing && throw(XmileUnsupported("the dimension `$d`"))
    if s isa QuoteNode && s.value isa Symbol
        return [String(s.value)], true
    elseif s isa Expr && s.head === :call && s.args[1] === :At && length(s.args) == 2
        a = s.args[2]
        a isa QuoteNode && return [String(a.value)], true
        if a isa Expr && a.head === :vect && all(x -> x isa QuoteNode, a.args)
            return [String(x.value) for x in a.args], false
        end
        if a isa Symbol && endswith(String(a), "_elements") && haskey(c.st.dims, String(a)[1:end-9])
            return copy(c.st.dims[String(a)[1:end-9]]), false
        end
    elseif s isa Expr && s.head === :call && s.args[1] === :Not && length(s.args) == 2
        out, _ = _xselect(s.args[2], d, c)
        return [e for e in elems if !(e in out)], false
    end
    throw(XmileUnsupported("the selector `$(expr_string(s))`"))
end

# a dimension (the given one, or a subrange of it) with exactly these elements
function _xsubrange(d, els, c::_XCtx)
    Set(els) == Set(c.st.dims[d]) && length(els) == length(c.st.dims[d]) && return d
    for dim in c.st.doc["dimensions"]
        String.(dim["elements"]) == String.(els) && return String(dim["name"])
    end
    return nothing
end

# what a call's head names: a variable id (lookup, data…) or nothing
function _xvar_of(f, c::_XCtx)
    if f isa Symbol
        return get(c.names.locals, f, nothing)
    elseif f isa Expr && f.head === :. && length(f.args) == 2 && f.args[2] isa QuoteNode && f.args[1] isa Symbol
        comp = get(c.names.components, f.args[1], nothing)
        comp === nothing && return nothing
        return get(comp, f.args[2].value, nothing)
    end
    return nothing
end

function _xe(ex::Expr, c::_XCtx)
    h = ex.head
    if h === :call
        return _xcall(_xundot(ex.args[1]), ex.args[2:end], c)
    elseif h === :. && length(ex.args) == 2 && ex.args[2] isa Expr && ex.args[2].head === :tuple
        return _xcall(ex.args[1], ex.args[2].args, c)                      # f.(x)
    elseif h === :. && length(ex.args) == 2 && ex.args[2] isa QuoteNode
        id = _xvar_of(ex, c)
        id === nothing && throw(XmileUnsupported("`$(expr_string(ex))` is not a variable of the model"))
        return (_xref(id, Dict{String,Any}(), c), XP_ATOM)
    elseif h === :ref
        return _xindex(ex, c)
    elseif h in (:&&, :||)
        return _xlogic(h === :&& ? "AND" : "OR", ex.args, c)
    elseif h === :if && length(ex.args) == 3
        return _xif(ex.args..., c)
    elseif h === :comparison
        parts = String[]
        for k in 1:2:length(ex.args)-2
            push!(parts, _xwrap(first(_xcompare(_xundot(ex.args[k+1]), ex.args[k], ex.args[k+2], c)), XP_CMP, XP_NOT + 1))
        end
        return (join(parts, " AND "), XP_AND)
    elseif h === :block
        args = filter(a -> !(a isa LineNumberNode), ex.args)
        length(args) == 1 && return _xe(args[1], c)
    elseif h === :macrocall
        throw(XmileUnsupported("the macro `$(ex.args[1])` (units in equations aren't exported)"))
    end
    throw(XmileUnsupported("`$(expr_string(ex))`"))
end

function _xcompare(op, a, b, c)
    ta, pa = _xe(a, c)
    tb, pb = _xe(b, c)
    return (_xwrap(ta, pa, XP_ADD) * " " * _XCMP[op] * " " * _xwrap(tb, pb, XP_ADD), XP_CMP)
end

function _xlogic(op, args, c)
    p = op == "AND" ? XP_AND : XP_OR
    parts = String[]
    for a in args
        t, q = _xe(a, c)
        # each operand in parentheses unless it is a comparison or an atom: AND and OR
        # mixed are always grouped, so no reader's precedence matters
        push!(parts, q in (XP_CMP, XP_ATOM) ? t : "(" * t * ")")
    end
    return (join(parts, " $op "), p)
end

function _xif(cnd, a, b, c)
    tc, pc = _xe(cnd, c)
    ta, pa = _xe(a, c)
    tb, pb = _xe(b, c)
    return ("IF " * _xwrap(tc, pc, XP_OR) * " THEN " * _xwrap(ta, pa, XP_OR) * " ELSE " * _xwrap(tb, pb, XP_OR), XP_IF)
end

function _xbinary(op::String, p::Int, a, b, c; right_strict = true)
    ta, pa = _xe(a, c)
    tb, pb = _xe(b, c)
    # left-associative: the right operand of the same precedence goes in parentheses
    return (_xwrap(ta, pa, p) * " $op " * _xwrap(tb, pb, right_strict ? p + 1 : p), p)
end

function _xcall(f, args, c::_XCtx)
    pos, kw = _xargs(args)
    n = length(pos)
    if f in (:+, :*) && n >= 2 && isempty(kw)
        p = f === :+ ? XP_ADD : XP_MUL
        out = _xwrap(_xe(pos[1], c)..., p)
        for a in pos[2:end]
            out *= " $f " * _xwrap(_xe(a, c)..., p + 1)
        end
        return (out, p)
    elseif f === :- && n == 2
        return _xbinary("-", XP_ADD, pos[1], pos[2], c)
    elseif f in (:-, :+) && n == 1
        t, p = _xe(pos[1], c)
        # always in parentheses unless an atom: `-x^2` is -(x²), some readers read (-x)²
        return ((f === :- ? "-" : "") * _xwrap(t, p, XP_ATOM), XP_UNARY)
    elseif f in (:/, ://) && n == 2
        return _xbinary("/", XP_MUL, pos[1], pos[2], c)
    elseif f === :^ && n == 2
        ta, pa = _xe(pos[1], c)
        tb, pb = _xe(pos[2], c)
        return (_xwrap(ta, pa, XP_ATOM) * " ^ " * _xwrap(tb, pb, XP_ATOM), XP_POW)
    elseif haskey(_XCMP, f) && n == 2
        return _xcompare(f, pos[1], pos[2], c)
    elseif f in (:&, :|) && n >= 2
        return _xlogic(f === :& ? "AND" : "OR", pos, c)
    elseif f === :! && n == 1
        t, p = _xe(pos[1], c)
        return ("NOT " * "(" * t * ")", XP_NOT)
    elseif f === :ifelse && n == 3
        return _xif(pos..., c)
    elseif f in (:min, :max) && n >= 2
        F = f === :min ? "MIN" : "MAX"
        out = xmile_expr(pos[1], c)
        for a in pos[2:end]
            out = "$F($out, $(xmile_expr(a, c)))"
        end
        return (out, XP_ATOM)
    elseif f === :clamp && n == 3
        x, lo, hi = (xmile_expr(a, c) for a in pos)
        return ("MIN(MAX($x, $lo), $hi)", XP_ATOM)
    elseif haskey(_XFUN1, f) && n == 1
        return ("$(_XFUN1[f])($(xmile_expr(pos[1], c)))", XP_ATOM)
    elseif f === :log && n in (1, 2)
        n == 1 && return ("LN($(xmile_expr(pos[1], c)))", XP_ATOM)
        return ("LN($(xmile_expr(pos[2], c))) / LN($(xmile_expr(pos[1], c)))", XP_MUL)
    elseif f in (:log10, :log2) && n == 1
        return ("LN($(xmile_expr(pos[1], c))) / LN($(f === :log10 ? 10 : 2))", XP_MUL)
    elseif f in (:rem, :mod) && n == 2
        f === :mod && _xnote!(c.st, "warning", "mod(x, m) is written as XMILE's MOD, which some tools (Python PySD) read as rem(x, m): the results differ for negative values"; variable = c.var)
        ta, pa = _xe(pos[1], c)
        tb, pb = _xe(pos[2], c)
        return ("(" * _xwrap(ta, pa, XP_ATOM) * " mod " * _xwrap(tb, pb, XP_ATOM) * ")", XP_ATOM)
    elseif f === :zidz && n == 2
        return ("SAFEDIV($(xmile_expr(pos[1], c)), $(xmile_expr(pos[2], c)))", XP_ATOM)
    elseif f === :xidz && n == 3
        return ("SAFEDIV($(join((xmile_expr(a, c) for a in pos), ", ")))", XP_ATOM)
    elseif f === :smooth && n == 2
        return (_xmemory("smooth", "SMTH1", "SMTH3", "SMTHN", pos, kw, c, (:order, :init)), XP_ATOM)
    elseif f === :delay && n == 2
        if get(kw, :lagged_times, false) == true
            _xnote!(c.st, "warning", "delay(…; lagged_times = true) is written as XMILE's DELAYN, which uses the delay time of now, not the past ones"; variable = c.var)
        end
        return (_xmemory("delay", "DELAY1", "DELAY3", "DELAYN", pos, kw, c, (:order, :init, :lagged_times)), XP_ATOM)
    elseif f === :trend && n == 2
        _xkw_only(kw, (:init,), "trend")
        a = [xmile_expr(pos[1], c), xmile_expr(pos[2], c)]
        haskey(kw, :init) && push!(a, xmile_expr(kw[:init], c))
        return ("TREND($(join(a, ", ")))", XP_ATOM)
    elseif haskey(_XREDUCE, f) && n == 2 && isempty(kw)
        arg, over = pos[1], Any[]
        _xover!(over, pos[2], f, c)
        # sum_over(sum_over(x, a), b): one SUM over both (a reader sums over every `!` inside)
        while arg isa Expr && arg.head === :call && arg.args[1] === f && length(arg.args) == 3
            _xover!(over, arg.args[3], f, c)
            arg = arg.args[2]
        end
        _xbang_note(c)
        inner = _with(c; bang = Set(String.(over)))
        return ("$(_XREDUCE[f])($(xmile_expr(arg, inner)))", XP_ATOM)
    elseif haskey(_XREDUCE_ALL, f) && n == 1 && isempty(kw)
        ds = _xdims_of(pos[1], c)
        isempty(ds) && throw(XmileUnsupported("$(f) of `$(expr_string(pos[1]))` (no dimensions)"))
        _xbang_note(c)
        inner = _with(c; bang = Set(ds))
        return ("$(_XREDUCE_ALL[f])($(xmile_expr(pos[1], inner)))", XP_ATOM)
    elseif f === :set && n >= 2 && isempty(kw)
        return _xset(pos, c)
    elseif f === :length && n == 1 && pos[1] isa Symbol && haskey(c.st.dims, String(pos[1]))
        return (string(length(c.st.dims[String(pos[1])])), XP_ATOM)
    end
    # a variable called: a lookup, a data series, a value in the past or at t₀
    id = _xvar_of(f, c)
    if id !== nothing
        return _xvar_call(id, pos, kw, c)
    end
    throw(XmileUnsupported("the function `$(expr_string(f))`" * (n == 0 ? "" : " with $n argument$(n == 1 ? "" : "s")")))
end

function _xover!(over, d, f, c)
    ds = d isa Expr && d.head === :tuple ? d.args : [d]
    for o in ds
        (o isa Symbol && haskey(c.st.dims, String(o))) || throw(XmileUnsupported("$f over `$(expr_string(d))`"))
        push!(over, o)
    end
end

function _xbang_note(c)
    _xnote!(c.st, "info", "Sums and other reductions over a dimension are written as `SUM(x[d!])`, the form Python PySD reads (XMILE 1.0 tools write `SUM(x[*])`).";
            once = "bang")
end

function _xkw_only(kw, ok, what)
    for k in keys(kw)
        k in ok || throw(XmileUnsupported("$what(…; $k = …)"))
    end
end

function _xmemory(what, f1, f3, fn, pos, kw, c, ok)
    _xkw_only(kw, ok, what)
    order = get(kw, :order, 1)
    x, τ = xmile_expr(pos[1], c), xmile_expr(pos[2], c)
    init = haskey(kw, :init) ? [xmile_expr(kw[:init], c)] : String[]
    o = _xliteral(order)
    o == 1 && return "$f1($(join([x; τ; init], ", ")))"
    o == 3 && return "$f3($(join([x; τ; init], ", ")))"
    return "$fn($(join([x; τ; xmile_expr(order, c); init], ", ")))"
end

# the dimensions of the variables an expression names (for sum(x) of all of x)
function _xdims_of(ex, c)
    out = String[]
    walk(x) = nothing
    walk(s::Symbol) = (id = get(c.names.locals, s, nothing); id === nothing || append!(out, String.(c.st.vars[id]["dims"])))
    walk(e::Expr) = (e.head === :. && length(e.args) == 2 && e.args[2] isa QuoteNode ?
                     (id = _xvar_of(e, c); id === nothing || append!(out, String.(c.st.vars[id]["dims"]))) :
                     foreach(walk, e.args))
    walk(ex)
    return unique!(out)
end

function _xvar_call(id, pos, kw, c::_XCtx)
    v = c.st.vars[id]
    name = c.st.names[id]
    n = length(pos)
    # x(t₀): the value at the start
    if n == 1 && pos[1] === :t₀ && isempty(kw)
        return ("INIT($(_xref(id, Dict{String,Any}(), c)))", XP_ATOM)
    end
    # x(t - τ; init): a fixed delay
    if n == 1 && pos[1] isa Expr && pos[1].head === :call && _xundot(pos[1].args[1]) === :- &&
       length(pos[1].args) == 3 && pos[1].args[2] === :t
        _xkw_only(kw, (:init,), "x(t - τ)")
        a = [_xref(id, Dict{String,Any}(), c), xmile_expr(pos[1].args[3], c)]
        haskey(kw, :init) && push!(a, xmile_expr(kw[:init], c))
        return ("DELAY($(join(a, ", ")))", XP_ATOM)
    end
    isempty(kw) || throw(XmileUnsupported("`$name(…; $(join(keys(kw), ", ")))`"))
    n == 1 || throw(XmileUnsupported("`$name` called with $n arguments"))
    if _xis_gf(v)
        isempty(v["dims"]) || throw(XmileUnsupported("the lookup `$name` over dimensions"))
        return ("$(xmile_ident(name))($(xmile_expr(pos[1], c)))", XP_ATOM)
    end
    # a data series (or a value) now
    pos[1] === :t && return (_xref(id, Dict{String,Any}(), c), XP_ATOM)
    throw(XmileUnsupported("`$name` called as a function"))
end

# indexing: x[d = At(:a)], x[At(:a), …], x.y[…]
_xindex(ex::Expr, c::_XCtx) = ((id, sel) = _xref_parts(ex, c); (_xref(id, sel, c), XP_ATOM))

# a reference's variable id and selectors (dimension → selector)
function _xref_parts(ex, c::_XCtx)
    if !(ex isa Expr && ex.head === :ref)
        id = _xvar_of(ex, c)
        id === nothing && throw(XmileUnsupported("`$(expr_string(ex))` is not a variable of the model"))
        return id, Dict{String,Any}()
    end
    id = _xvar_of(ex.args[1], c)
    id === nothing && throw(XmileUnsupported("indexing `$(expr_string(ex.args[1]))`"))
    dims = String.(c.st.vars[id]["dims"])
    sel = Dict{String,Any}()
    k = 0
    for a in ex.args[2:end]
        if a isa Expr && a.head in (:kw, :(=)) && a.args[1] isa Symbol
            d = String(a.args[1])
            d in dims || throw(XmileUnsupported("`$(c.st.names[id])` has no dimension `$d`"))
            sel[d] = a.args[2]
        else
            k += 1
            k <= length(dims) || throw(XmileUnsupported("too many indices for `$(c.st.names[id])`"))
            a === :(:) && continue
            sel[dims[k]] = a
        end
    end
    return id, sel
end

# a dimension of a reference given under another (subrange) dimension's name
struct _XAs
    dim::String
end

# set(x[d = At(e_elements)], :d => :e): x's elements of `e`, along `e`
function _xset(pos, c::_XCtx)
    id, sel = _xref_parts(pos[1], c)
    dims = String.(c.st.vars[id]["dims"])
    for pr in pos[2:end]
        (pr isa Expr && pr.head === :call && pr.args[1] === :(=>) && pr.args[2] isa QuoteNode && pr.args[3] isa QuoteNode) ||
            throw(XmileUnsupported("set(…, $(expr_string(pr)))"))
        d, e = String(pr.args[2].value), String(pr.args[3].value)
        (d in dims && haskey(c.st.dims, e)) || throw(XmileUnsupported("set(…, :$d => :$e)"))
        els = haskey(sel, d) ? first(_xselect(sel[d], d, c)) : c.st.dims[d]
        els == c.st.dims[e] || throw(XmileUnsupported("set(…, :$d => :$e): other elements than `$e`'s"))
        sel[d] = _XAs(e)
    end
    return (_xref(id, sel, c), XP_ATOM)
end

# ---------------------------------------------------------------------------
# variables

_xis_gf(v) = v["kind"] in ("lookup", "data") && _xpiecewise(get(v, "value", "")) !== nothing

# the points of `piecewise_linear(x => y, …)`, or nothing
function _xpiecewise(s)
    s isa AbstractString || return nothing
    ex = try_parse(s)
    (ex isa Expr && ex.head === :call && ex.args[1] === :piecewise_linear) || return nothing
    xs, ys = Float64[], Float64[]
    for a in ex.args[2:end]
        (a isa Expr && a.head === :call && a.args[1] === :(=>) && length(a.args) == 3) || return nothing
        x, y = _xliteral(a.args[2]), _xliteral(a.args[3])
        (x === nothing || y === nothing) && return nothing
        push!(xs, x); push!(ys, y)
    end
    isempty(xs) && return nothing
    return xs, ys
end

_xesc(s) = replace(String(s), '&' => "&amp;", '<' => "&lt;", '>' => "&gt;", '"' => "&quot;")
_xcomment(s) = replace(String(s), "--" => "- -")

function _xcontext(st::_XState, v)
    comp = String(v["component"])
    comps = st.doc["components"]
    ci = findfirst(x -> x["id"] == comp, comps)
    # an input's connection is written in the first unnamed component (codegen)
    if ci !== nothing && comps[ci]["name"] !== nothing && get(v, "input", false) && haskey(v, "equation")
        fu = findfirst(x -> x["name"] === nothing, comps)
        fu === nothing || (comp = String(comps[fu]["id"]))
    end
    names = get!(() -> name_context(st.doc, comp), st.ctxs, comp)
    return _XCtx(; st, names, var = String(v["id"]))
end

# the elements of a variable's dimensions, all combinations (first dimension slowest)
function _xcells(st, dims)
    cells = [Dict{String,String}()]
    for d in dims
        cells = [merge(x, Dict(d => e)) for x in cells for e in st.dims[d]]
    end
    return cells
end

# the cells a part's selector covers
function _xpart_cells(st, v, selector, c)
    ex = try_parse("f(" * selector * ")")
    ex === nothing && throw(XmileUnsupported("the selector `$selector`"))
    sel = Dict{String,Any}()
    for a in ex.args[2:end]
        (a isa Expr && a.head in (:kw, :(=)) && a.args[1] isa Symbol && String(a.args[1]) in v["dims"]) ||
            throw(XmileUnsupported("the selector `$selector`"))
        sel[String(a.args[1])] = a.args[2]
    end
    out = Dict{String,String}[]
    for cell in _xcells(st, String.(v["dims"]))
        ok = all(d -> !haskey(sel, d) || cell[d] in first(_xselect(sel[d], d, c)), keys(cell))
        ok && push!(out, cell)
    end
    return out
end

_xsubscript(cell, dims) = join((_xsub(cell[d]) for d in dims), ",")

# element values of an array literal ([1, 2, 3], [1 2; 3 4]), by cell, or nothing
function _xarray_literal(ex, st, dims)
    ex isa Expr || return nothing
    rows = if ex.head === :vect
        [Any[a] for a in ex.args]
    elseif ex.head === :vcat
        [a isa Expr && a.head === :row ? a.args : Any[a] for a in ex.args]
    elseif ex.head === :hcat
        [Any[a] for a in ex.args]
    else
        return nothing
    end
    cells = _xcells(st, dims)
    vals = length(dims) == 1 ? [only(r) for r in rows if length(r) == 1] :
           length(dims) == 2 ? reduce(vcat, rows; init = Any[]) : Any[]
    if length(dims) == 1 && length(vals) != length(rows)
        return nothing
    end
    if ex.head === :hcat && length(dims) == 1
        vals = Any[only(r) for r in rows]
    end
    length(vals) == length(cells) || return nothing
    return collect(zip(cells, vals))
end

# the equations of a non-stock variable: one apply-to-all text, or text by cell
function _xequations(st, v, c, field)
    dims = String.(v["dims"])
    parts = get(v, "parts", Any[])
    main = get(v, field, nothing)
    main isa AbstractString && isempty(strip(main)) && (main = nothing)
    if isempty(parts)
        main === nothing && throw(XmileUnsupported("no equation"))
        ex = try_parse(main)
        ex === nothing && throw(XmileUnsupported("the equation doesn't parse"))
        if !isempty(dims)
            lit = _xarray_literal(ex, st, dims)
            lit === nothing || return [(cell, xmile_expr(val, _with(c; fixed = cell))) for (cell, val) in lit]
        end
        return xmile_expr(ex, c)
    end
    # parts: an equation for each cell they cover; the main equation for the rest
    out = Tuple{Dict{String,String},String}[]
    done = Set{Dict{String,String}}()
    for p in parts
        for cell in _xpart_cells(st, v, p["selector"], c)
            cell in done && continue
            push!(done, cell)
            push!(out, (cell, xmile_expr(p["equation"], _with(c; fixed = cell))))
        end
    end
    rest = [cell for cell in _xcells(st, dims) if !(cell in done)]
    if !isempty(rest)
        main === nothing && throw(XmileUnsupported("the elements $(join((_xsubscript(x, dims) for x in rest), "; ")) have no equation"))
        for cell in rest
            push!(out, (cell, xmile_expr(main, _with(c; fixed = cell))))
        end
    end
    order = Dict(cell => i for (i, cell) in enumerate(_xcells(st, dims)))
    sort!(out; by = x -> order[x[1]])
    return out
end

# ---------------------------------------------------------------------------
# writing XML

mutable struct _XWriter
    io::IOBuffer
    ind::Int
end
_xw(w::_XWriter, s) = (print(w.io, "  "^w.ind, s, "\n"); nothing)

function _xattrs(pairs)
    join((" $k=\"$(_xesc(v))\"" for (k, v) in pairs if v !== nothing))
end

function _xopen(w, tag, pairs = (); close = false)
    _xw(w, "<$tag$(_xattrs(pairs))$(close ? "/" : "")>")
    close || (w.ind += 1)
end
function _xclose(w, tag)
    w.ind -= 1
    _xw(w, "</$tag>")
end
_xtext(w, tag, text) = _xw(w, "<$tag>$(_xesc(text))</$tag>")

function _xdims_block(w, dims)
    isempty(dims) && return
    _xopen(w, "dimensions")
    foreach(d -> _xopen(w, "dim", ("name" => _xsub(d),); close = true), dims)
    _xclose(w, "dimensions")
end

function _xdoc(w, v)
    desc = get(v, "description", nothing)
    desc isa AbstractString && !isempty(desc) && _xtext(w, "doc", desc)
end
function _xunits(w, v)
    u = get(v, "unit", "")
    u isa AbstractString && !isempty(u) && _xtext(w, "units", u)
end

function _xrange(w, st, v)
    l = get(v, "limits", nothing)
    l isa AbstractVector && length(l) >= 2 || return
    if l[1] !== nothing && l[2] !== nothing
        _xopen(w, "range", ("min" => _xnum(l[1]), "max" => _xnum(l[2])); close = true)
    end
end

function _xplaceholder!(st, w, v, what, e::XmileUnsupported, text; gf = false)
    _xw(w, "<!-- PySDStudio: $(_xcomment(what)) not exported ($(_xcomment(e.msg))): $(_xcomment(text)) -->")
    _xnote!(st, "warning", "$(what) not exported: $(e.msg). Written as $(gf ? "a flat lookup (0)" : "0"), with an XML comment holding the DSL text."; variable = String(v["id"]))
end

# the eqn block of a variable: apply-to-all, or by element (or a placeholder)
function _xeqns(w, st, v, eqs)
    dims = String.(v["dims"])
    if eqs isa AbstractString
        _xtext(w, "eqn", eqs)
    else
        for (cell, text) in eqs
            _xopen(w, "element", ("subscript" => _xsubscript(cell, dims),))
            _xtext(w, "eqn", text)
            _xclose(w, "element")
        end
    end
end

function _xgf_body(w, xs, ys)
    n = length(xs)
    even = n >= 2 && issorted(xs) && allunique(xs) && all(i -> isapprox(xs[i+1] - xs[i], (xs[end] - xs[1]) / (n - 1); rtol = 1e-12, atol = 1e-12), 1:n-1)
    # xscale alone means evenly spaced points (readers ignore xpts when it is there)
    if even
        _xw(w, "<xscale min=\"$(_xnum(xs[1]))\" max=\"$(_xnum(xs[end]))\"/>")
    else
        _xtext(w, "xpts", join(_xnum.(xs), ","))
    end
    _xw(w, "<yscale min=\"$(_xnum(minimum(ys)))\" max=\"$(_xnum(maximum(ys)))\"/>")
    _xtext(w, "ypts", join(_xnum.(ys), ","))
end

function _xwrite_gf(w, st, v)
    pts = _xpiecewise(get(v, "value", ""))
    name = st.names[v["id"]]
    attrs = Any["name" => name]
    if pts === nothing
        _xplaceholder!(st, w, v, "the lookup `$name`", XmileUnsupported("only piecewise_linear tables can be written"), get(v, "value", ""); gf = true)
        pts = ([0.0], [0.0])
    end
    xs, ys = pts
    # one point: XMILE needs two
    length(xs) == 1 && (xs = [xs[1], xs[1] + 1]; ys = [ys[1], ys[1]])
    _xopen(w, "gf", attrs)
    _xdims_block(w, String.(v["dims"]))
    _xdoc(w, v)
    _xgf_body(w, xs, ys)
    _xunits(w, v)
    _xclose(w, "gf")
end

function _xwrite_aux(w, st, v, tag; field = "equation", nonneg = false)
    c = _xcontext(st, v)
    name = st.names[v["id"]]
    eqs = try
        e = _xequations(st, v, c, field)
        v["kind"] == "initial" ? _xinit_wrap(e) : e
    catch e
        e isa XmileUnsupported || rethrow()
        _xplaceholder!(st, w, v, "the equation of `$name`", e, _xdsl_text(v, field))
        "0"
    end
    _xopen(w, tag, _xvar_attrs(st, v))
    _xdims_block(w, String.(v["dims"]))
    _xdoc(w, v)
    _xeqns(w, st, v, eqs)
    nonneg && _xw(w, "<non_negative/>")
    _xunits(w, v)
    _xrange(w, st, v)
    _xclose(w, tag)
end

# an initial variable: computed once, INIT(…) (unless it already is)
_xinit_wrap(e::AbstractString) = occursin(r"^INIT\(", e) && _xbalanced_call(e) || occursin(r"^-?[0-9.eE+]+$", e) ? e : "INIT($e)"
_xinit_wrap(e) = [(cell, _xinit_wrap(t)) for (cell, t) in e]
function _xbalanced_call(e)
    depth = 0
    for (i, ch) in enumerate(e)
        ch == '(' && (depth += 1)
        ch == ')' && (depth -= 1; depth == 0 && return i == lastindex(e))
    end
    return false
end

function _xdsl_text(v, field)
    parts = get(v, "parts", Any[])
    s = something(get(v, field, nothing), "")
    isempty(parts) ? s : join([s; ["[$(p["selector"])] $(p["equation"])" for p in parts]], " | ")
end

function _xvar_attrs(st, v)
    attrs = Any["name" => st.names[v["id"]]]
    t = get(v, "title", nothing)
    t isa AbstractString && !isempty(t) && t != st.names[v["id"]] && push!(attrs, "studio:title" => t)
    get(v, "input", false) == true && push!(attrs, "studio:input" => "true")
    get(v, "output", false) == true && push!(attrs, "studio:output" => "true")
    attrs
end

# a stock: its initial value; flows by name; a rate that isn't a sum of flows,
# or rates by element, become a flow of their own (`<name>_net_flow`)
function _xwrite_stock(w, st, v, extra_flows)
    c = _xcontext(st, v)
    name = st.names[v["id"]]
    dims = String.(v["dims"])
    init = try
        e = _xequations(st, Dict{String,Any}("dims" => dims, "initialValue" => get(v, "initialValue", nothing)), c, "initialValue")
        if !(e isa AbstractString)
            # by element: in an auxiliary of its own (XMILE readers take one initial equation per stock)
            aux = _xunique(st, replace(name, ' ' => '_') * "_initial")
            push!(extra_flows, (:aux, aux, e, v))
            _xnote!(st, "info", "The initial values of `$name` differ by element: they are in an auxiliary `$aux`.";
                    variable = String(v["id"]))
            xmile_ident(aux)
        else
            e
        end
    catch e
        e isa XmileUnsupported || rethrow()
        _xplaceholder!(st, w, v, "the initial value of `$name`", e, something(get(v, "initialValue", nothing), ""))
        "0"
    end
    ins = [st.names[x] for x in get(v, "inflows", Any[]) if haskey(st.names, x)]
    outs = [st.names[x] for x in get(v, "outflows", Any[]) if haskey(st.names, x)]
    parts = get(v, "parts", Any[])
    rate = get(v, "rate", nothing)
    if !isempty(parts) || (isempty(ins) && isempty(outs) && rate isa AbstractString && !isempty(strip(rate)) &&
                           strip(rate) != "0")
        fname = _xunique(st, replace(name, ' ' => '_') * "_net_flow")
        eqs = try
            _xequations(st, Dict{String,Any}("dims" => dims, "parts" => parts, "rate" => rate, "id" => v["id"]), c, "rate")
        catch e
            e isa XmileUnsupported || rethrow()
            _xplaceholder!(st, w, v, "the rate of `$name`", e, _xdsl_text(v, "rate"))
            "0"
        end
        push!(extra_flows, (:flow, fname, eqs, v))
        _xnote!(st, "info", "The rate of `$name` isn't a sum of flows: it is written as a flow of its own, `$fname`.";
                variable = String(v["id"]))
        ins = [ins; fname]
    end
    _xopen(w, "stock", _xvar_attrs(st, v))
    _xdims_block(w, dims)
    _xdoc(w, v)
    _xtext(w, "eqn", init)
    foreach(x -> _xtext(w, "inflow", xmile_ident(x)), ins)
    foreach(x -> _xtext(w, "outflow", xmile_ident(x)), outs)
    get(v, "nonnegative", false) == true && _xw(w, "<non_negative/>")
    _xunits(w, v)
    _xrange(w, st, v)
    _xclose(w, "stock")
end

function _xunique(st, base)
    taken = Set(_xclean(n) for n in values(st.names))
    name, k = base, 1
    while _xclean(name) in taken || _xclean(name) in _XMILE_RESERVED
        k += 1
        name = "$(base)_$k"
    end
    st.names["\0" * name] = name        # taken from now on (not a variable id)
    return name
end

# ---------------------------------------------------------------------------
# time settings

const _XTIME_UNITS = Dict("yr" => "Years", "month" => "Months", "wk" => "Weeks", "d" => "Days", "hr" => "Hours",
                          "minute" => "Minutes", "s" => "Seconds", "quarter" => "Quarters")

function _xtime_value(st, x, what)
    x isa Real && return _xnum(x)
    if x isa AbstractString
        ex = try_parse(x)
        lit = ex === nothing ? nothing : _xliteral(ex)
        lit === nothing || return _xnum(lit)
        # a parameter's name: its value
        i = findfirst(v -> v["name"] == x && v["kind"] == "parameter", st.doc["variables"])
        if i !== nothing
            val = try_parse(something(get(st.doc["variables"][i], "value", nothing), ""))
            lit = val === nothing ? nothing : _xliteral(val)
            if lit !== nothing
                _xnote!(st, "info", "The $what is the parameter `$x`: its value, $(_xnum(lit)), is written in the simulation settings.")
                return _xnum(lit)
            end
        end
    end
    _xnote!(st, "warning", "The $what (`$x`) isn't a number: 0 is written in the simulation settings.")
    return "0"
end

# ---------------------------------------------------------------------------
# the diagram: one stock-and-flow view


# The connector's take-off angle from the chord (degrees): an arc with the link's bend; a link
# through points of its own (`via`, relative to its ends: design.md §3.3) is drawn as the arc through
# its middle point (XMILE connectors are arcs).
function _xtakeoff(a, b, bend, via)
    (via isa AbstractVector && !isempty(via) && via[cld(length(via), 2)] isa AbstractDict) || return 2 * atand(bend)
    v = via[cld(length(via), 2)]
    t, n = Float64(get(v, "t", 0.5)), Float64(get(v, "n", 0))
    dx, dy = b[1] - a[1], b[2] - a[2]
    px, py = a[1] + dx * t - dy * n, a[2] + dy * t + dx * n
    u, w = (a[1] - px, a[2] - py), (b[1] - px, b[2] - py)
    nu, nw = hypot(u...), hypot(w...)
    (nu == 0 || nw == 0 || n == 0) && return 0.0
    inscribed = acosd(clamp((u[1] * w[1] + u[2] * w[2]) / (nu * nw), -1.0, 1.0))
    return sign(n) * (180 - inscribed)
end

function _xwrite_view(w, st, project)
    layout = get(project, "layout", Dict())
    nodes = get(layout, "nodes", Dict())
    flows = get(layout, "flows", Dict())
    clouds = get(layout, "clouds", Dict())
    regions = get(layout, "regions", Dict())
    links = get(layout, "links", Dict())
    vars = st.doc["variables"]
    placed = [v for v in vars if haskey(nodes, v["id"])]
    missing_pos = length(vars) - length(placed)
    missing_pos > 0 && _xnote!(st, "info", "$missing_pos variable$(missing_pos == 1 ? " has" : "s have") no place on the map yet: not in the diagram.")
    isempty(placed) && return
    # shift everything so the diagram starts at (40, 40): XMILE tools expect positive coordinates
    xs, ys = Float64[], Float64[]
    for v in placed
        n = nodes[v["id"]]
        w2, h2 = Float64(get(n, "w", 0)) / 2, Float64(get(n, "h", 0)) / 2
        push!(xs, Float64(n["x"]) - w2 - 40); push!(ys, Float64(n["y"]) - h2 - 20)
    end
    for (_, f) in flows, p in get(f, "points", Any[])
        push!(xs, Float64(p["x"])); push!(ys, Float64(p["y"]))
    end
    for (_, r) in regions
        push!(xs, Float64(r["x"])); push!(ys, Float64(r["y"]))
    end
    dx, dy = 40 - minimum(xs), 40 - minimum(ys)
    X(x) = _xnum(round(Float64(x) + dx; digits = 2))
    Y(y) = _xnum(round(Float64(y) + dy; digits = 2))
    pos = Dict(String(v["id"]) => (Float64(nodes[v["id"]]["x"]), Float64(nodes[v["id"]]["y"])) for v in placed)

    _xopen(w, "views")
    _xopen(w, "view", ("type" => "stock_flow", "name" => project["name"]))
    # component regions: XMILE groups (drawn behind)
    comps = Dict(String(c["id"]) => c for c in st.doc["components"])
    for (k, r) in sort!(collect(regions); by = first)
        haskey(comps, k) || startswith(k, "group:") || continue
        title = String(something(get(r, "title", nothing), k))
        _xopen(w, "group", ("name" => title, "x" => X(r["x"]), "y" => Y(r["y"]),
                            "width" => _xnum(round(Float64(r["w"]); digits = 2)),
                            "height" => _xnum(round(Float64(r["h"]); digits = 2)),
                            "studio:region" => k); close = true)
    end
    for v in placed
        id = String(v["id"])
        n = nodes[id]
        name = st.names[id]
        lp = get(n, "labelPos", nothing)
        ls = lp isa AbstractString ? ("label_side" => lp) : ("label_side" => nothing)
        if v["kind"] == "stock"
            ww, hh = Float64(get(n, "w", 80)), Float64(get(n, "h", 50))
            _xopen(w, "stock", ("name" => name, "x" => X(n["x"] - ww / 2), "y" => Y(n["y"] - hh / 2),
                                "width" => _xnum(round(ww; digits = 2)), "height" => _xnum(round(hh; digits = 2)), ls); close = true)
        elseif v["kind"] == "flow"
            pts = _xflow_points(st, v, n, flows, clouds, nodes)
            _xopen(w, "flow", ("name" => name, "x" => X(n["x"]), "y" => Y(n["y"]), ls))
            _xopen(w, "pts")
            foreach(p -> _xopen(w, "pt", ("x" => X(p[1]), "y" => Y(p[2])); close = true), pts)
            _xclose(w, "pts")
            _xclose(w, "flow")
        else
            _xopen(w, "aux", ("name" => name, "x" => X(n["x"]), "y" => Y(n["y"]), ls); close = true)
        end
    end
    # connectors: a variable's uses of others (not a stock's flows: those are pipes)
    uid = 0
    for v in placed
        id = String(v["id"])
        flowset = Set(String.(vcat(get(v, "inflows", Any[]), get(v, "outflows", Any[]))))
        for d in _xdeps(st, v)
            (d in flowset || d == id || !haskey(pos, d)) && continue
            a, b = pos[d], pos[id]
            a == b && continue
            chord = atand(-(b[2] - a[2]), b[1] - a[1])
            l = get(links, "$d->$id", nothing)
            bend = l isa AbstractDict ? Float64(get(l, "bend", 0)) : 0.0
            angle = mod(chord + _xtakeoff(a, b, bend, l isa AbstractDict ? get(l, "via", nothing) : nothing), 360)
            uid += 1
            _xopen(w, "connector", ("uid" => string(uid), "angle" => _xnum(round(angle; digits = 2))))
            _xtext(w, "from", xmile_ident(st.names[d]))
            _xtext(w, "to", xmile_ident(st.names[id]))
            _xclose(w, "connector")
        end
    end
    _xclose(w, "view")
    _xclose(w, "views")
end

function _xdeps(st, v)
    d = get(v, "deps", nothing)
    d isa AbstractVector && return String.(d)
    c = _xcontext(st, v)
    return first(variable_deps(v, c.names))
end

# a flow's pipe, from its source end to its sink end: the layout's points, else
# from the stock (or cloud) it leaves to the one it fills, through the valve
function _xflow_points(st, v, n, flows, clouds, nodes)
    id = String(v["id"])
    f = get(flows, id, nothing)
    if f isa AbstractDict && length(get(f, "points", Any[])) >= 2
        return [(Float64(p["x"]), Float64(p["y"])) for p in f["points"]]
    end
    valve = (Float64(n["x"]), Float64(n["y"]))
    src = snk = nothing
    for s in st.doc["variables"]
        s["kind"] == "stock" && haskey(nodes, s["id"]) || continue
        p = (Float64(nodes[s["id"]]["x"]), Float64(nodes[s["id"]]["y"]))
        id in get(s, "outflows", Any[]) && (src = p)
        id in get(s, "inflows", Any[]) && (snk = p)
    end
    cp(k) = (c = get(clouds, k, nothing); c isa AbstractDict ? (Float64(c["x"]), Float64(c["y"])) : nothing)
    src = something(src, cp(id * ":source"), (valve[1] - 60, valve[2]))
    snk = something(snk, cp(id * ":sink"), (valve[1] + 60, valve[2]))
    return [src, snk]
end

# ---------------------------------------------------------------------------
# the file

"""
    export_xmile(project) -> XmileExport

The project as an XMILE 1.0 file: simulation settings, dimensions, units,
variables (stocks with their flows, flows, auxiliaries, graphical functions),
components as groups, and the map as a stock-and-flow view. Equations are
translated from the DSL; what XMILE can't say is written as a placeholder with
an XML comment and a warning in `notes` (never silently wrong).

```julia
x = export_xmile(project)
write("teacup.xmile", x.xml)
foreach(n -> println(n["severity"], ": ", n["message"]), x.notes)
```
"""
function export_xmile(project::AbstractDict)
    is_translated(project) && throw(ArgumentError("a Python PySD or ModelingToolkit model can't be exported to XMILE: convert it to PySD.jl first"))
    doc = project["doc"]
    st = _xstate(doc)
    w = _XWriter(IOBuffer(), 0)
    _xw(w, "<?xml version=\"1.0\" encoding=\"utf-8\"?>")
    _xopen(w, "xmile", ("version" => "1.0", "xmlns" => XMILE_NS, "xmlns:studio" => STUDIO_XMLNS))
    # header
    _xopen(w, "header")
    _xtext(w, "vendor", "PySDStudio")
    _xw(w, "<product version=\"$(_xesc(string(pkgversion(PySDStudio))))\" lang=\"en\">PySDStudio</product>")
    _xtext(w, "name", project["name"])
    maxd = maximum((length(v["dims"]) for v in doc["variables"]); init = 0)
    if maxd > 0
        _xopen(w, "options")
        _xopen(w, "uses_arrays", ("maximum_dimensions" => string(maxd),); close = true)
        _xclose(w, "options")
    end
    _xclose(w, "header")
    # simulation settings
    t = doc["time"]
    unit = String(get(t, "unit", ""))
    _xopen(w, "sim_specs", ("method" => "Euler", "time_units" => get(_XTIME_UNITS, unit, unit),
                            "studio:saveat" => _xtime_value(st, get(t, "saveat", t["dt"]), "save interval")))
    st.t0 = _xtime_value(st, t["start"], "start time")
    st.dt = _xtime_value(st, t["dt"], "time step")
    _xtext(w, "start", st.t0)
    _xtext(w, "stop", _xtime_value(st, t["stop"], "stop time"))
    _xtext(w, "dt", st.dt)
    _xclose(w, "sim_specs")
    if get(t, "saveat", t["dt"]) != t["dt"]
        _xnote!(st, "info", "Results are saved every $(get(t, "saveat", "")) in this model; XMILE has no save interval (it is kept as studio:saveat): other tools save every time step.")
    end
    # units Unitful lacks
    if !isempty(doc["units"])
        _xopen(w, "model_units")
        for u in doc["units"]
            def = String(get(u, "definition", ""))
            if isempty(strip(def))
                _xopen(w, "unit", ("name" => u["symbol"],); close = true)
            else
                _xopen(w, "unit", ("name" => u["symbol"],))
                _xtext(w, "eqn", def)
                _xclose(w, "unit")
            end
        end
        _xclose(w, "model_units")
    end
    # dimensions (a subrange is a dimension of its own: XMILE has no subranges)
    if !isempty(doc["dimensions"])
        _xopen(w, "dimensions")
        for d in doc["dimensions"]
            _xopen(w, "dim", ("name" => _xsub(d["name"]),))
            foreach(e -> _xopen(w, "elem", ("name" => _xsub(e),); close = true), d["elements"])
            _xclose(w, "dim")
        end
        _xclose(w, "dimensions")
        any(d -> get(d, "subrangeOf", nothing) !== nothing, doc["dimensions"]) &&
            _xnote!(st, "info", "XMILE has no subranges: each subrange is written as a dimension of its own, with its elements.")
    end
    if !isempty(doc["inputs"])
        _xnote!(st, "info", "Excel input sheets have no XMILE form: the variables reading them are reported one by one.")
    end
    if any(b -> !isempty(strip(b["source"])), doc["code"])
        _xnote!(st, "info", "Julia code blocks have no XMILE form: they are left out (variables using what they define are reported one by one).")
    end
    if any(c -> c["name"] !== nothing, doc["components"])
        _xnote!(st, "info", "Named components are flattened: their variables are named `<component>_<name>` in the file, and the components are XMILE groups.")
    end

    _xopen(w, "model")
    _xopen(w, "variables")
    extra = Any[]
    for v in sort(doc["variables"]; by = v -> (_xkind_order(v["kind"]), st.names[v["id"]]))
        k = v["kind"]
        if k == "stock"
            _xwrite_stock(w, st, v, extra)
        elseif k == "flow"
            _xwrite_aux(w, st, v, "flow")
        elseif k in ("lookup", "data") && (_xis_gf(v) || k == "lookup")
            _xwrite_gf(w, st, v)
        elseif k in ("parameter", "data", "lookup")
            _xwrite_aux(w, st, v, "aux"; field = "value")
        else
            _xwrite_aux(w, st, v, "aux"; field = get(v, "equation", nothing) === nothing && haskey(v, "inputDefault") ? "inputDefault" : "equation")
        end
    end
    # flows and auxiliaries the stocks needed
    for (kind, name, eqs, v) in extra
        tag = kind === :flow ? "flow" : "aux"
        _xopen(w, tag, ("name" => name, "studio:of" => st.names[v["id"]]))
        _xdims_block(w, String.(v["dims"]))
        _xeqns(w, st, v, eqs)
        u = get(v, "unit", "")
        if kind === :flow
            tu = get(doc["time"], "unit", "")
            u isa AbstractString && !isempty(u) && _xtext(w, "units", isempty(tu) ? u : "($u)/$tu")
        else
            u isa AbstractString && !isempty(u) && _xtext(w, "units", u)
        end
        _xclose(w, tag)
    end
    # components: groups
    for c in doc["components"]
        members = [st.names[v["id"]] for v in doc["variables"] if v["component"] == c["id"]]
        isempty(members) && continue
        title = something(get(c, "title", nothing), c["name"], c["id"])
        g = get(c, "group", nothing)
        attrs = Any["name" => title, "studio:component" => c["id"]]
        c["name"] === nothing || push!(attrs, "studio:namespace" => c["name"])
        g isa AbstractString && !isempty(g) && push!(attrs, "studio:module" => g)
        _xopen(w, "group", attrs)
        foreach(m -> _xopen(w, "entity", ("name" => m,); close = true), sort(members))
        _xclose(w, "group")
    end
    _xclose(w, "variables")
    _xwrite_view(w, st, project)
    _xclose(w, "model")
    _xclose(w, "xmile")
    names = Dict(k => v for (k, v) in st.names if !startswith(k, "\0"))
    return XmileExport(String(take!(w.io)), st.notes, names)
end

_xkind_order(k) = get(Dict("stock" => 1, "flow" => 2, "auxiliary" => 3, "initial" => 3, "parameter" => 4,
                           "lookup" => 5, "data" => 5), k, 6)

# ---------------------------------------------------------------------------
# the route

"""
    write_xmile(project, path = nothing) -> (file, export)

Write the project's XMILE file: at `path` (a file, or a folder for
`<name>.xmile` in it), by default next to the project (`<folder>/<name>.xmile`).
"""
function write_xmile(project::AbstractDict, path = nothing)
    x = export_xmile(project)
    file = if path === nothing
        dir = get(project, "path", nothing)
        dir === nothing && throw(ArgumentError("the model isn't saved yet: save it first, or give a path"))
        joinpath(dir, project["name"] * ".xmile")
    else
        p = expanduser(String(path))
        isdir(p) ? joinpath(p, project["name"] * ".xmile") : p
    end
    mkpath(dirname(abspath(file)))
    write(file, x.xml)
    return abspath(file), x
end

route!("POST", "/api/project/xmile") do req, params, s
    b = json_body(req)
    p = lock(() -> s.project, s.lock)
    is_translated(p) && throw(ApiError(409, "a Python PySD or ModelingToolkit model can't be exported to XMILE: convert it to PySD.jl first"))
    save = get(b, "save", false) == true
    path = get(b, "path", nothing)
    path isa Union{Nothing,AbstractString} || throw(ApiError(400, "`path` is a file or folder path"))
    path isa AbstractString && isempty(path) && (path = nothing)
    ans = Dict{String,Any}("name" => p["name"] * ".xmile")
    if save || path !== nothing
        if path === nothing && get(p, "path", nothing) === nothing
            throw(ApiError(409, "the model isn't saved yet: save it first, or download the XMILE file"))
        end
        file, x = write_xmile(p, path)
        ans["file"] = file
    else
        x = export_xmile(p)
        ans["xmile"] = x.xml
    end
    ans["notes"] = x.notes
    ans["warnings"] = count(n -> n["severity"] == "warning", x.notes)
    ans
end
