# Expressions: printing them as DSL text, the variables they use, renames.
# Everything works on the AST (Meta.parse), never on the text with regexes.

# ---------------------------------------------------------------------------
# printing

"""
    expr_string(ex) -> String

`ex` as clean DSL text: `a - (b - c)`, `x^2`, `delay(x, τ; order = 3)`,
`x[region = At(:north)]`, `a ? b : c` on one line. `Meta.parse(expr_string(ex))`
gives `ex` back (numbers written as literals: `-(2)` prints `-2`).
"""
expr_string(ex) = sprint(_pr, ex)

const _UNARY = (:-, :+, :!, :¬, :√, :∛, :~)
const _NOSPACE = (:^, :(:), ://)
const _COMPARISON_PREC = Base.operator_precedence(:<)

_isbinop(f) = f isa Symbol && Base.isbinaryoperator(f) && f !== :(=)
_isbinary(ex) = ex isa Expr && ex.head === :call && length(ex.args) >= 3 && _isbinop(ex.args[1]) &&
                !any(a -> a isa Expr && a.head in (:parameters, :kw), ex.args[2:end])
_isunary(ex) = ex isa Expr && ex.head === :call && length(ex.args) == 2 && ex.args[1] in _UNARY
_isternary(ex) = ex isa Expr && ex.head === :if && length(ex.args) == 3 &&
                 !any(a -> a isa Expr && a.head === :block, ex.args)

# the precedence of an expression as an operand (high: never needs parentheses)
function _prec(ex)
    ex isa Expr || return 100
    _isbinary(ex) && return Base.operator_precedence(ex.args[1])
    ex.head === :comparison && return _COMPARISON_PREC
    ex.head === :&& && return Base.operator_precedence(:&&)
    ex.head === :|| && return Base.operator_precedence(:||)
    _isternary(ex) && return 1
    ex.head in (:(=), :kw, :->, :generator) && return 0
    _isunary(ex) && return 14
    return 100
end

_neg_literal(x) = x isa Real && (x < 0 || (x isa AbstractFloat && signbit(x)))

function _operand(io, ex, prec, right::Bool, op)
    q = _prec(ex)
    assoc = op isa Symbol ? Base.operator_associativity(op) : :left
    paren = q < prec || (q == prec && (right ? assoc !== :right : assoc === :right)) ||
            (op in (:^, :.^) && !right && (_isunary(ex) || _neg_literal(ex)))
    paren && print(io, '(')
    _pr(io, ex)
    paren && print(io, ')')
end

_pr(io::IO, s::Symbol) = Base.isidentifier(s) || Base.isoperator(s) || s in (:end, :begin) ?
    print(io, s) : print(io, "var\"", s, '"')
_pr(io::IO, x::AbstractFloat) = print(io, repr(x))
_pr(io::IO, x::Integer) = print(io, x)
_pr(io::IO, x::Bool) = print(io, x)
_pr(io::IO, x::AbstractString) = print(io, repr(x))
_pr(io::IO, x::QuoteNode) = x.value isa Symbol && Base.isidentifier(x.value) ? print(io, ':', x.value) :
    print(io, "QuoteNode(", repr(x.value), ")")
_pr(io::IO, ::LineNumberNode) = nothing
_pr(io::IO, ::Nothing) = print(io, "nothing")
_pr(io::IO, x) = print(io, repr(x))

function _join(io, xs, sep = ", ")
    first = true
    for x in xs
        x isa LineNumberNode && continue
        first || print(io, sep)
        _pr(io, x)
        first = false
    end
end

# arguments of a call or ref: positional, then `; keywords`
function _args(io, args)
    params = filter(a -> a isa Expr && a.head === :parameters, args)
    pos = filter(a -> !(a isa Expr && a.head === :parameters), args)
    if length(pos) == 1 && pos[1] isa Expr && pos[1].head === :generator && isempty(params)
        _generator(io, pos[1])
        return
    end
    _join(io, pos)
    for p in params
        print(io, isempty(pos) ? "; " : "; ")
        _join(io, p.args)
    end
end

function _generator(io, ex)
    _pr(io, ex.args[1])
    for it in ex.args[2:end]
        if it isa Expr && it.head === :filter
            print(io, " for ")
            _iters(io, it.args[2:end])
            print(io, " if ")
            _pr(io, it.args[1])
        else
            print(io, " for ")
            _iters(io, [it])
        end
    end
end
function _iters(io, its)
    for (k, it) in enumerate(its)
        k > 1 && print(io, ", ")
        if it isa Expr && it.head === :(=)
            _pr(io, it.args[1]); print(io, " in "); _pr(io, it.args[2])
        else
            _pr(io, it)
        end
    end
end

function _pr(io::IO, ex::Expr)
    h, a = ex.head, ex.args
    if h === :call
        f = a[1]
        if _isbinary(ex)
            p = Base.operator_precedence(f)
            sep = f in _NOSPACE ? string(f) : string(" ", f, " ")
            for (k, x) in enumerate(a[2:end])
                k > 1 && print(io, sep)
                _operand(io, x, p, k > 1, f)
            end
        elseif _isunary(ex)
            x = a[2]
            print(io, f)
            paren = _prec(x) < 14 || _isunary(x) || _neg_literal(x) || (x isa Real && f in (:-, :+))
            paren && print(io, '(')
            _pr(io, x)
            paren && print(io, ')')
        else
            f isa Expr && _prec(f) < 100 ? (print(io, '('); _pr(io, f); print(io, ')')) : _pr(io, f)
            print(io, '(')
            _args(io, a[2:end])
            print(io, ')')
        end
    elseif h === :. && length(a) == 2 && a[2] isa QuoteNode
        _prec(a[1]) < 100 ? (print(io, '('); _pr(io, a[1]); print(io, ')')) : _pr(io, a[1])
        print(io, '.', a[2].value)
    elseif h === :. && length(a) == 2 && a[2] isa Expr && a[2].head === :tuple
        _pr(io, a[1]); print(io, ".("); _args(io, a[2].args); print(io, ')')
    elseif h === :ref
        _prec(a[1]) < 100 ? (print(io, '('); _pr(io, a[1]); print(io, ')')) : _pr(io, a[1])
        print(io, '['); _args(io, a[2:end]); print(io, ']')
    elseif h === :curly
        _pr(io, a[1]); print(io, '{'); _join(io, a[2:end]); print(io, '}')
    elseif h === :vect
        print(io, '['); _join(io, a); print(io, ']')
    elseif h === :hcat
        print(io, '['); _join(io, a, " "); print(io, ']')
    elseif h === :vcat && all(x -> x isa Expr && x.head === :row, a)
        print(io, '[')
        for (k, r) in enumerate(a)
            k > 1 && print(io, "; ")
            _join(io, r.args, " ")
        end
        print(io, ']')
    elseif h === :vcat
        print(io, '['); _join(io, a, "; "); print(io, ']')
    elseif h === :tuple
        if length(a) == 1 && a[1] isa Expr && a[1].head === :parameters
            print(io, "(; "); _join(io, a[1].args); print(io, ')')
        else
            print(io, '('); _args(io, a); length(a) == 1 && print(io, ','); print(io, ')')
        end
    elseif h === :comparison
        for (k, x) in enumerate(a)
            k > 1 && print(io, ' ')
            iseven(k) ? print(io, x) : _operand(io, x, _COMPARISON_PREC + 1, false, :none)
        end
    elseif h in (:&&, :||)
        p = Base.operator_precedence(h)
        _operand(io, a[1], p, false, h); print(io, ' ', h, ' '); _operand(io, a[2], p, true, h)
    elseif _isternary(ex)
        for (k, x) in enumerate(a)
            k == 2 && print(io, " ? ")
            k == 3 && print(io, " : ")
            _prec(x) <= 1 ? (print(io, '('); _pr(io, x); print(io, ')')) : _pr(io, x)
        end
    elseif h in (:kw, :(=)) && length(a) == 2
        _pr(io, a[1]); print(io, " = "); _pr(io, a[2])
    elseif h === :... && length(a) == 1
        _operand(io, a[1], 100, false, :none); print(io, "...")
    elseif h === :generator
        print(io, '('); _generator(io, ex); print(io, ')')
    elseif h === :-> && length(a) == 2
        _pr(io, a[1]); print(io, " -> ")
        body = a[2] isa Expr && a[2].head === :block ? filter(x -> !(x isa LineNumberNode), a[2].args) : [a[2]]
        length(body) == 1 ? _pr(io, body[1]) : print(io, a[2])
    elseif h === :macrocall && length(a) == 3 && a[1] isa Symbol && endswith(string(a[1]), "_str") && a[3] isa String
        print(io, string(a[1])[2:end-4], repr(a[3]))
    elseif h === :macrocall
        print(io, a[1])
        rest = filter(x -> !(x isa LineNumberNode), a[2:end])
        for x in rest
            print(io, ' '); _pr(io, x)
        end
    else
        print(io, Base.remove_linenums!(deepcopy(ex)))
    end
end

"""
    normalize_expr(s) -> String

`s` parsed and printed again (`expr_string`); `s` itself when it doesn't parse.
"""
function normalize_expr(s::AbstractString)
    ex = try_parse(s)
    ex === nothing ? String(s) : expr_string(ex)
end

"`s` parsed as one Julia expression, or `nothing` when it doesn't parse."
function try_parse(s::AbstractString)
    isempty(strip(s)) && return nothing
    ex = try
        Meta.parse(s; raise = true)
    catch
        return nothing
    end
    (ex isa Expr && ex.head in (:error, :incomplete)) && return nothing
    return ex
end

# ---------------------------------------------------------------------------
# dependencies

"""
    NameContext

What names mean in an expression of one component: `locals` (name → variable
id: the component's own names, and for an unnamed component all the unnamed
components' names), `components` (the Julia name of a named component's set →
its variables, name → id) and `known` (dimensions, their elements, input
sheets, names from code blocks: not variables, not unknown).
"""
struct NameContext
    locals::Dict{Symbol,String}
    components::Dict{Symbol,Dict{Symbol,String}}
    known::Set{Symbol}
end

# (∂t(x): the rate of change of any variable, the DSL's own syntax)
const _ALWAYS_KNOWN = Set([:t, :t₀, :Δt, :∂t, :end, :begin, :nothing, :true, :false, :Inf, :NaN, :π, :ℯ, :im,
                           :NoUnits, :missing])

"""
    is_function_name(s::Symbol) -> Bool

Whether `s` is a function or value equations can use without declaring it
(PySD's functions, Base, DimensionalData, Unitful).
"""
is_function_name(s::Symbol) = s in _ALWAYS_KNOWN || _dsl_builtin(s) || isdefined(PySD, s) || isdefined(Base, s) ||
    isdefined(DimensionalData, s) || isdefined(Base.MathConstants, s)

# the names PySD.jl's DSL resolves itself, without an import (zidz, xidz, sum_over, At, …)
_dsl_builtin(s::Symbol) = isdefined(PySD, :_BUILTINS) && haskey(getfield(PySD, :_BUILTINS), s)

"""
    name_context(doc, component_id) -> NameContext

The names visible in the expressions of component `component_id` of `doc`
(a ModelDoc Dict).
"""
function name_context(doc::AbstractDict, component_id::AbstractString)
    comps = Dict{String,Any}(c["id"] => c for c in doc["components"])
    comp = get(comps, component_id, nothing)
    named = comp !== nothing && comp["name"] !== nothing
    locals = Dict{Symbol,String}()
    byset = Dict{Symbol,Dict{Symbol,String}}()
    unnamed = Set(String(c["id"]) for c in doc["components"] if c["name"] === nothing)
    for v in doc["variables"]
        c = get(comps, v["component"], nothing)
        if (named && v["component"] == component_id) || (!named && v["component"] in unnamed)
            locals[Symbol(v["name"])] = v["id"]
        end
        if c !== nothing && c["name"] !== nothing
            get!(byset, Symbol(c["id"]), Dict{Symbol,String}())[Symbol(v["name"])] = v["id"]
        end
    end
    known = Set{Symbol}()
    for d in doc["dimensions"]
        push!(known, Symbol(d["name"]), Symbol(d["name"], "_elements"))
        foreach(e -> push!(known, Symbol(e)), d["elements"])
    end
    foreach(i -> push!(known, Symbol(i["name"])), doc["inputs"])
    push!(known, :inputs)
    for b in doc["code"]
        union!(known, code_names(b["source"]))
    end
    return NameContext(locals, byset, known)
end

"""
    code_names(source) -> Set{Symbol}

The names a block of Julia code defines at top level (functions, constants,
assignments, structs, modules).
"""
function code_names(source::AbstractString)
    out = Set{Symbol}()
    ex = try
        Meta.parseall(source)
    catch
        return out
    end
    _defined!(out, ex)
    return out
end
function _defined!(out, ex)
    ex isa Expr || return out
    if ex.head in (:toplevel, :block)
        foreach(x -> _defined!(out, x), ex.args)
    elseif ex.head in (:const, :global, :local)
        foreach(x -> _defined!(out, x), ex.args)
    elseif ex.head in (:(=), :function) && length(ex.args) >= 1
        _lhs_names!(out, ex.args[1])
    elseif ex.head === :struct
        n = ex.args[2]
        n isa Expr && n.head === :<: && (n = n.args[1])
        n isa Expr && n.head === :curly && (n = n.args[1])
        n isa Symbol && push!(out, n)
    elseif ex.head === :module
        push!(out, ex.args[2])
    elseif ex.head === :macrocall
        foreach(x -> _defined!(out, x), ex.args[2:end])
    end
    return out
end
_lhs_names!(out, s::Symbol) = push!(out, s)
function _lhs_names!(out, ex::Expr)
    if ex.head === :call || ex.head === :where || ex.head === :(::)
        _lhs_names!(out, ex.args[1])
    elseif ex.head === :tuple
        foreach(x -> _lhs_names!(out, x), ex.args)
    elseif ex.head === :curly
        _lhs_names!(out, ex.args[1])
    elseif ex.head === :. && ex.args[2] isa QuoteNode
        nothing
    end
    return out
end
_lhs_names!(out, x) = out

"""
    expr_deps(ex, ctx::NameContext) -> (deps::Vector{String}, unknown::Vector{String})

The variable ids `ex` uses (`ex` an expression or its text), and the names it
uses that are neither variables nor functions, dimensions, elements, inputs,
keyword names or numbers. Both sorted, without repeats.
"""
function expr_deps(ex, ctx::NameContext)
    deps, unknown = Set{String}(), Set{String}()
    _refs!(deps, unknown, ex, ctx, Set{Symbol}())
    return sort!(collect(deps)), sort!(collect(unknown))
end
function expr_deps(s::AbstractString, ctx::NameContext)
    ex = Meta.parse(s; raise = true)
    return expr_deps(ex, ctx)
end

function _refs!(deps, unknown, s::Symbol, ctx, bound)
    s in bound && return
    if haskey(ctx.locals, s)
        push!(deps, ctx.locals[s])
    elseif s in ctx.known || is_function_name(s) || haskey(ctx.components, s) || !Base.isidentifier(s)
        return
    else
        push!(unknown, String(s))
    end
end
_refs!(deps, unknown, x, ctx, bound) = nothing
function _refs!(deps, unknown, ex::Expr, ctx, bound)
    h = ex.head
    if h in (:quote, :inert, :macrocall, :line)
        return
    elseif h === :. && length(ex.args) == 2 && ex.args[2] isa QuoteNode
        obj, field = ex.args[1], ex.args[2].value
        if obj isa Symbol && !haskey(ctx.locals, obj) && haskey(ctx.components, obj)
            id = get(ctx.components[obj], field, nothing)
            id === nothing ? push!(unknown, string(obj, ".", field)) : push!(deps, id)
        else
            _refs!(deps, unknown, obj, ctx, bound)
        end
    elseif h in (:kw, :(=)) && ex.args[1] isa Symbol
        _refs!(deps, unknown, ex.args[2], ctx, bound)
    elseif h === :parameters
        for a in ex.args
            a isa Symbol ? _refs!(deps, unknown, a, ctx, bound) : _refs!(deps, unknown, a, ctx, bound)
        end
    elseif h === :generator || h === :flatten
        inner = copy(bound)
        for it in ex.args[2:end]
            its = it isa Expr && it.head === :filter ? it.args[2:end] : [it]
            for i in its
                i isa Expr && i.head === :(=) || continue
                _refs!(deps, unknown, i.args[2], ctx, inner)
                _bind!(inner, i.args[1])
            end
            it isa Expr && it.head === :filter && _refs!(deps, unknown, it.args[1], ctx, inner)
        end
        _refs!(deps, unknown, ex.args[1], ctx, inner)
    elseif h === :->
        inner = copy(bound)
        _bind!(inner, ex.args[1])
        _refs!(deps, unknown, ex.args[2], ctx, inner)
    else
        for a in ex.args
            _refs!(deps, unknown, a, ctx, bound)
        end
    end
    return
end
_bind!(b, s::Symbol) = push!(b, s)
_bind!(b, ex::Expr) = foreach(a -> _bind!(b, a), ex.args)
_bind!(b, x) = b

"""
    operators_in(ex, ctx::NameContext) -> Vector{String}

The operators with memory `ex` uses: `smooth`, `delay`, `trend`, `forecast`,
`sample_if_true`, `random_*`, `fixed_delay` (`x(t - τ; init)`) and `initial`
(`x(t₀)`). Sorted, without repeats.
"""
function operators_in(ex, ctx::NameContext)
    out = Set{String}()
    _ops!(out, ex, ctx)
    return sort!(collect(out))
end
_ops!(out, x, ctx) = out
function _ops!(out, ex::Expr, ctx)
    ex.head in (:quote, :inert) && return out
    if ex.head === :call
        f = ex.args[1]
        pos = filter(a -> !(a isa Expr && a.head in (:parameters, :kw)), ex.args[2:end])
        if f in (:smooth, :delay, :trend, :forecast, :sample_if_true)
            push!(out, String(f))
        elseif f isa Symbol && startswith(String(f), "random_")
            push!(out, String(f))
        elseif (f isa Symbol && haskey(ctx.locals, f)) || (f isa Expr && f.head === :.)
            if length(pos) == 1 && pos[1] === :t₀
                push!(out, "initial")
            elseif length(pos) == 1 && pos[1] isa Expr && pos[1].head === :call && pos[1].args[1] === :- &&
                   length(pos[1].args) == 3 && pos[1].args[2] === :t
                push!(out, "fixed_delay")
            end
        end
    end
    foreach(a -> _ops!(out, a, ctx), ex.args)
    return out
end

# ---------------------------------------------------------------------------
# renames

"""
    rename_in(expr, old, new) -> String

`expr` (text) with the name `old` replaced by `new`, rewritten on the AST and
printed again. A plain name (`"inventory"`) replaces that name wherever it is
a reference (not a field after `.`, a keyword name, a quoted symbol or a name
bound by a generator); a dotted one (`"retailer.inventory"`) replaces
`retailer.inventory` references. `expr` is returned unchanged when it doesn't
parse or doesn't use `old`.
"""
function rename_in(expr::AbstractString, old::AbstractString, new::AbstractString)
    ex = try_parse(expr)
    ex === nothing && return String(expr)
    oldx, newx = _name_expr(old), _name_expr(new)
    changed = Ref(false)
    out = _rename(ex, oldx, newx, Set{Symbol}(), changed)
    return changed[] ? expr_string(out) : String(expr)
end

function _name_expr(s::AbstractString)
    parts = split(s, '.')
    length(parts) == 1 && return Symbol(s)
    return Expr(:., Symbol(parts[1]), QuoteNode(Symbol(join(parts[2:end], '.'))))
end

function _rename(s::Symbol, old, new, bound, changed)
    (old isa Symbol && s === old && !(s in bound)) || return s
    changed[] = true
    return new
end
_rename(x, old, new, bound, changed) = x
function _rename(ex::Expr, old, new, bound, changed)
    h = ex.head
    h in (:quote, :inert, :macrocall) && return ex
    if h === :. && length(ex.args) == 2 && ex.args[2] isa QuoteNode
        if old isa Expr && ex == old && !(ex.args[1] in bound)
            changed[] = true
            return new
        end
        return Expr(:., _rename(ex.args[1], old, new, bound, changed), ex.args[2])
    elseif h in (:kw, :(=)) && ex.args[1] isa Symbol
        return Expr(h, ex.args[1], _rename(ex.args[2], old, new, bound, changed))
    elseif h === :generator || h === :flatten
        inner = copy(bound)
        iters = map(ex.args[2:end]) do it
            if it isa Expr && it.head === :(=)
                r = Expr(:(=), it.args[1], _rename(it.args[2], old, new, inner, changed))
                _bind!(inner, it.args[1])
                r
            elseif it isa Expr && it.head === :filter
                its = map(it.args[2:end]) do i
                    r = Expr(:(=), i.args[1], _rename(i.args[2], old, new, inner, changed))
                    _bind!(inner, i.args[1])
                    r
                end
                Expr(:filter, _rename(it.args[1], old, new, inner, changed), its...)
            else
                it
            end
        end
        return Expr(h, _rename(ex.args[1], old, new, inner, changed), iters...)
    end
    return Expr(h, (_rename(a, old, new, bound, changed) for a in ex.args)...)
end

# ---------------------------------------------------------------------------
# a variable's expressions

const EXPR_FIELDS = ("equation", "value", "rate", "initialValue", "inputDefault")

"""
    variable_exprs(v) -> Vector{String}

The texts of a variable's expressions (equation, value, rate, initial value,
input default, parts).
"""
function variable_exprs(v::AbstractDict)
    out = String[]
    for k in EXPR_FIELDS
        x = get(v, k, nothing)
        x isa AbstractString && !isempty(strip(x)) && push!(out, x)
    end
    for p in get(v, "parts", Any[])
        push!(out, p["equation"])
    end
    return out
end

"""
    python_placeholders(ex) -> Vector{String}

The Python code of the placeholders in an expression (`python"…"`): what the
converter of Python PySD models couldn't write in Julia, for the user to write.
"""
python_placeholders(ex) = _placeholders!(String[], ex)
_placeholders!(out, x) = out
function _placeholders!(out, ex::Expr)
    if ex.head === :macrocall && ex.args[1] === Symbol("@python_str")
        s = last(ex.args)
        s isa String && push!(out, s)
        return out
    end
    foreach(a -> _placeholders!(out, a), ex.args)
    return out
end

# the variables a placeholder's Python code names: what the expression will need
function _placeholder_refs!(deps, s::AbstractString, ctx)
    for m in eachmatch(r"[A-Za-z_][A-Za-z0-9_]*", s)
        id = get(ctx.locals, Symbol(m.match), nothing)
        id === nothing || push!(deps, id)
    end
    return deps
end

"""
    variable_deps(v, ctx) -> (deps, unknown, operators, errors)

What variable `v` (a Variable Dict) uses: ids (with its inflows and outflows,
without itself), unknown names, operators with memory, and the expressions
that don't parse.
"""
function variable_deps(v::AbstractDict, ctx::NameContext)
    deps, unknown, ops, errors = Set{String}(), Set{String}(), Set{String}(), String[]
    for s in variable_exprs(v)
        ex = try_parse(s)
        if ex === nothing
            push!(errors, s)
            continue
        end
        _refs!(deps, unknown, ex, ctx, Set{Symbol}())
        _ops!(ops, ex, ctx)
        foreach(p -> _placeholder_refs!(deps, p, ctx), python_placeholders(ex))
    end
    for k in ("inflows", "outflows")
        foreach(x -> push!(deps, x), get(v, k, Any[]))
    end
    delete!(deps, v["id"])
    return sort!(collect(deps)), sort!(collect(unknown)), sort!(collect(ops)), errors
end
