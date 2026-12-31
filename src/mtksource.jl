# mtksource.jl — a ModelingToolkit model edited in its own code
# (docs/src/dev/design.md §8, "Editing ModelingToolkit models").
#
# Reading a model's files also records where each of its items is (byte
# ranges, from JuliaSyntax): declarations, equations, initial values, the
# controls. Saving compares the document with the model as read and writes
# only the differences into the code, as text in place: everything else of
# each file stays byte for byte.

const JS = JuliaSyntax

"A place in a file: bytes `range` of the text as read (an empty range `a:a-1` is a place to insert at `a`)."
struct MtkSpan
    file::String
    range::UnitRange{Int}
end

"An equation of an `…eqs = Equation[…]` list."
struct MtkEquation
    lhs::String           # its left-hand side as the reader writes it (`x`, `D(x)`, `x[1, _i0]`)
    rhs::MtkSpan
    item::MtkSpan         # the whole entry (`[… for …]...` for a comprehension)
end

"A declaration: `@variables x(t) …`, an entry of `@parameters`, `const x = v`."
struct MtkDecl
    kind::Symbol                     # :variables, :parameters, :const
    stmt::MtkSpan                    # the whole statement
    entry::MtkSpan                   # this name's entry in it (with its `[metadata]`)
    value::Union{Nothing,MtkSpan}    # a parameter's or constant's value
    alone::Bool                      # the only name of its statement
end

"Where everything of a ModelingToolkit model is in its files."
mutable struct MtkSource
    texts::Dict{String,Vector{UInt8}}                    # file → its bytes as read
    decls::Dict{String,MtkDecl}
    eqs::Dict{String,Vector{MtkEquation}}
    u0::Dict{String,Vector{MtkEquation}}                 # `x => v` entries: lhs, value, entry
    lists::Dict{String,MtkSpan}                          # file → its first equation list (the `[…]`)
    u0list::Union{Nothing,MtkSpan}
    lastdecl::Dict{Symbol,MtkSpan}                       # :variables, :parameters → the last such statement
    anchor::Union{Nothing,MtkSpan}                       # `D = Differential(t)`: declarations go after it when there are none
    controls::Dict{String,MtkSpan}                       # initial_time … → its value
    sizes::Dict{String,String}                           # N_A → (as written)
    defined::Set{Symbol}                                 # names the files define at the top level
end

_tight(n) = JS.byte_range(n)
_kids(n) = (c = JS.children(n); c === nothing ? JS.SyntaxNode[] : c)
_text(bytes::Vector{UInt8}, r::UnitRange{Int}) = String(bytes[r])

# a node's range without the blank lines and comments before it (a list entry's range starts after the comma)
function _trimmed(bytes, n)
    r = JS.byte_range(n)
    a = first(r)
    while a <= last(r)
        b = bytes[a]
        if b in (UInt8(' '), UInt8('\t'), UInt8('\n'), UInt8('\r'))
            a += 1
        elseif b == UInt8('#') && !(a < last(r) && bytes[a+1] == UInt8('='))
            while a <= last(r) && bytes[a] != UInt8('\n')
                a += 1
            end
        else
            break
        end
    end
    a:last(r)
end

_expr(n) = Expr(n)
_isname(n, s) = JS.kind(n) == JS.K"Identifier" && JS.sourcetext(n) == s

# the entries of an `x = Equation[…]` list: (lhs, rhs node, entry node)
function _mtk_list_items(list)
    out = Tuple{Any,Any,Any}[]
    for item in _kids(list)[2:end]
        k = JS.kind(item)
        if k == JS.K"call" && length(_kids(item)) == 3 && _isname(_kids(item)[2], "~")
            push!(out, (_kids(item)[1], _kids(item)[3], item))
        elseif k == JS.K"..." && !isempty(_kids(item)) && JS.kind(_kids(item)[1]) == JS.K"comprehension"
            gen = _kids(_kids(item)[1])[1]
            eq = _kids(gen)[1]
            JS.kind(eq) == JS.K"call" && length(_kids(eq)) == 3 && _isname(_kids(eq)[2], "~") &&
                push!(out, (_kids(eq)[1], _kids(eq)[3], item))
        end
    end
    out
end

"""
    mtk_source(project) -> MtkSource

Where the items of an MTK project are in its files, as they are on disk.
"""
mtk_source(p::AbstractDict) = mtk_source([joinpath(p["path"], f) for f in p["mtk"]["files"]])

function mtk_source(files::AbstractVector{<:AbstractString},
                    texts = Dict{String,Vector{UInt8}}(abspath(f) => read(f) for f in files))
    src = MtkSource(texts, Dict(), Dict(), Dict(), Dict(), nothing, Dict(), nothing, Dict(), Dict(), Set{Symbol}())
    for f in files
        f = abspath(f)
        bytes = texts[f]
        tree = JS.parseall(JS.SyntaxNode, String(copy(bytes)); filename = f, ignore_warnings = true)
        for c in _kids(tree)
            _mtk_map!(src, f, bytes, c)
        end
    end
    src
end

function _mtk_map!(src, f, bytes, c)
    k = JS.kind(c)
    span(n) = MtkSpan(f, _trimmed(bytes, n))
    if k == JS.K"macrocall"
        kids = _kids(c)
        name = JS.sourcetext(kids[1])
        args = kids[2:end]
        if name in ("variables", "@variables")
            length(args) == 1 && JS.kind(args[1]) == JS.K"block" && (args = _kids(args[1]))
            entries = Tuple{Symbol,UnitRange{Int}}[]
            for (i, a) in enumerate(args)
                JS.kind(a) in (JS.K"vect", JS.K"Comment") && continue
                n, _ = _mtk_decl(_expr(a))
                n === nothing && continue
                r = _trimmed(bytes, a)
                i < length(args) && JS.kind(args[i+1]) == JS.K"vect" && (r = first(r):last(JS.byte_range(args[i+1])))
                push!(entries, (n, r))
            end
            for (n, r) in entries
                src.decls[String(n)] = MtkDecl(:variables, span(c), MtkSpan(f, r), nothing, length(entries) == 1)
                push!(src.defined, n)
            end
            isempty(entries) || (src.lastdecl[:variables] = span(c))
        elseif name in ("parameters", "@parameters")
            length(args) == 1 && JS.kind(args[1]) == JS.K"block" && (args = _kids(args[1]))
            entries = Tuple{Symbol,Any}[]
            for a in args
                JS.kind(a) == JS.K"=" || continue
                n, _, _ = _mtk_param(_expr(a))
                n === nothing || push!(entries, (n, a))
            end
            for (n, a) in entries
                src.decls[String(n)] = MtkDecl(:parameters, span(c), span(a), span(_kids(a)[2]), length(entries) == 1)
                push!(src.defined, n)
            end
            isempty(entries) || (src.lastdecl[:parameters] = span(c))
        elseif name in ("register_symbolic", "@register_symbolic")
            ex = _expr(c)
            call = ex.args[end]
            call isa Expr && call.head === :call && call.args[1] isa Symbol && push!(src.defined, call.args[1])
        elseif name in ("named", "@named")
            # @named sys = …
        end
    elseif k == JS.K"const"
        a = _kids(c)[1]
        if JS.kind(a) == JS.K"=" && JS.kind(_kids(a)[1]) == JS.K"Identifier"
            n = JS.sourcetext(_kids(a)[1])
            push!(src.defined, Symbol(n))
            if startswith(n, "N_")
                src.sizes[n] = n
            else
                src.decls[n] = MtkDecl(:const, span(c), span(c), span(_kids(a)[2]), true)
            end
        end
    elseif k == JS.K"="
        lhs, rhs = _kids(c)[1], _kids(c)[2]
        if JS.kind(lhs) == JS.K"Identifier"
            n = JS.sourcetext(lhs)
            push!(src.defined, Symbol(n))
            if endswith(n, "eqs") && JS.kind(rhs) == JS.K"ref" && _isname(_kids(rhs)[1], "Equation")
                haskey(src.lists, f) || (src.lists[f] = MtkSpan(f, _tight(rhs)))
                for (l, r, item) in _mtk_list_items(rhs)
                    v, _ = _mtk_lhs(_expr(l))
                    v === nothing && continue
                    push!(get!(src.eqs, String(v), MtkEquation[]),
                          MtkEquation(_mtk_string(_expr(l)), span(r), span(item)))
                end
            elseif n == "u0" && JS.kind(rhs) == JS.K"vect"
                src.u0list = MtkSpan(f, _tight(rhs))
                for item in _kids(rhs)
                    JS.kind(item) == JS.K"call" && length(_kids(item)) == 3 && _isname(_kids(item)[2], "=>") || continue
                    v, _ = _mtk_lhs(_expr(_kids(item)[1]))
                    v === nothing && continue
                    push!(get!(src.u0, String(v), MtkEquation[]),
                          MtkEquation(_mtk_string(_expr(_kids(item)[1])), span(_kids(item)[3]), span(item)))
                end
            elseif n in _MTK_CONTROLS
                src.controls[n] = span(rhs)
            elseif n == "D"
                src.anchor = span(c)
            end
        elseif JS.kind(lhs) == JS.K"call" && !isempty(_kids(lhs)) && JS.kind(_kids(lhs)[1]) == JS.K"Identifier"
            push!(src.defined, Symbol(JS.sourcetext(_kids(lhs)[1])))       # f(x) = …
        end
    elseif k == JS.K"function"
        sig = _kids(c)[1]
        while JS.kind(sig) in (JS.K"where", JS.K"::") && !isempty(_kids(sig))
            sig = _kids(sig)[1]
        end
        JS.kind(sig) == JS.K"call" && JS.kind(_kids(sig)[1]) == JS.K"Identifier" &&
            push!(src.defined, Symbol(JS.sourcetext(_kids(sig)[1])))
    end
    nothing
end

# ---------------------------------------------------------------------------
# the model as its files hold it: what saving compares with

"""
    MtkBase(source, doc)

What an MTK project's files hold now: their source map and the document read
from them. A variable of the open document is the one of the files named
`extra.mtk.name` (its name in them: renames are found so).
"""
struct MtkBase
    source::MtkSource
    doc::Dict{String,Any}
end

const _MTK_BASES = Dict{String,Tuple{Any,MtkBase}}()          # main file → (stamp of its files, base)
const _MTK_BASE_LOCK = ReentrantLock()

_mtk_orig(v) = get(get(get(v, "extra", Dict()), "mtk", Dict()), "name", nothing)

"""
    mtk_base(project) -> MtkBase

The project's files as they are on disk: read again when they change.
"""
function mtk_base(p::AbstractDict)
    file = p["mtk"]["file"]
    stamp = _mtk_stamp(p)
    lock(_MTK_BASE_LOCK) do
        got = get(_MTK_BASES, file, nothing)
        got !== nothing && got[1] == stamp && return got[2]
        b = MtkBase(mtk_source(p), read_mtk_project(file)["doc"])
        _MTK_BASES[file] = (stamp, b)
        b
    end
end

# the variables named in the files as they are now (after a save): a copy of the document
function mtk_mark_saved(doc::AbstractDict)
    d = copy(doc)
    d["variables"] = Any[_mtk_marked(v) for v in doc["variables"]]
    d
end
function _mtk_marked(v)
    _mtk_orig(v) == v["name"] && return v
    w = copy(v)
    extra = Dict{String,Any}(get(v, "extra", Dict{String,Any}()))
    extra["mtk"] = merge(Dict{String,Any}(get(extra, "mtk", Dict{String,Any}())), Dict{String,Any}("name" => v["name"]))
    w["extra"] = extra
    w
end

# ---------------------------------------------------------------------------
# what can't be edited

const MTK_EDIT_OPS = Set(["updateVariable", "addVariable", "deleteVariable", "renameVariable",
                          "connectFlow", "disconnectFlow", "setTime"])

_mtk_no(what) = throw(ApiError(409, "$what: not in a ModelingToolkit model, which the editor changes in its own code " *
                                    "(equations, values, initial values, units, descriptions, limits, new and deleted " *
                                    "variables, renames, flows, the time settings)"))

"""
    check_mtk_editable(project, ops)

Throw `ApiError(409)` for an operation an MTK model can't take: anything but
the view's and $(join(sort!(collect(MTK_EDIT_OPS)), ", ")); a change of kind (but
between auxiliary and flow) or of dimensions; a new lookup, data or initial.
"""
function check_mtk_editable(p::AbstractDict, ops)
    byid = Dict(v["id"] => v for v in p["doc"]["variables"])
    for op in ops
        o = op isa AbstractDict ? get(op, "op", nothing) : nothing
        o in VIEW_OPS && continue
        o in MTK_EDIT_OPS || _mtk_no(something(o, "?"))
        if o == "updateVariable"
            v = get(byid, get(op, "id", nothing), nothing)
            set = get(op, "set", Dict())
            (v === nothing || !(set isa AbstractDict)) && continue
            if haskey(set, "kind") && set["kind"] != v["kind"] && !(Set([set["kind"], v["kind"]]) ⊆ Set(["auxiliary", "flow"]))
                _mtk_no("a change of kind")
            end
            haskey(set, "dims") && collect(set["dims"]) != collect(v["dims"]) && _mtk_no("a change of dimensions")
            v["kind"] in ("lookup", "data") && haskey(set, "value") && _mtk_no("a lookup's or data's values")
        elseif o == "addVariable"
            k = get(get(op, "variable", Dict()), "kind", "auxiliary")
            k in ("stock", "flow", "auxiliary", "parameter") || _mtk_no("a new $k")
        elseif o == "setTime"
            set = get(op, "time", get(op, "set", Dict()))
            set isa AbstractDict && haskey(set, "unit") && _mtk_no("the time unit")
        end
    end
    nothing
end

# ---------------------------------------------------------------------------
# edits: the document's differences, as text in the files

struct MtkEdit
    file::String
    range::UnitRange{Int}       # bytes replaced (empty: insert before `first(range)`)
    text::String
    soft::Bool                  # a rename of a name: yields to an edit around it
    param::Union{Nothing,Tuple{String,String}}   # a parameter's new value (id, text): a run can take it without rebuilding
end
MtkEdit(f, r, t; soft = false, param = nothing) = MtkEdit(f, r, t, soft, param)

_line_start(bytes, a) = (while a > 1 && bytes[a-1] != UInt8('\n'); a -= 1; end; a)
_line_end(bytes, b) = (while b < length(bytes) && bytes[b+1] != UInt8('\n'); b += 1; end; b)   # last byte before the newline
_indent(bytes, a) = (s = _line_start(bytes, a); String(bytes[s:a-1]) |> x -> all(isspace, x) ? x : "    ")

# the `# units:` comment line right above a place: its whole line (with its newline), or nothing
function _comment_above(bytes, a)
    s = _line_start(bytes, a)
    String(bytes[s:a-1]) |> x -> all(isspace, x) || return nothing
    s <= 1 && return nothing
    e = s - 1                             # the newline before
    ps = _line_start(bytes, e)
    line = strip(String(bytes[ps:e-1]))
    startswith(line, r"#\s*units:") ? (ps:e) : nothing
end

# the rest of a line after a place, if it is only a comma, blanks and comments
function _rest_of_line(bytes, b)
    e = _line_end(bytes, b)
    rest = lstrip(strip(String(bytes[b+1:e])), ',')
    (isempty(strip(rest)) || startswith(lstrip(rest), "#")) ? e : nothing
end

# a list entry, removed: its lines (and the comment above) when it is alone on them, else it and its comma
function _remove_item(src, s::MtkSpan)
    bytes = src.texts[s.file]
    a, b = first(s.range), last(s.range)
    e = _rest_of_line(bytes, b)
    ls = _line_start(bytes, a)
    if e !== nothing && all(isspace, String(bytes[ls:a-1]))
        c = _comment_above(bytes, ls)
        start = c === nothing ? ls : first(c)
        return MtkEdit(s.file, start:min(e + 1, length(bytes)), "")
    end
    while b < length(bytes) && bytes[b+1] in (UInt8(' '), UInt8('\t'))
        b += 1
    end
    b < length(bytes) && bytes[b+1] == UInt8(',') && (b += 1)
    MtkEdit(s.file, a:b, "")
end

_limits_text(l) = "#= limits: [" * join((x === nothing ? (i == 1 ? "-Inf" : "Inf") : repr(Float64(x)) for (i, x) in enumerate(l[1:2])), ", ") * "] =#"
_units_text(u, d) = "# units:" * (isempty(u) ? "" : " " * u) * (isempty(d) ? "" : " | " * replace(d, '\n' => ' '))

_eq_lines(text) = [String(l) for l in split(text, '\n') if !isempty(strip(l))]

# `lhs ~ rhs` lines of a variable's text (several parts) → lhs => rhs, by the lhs as the reader writes it
function _mtk_parts(text, sep)
    out = Pair{String,String}[]
    for l in _eq_lines(text)
        i = findfirst(sep, l)
        i === nothing && return nothing
        lhs = try
            _mtk_string(Meta.parse(strip(l[1:prevind(l, first(i))])))
        catch
            return nothing
        end
        push!(out, lhs => String(strip(l[nextind(l, last(i)):end])))
    end
    out
end

_rate_text(v) = haskey(v, "rate") ? String(v["rate"]) :
    _flows_text(String.(get(v, "inflows", Any[])), String.(get(v, "outflows", Any[])))
function _flows_text(ins, outs)
    isempty(ins) && isempty(outs) && return "0.0"
    s = join(ins, " + ")
    for o in outs
        s = isempty(s) ? "-" * o : s * " - " * o
    end
    s
end

# the text a variable's field shows, and where it is written
_field(v) = v["kind"] == "stock" ? _rate_text(v) :
            v["kind"] in ("parameter", "lookup", "data") ? String(get(v, "value", "")) : String(get(v, "equation", ""))

"""
    mtk_edits(project) -> (Vector{MtkEdit}, MtkBase)

The changes of the project's document since its files were read or saved,
as edits of their text. Throws `ApiError(409)` for a change the code can't
take.
"""
function mtk_edits(p::AbstractDict)
    b = mtk_base(p)
    src, base = b.source, b.doc
    doc = p["doc"]
    edits = MtkEdit[]
    main = abspath(p["mtk"]["file"])
    baseby = Dict(String(_mtk_orig(v)) => v for v in base["variables"] if _mtk_orig(v) !== nothing)
    # a variable is the one of the files it is named after (`extra.mtk.name`), else the one of its name
    # (one added and saved, then undone and redone); of another kind it is another variable
    cur = Dict{String,Any}()
    for v in doc["variables"]
        o = _mtk_orig(v)
        o === nothing && (o = v["name"])
        haskey(baseby, o) && !haskey(cur, o) || continue
        w = baseby[o]
        (v["kind"] == w["kind"] || Set([v["kind"], w["kind"]]) ⊆ Set(["auxiliary", "flow"])) &&
            collect(v["dims"]) == collect(w["dims"]) || continue
        cur[String(o)] = v
    end
    claimed = Set(objectid(v) for v in values(cur))
    comps = Dict(c["id"] => c for c in doc["components"])
    fileof(v) = (c = get(comps, v["component"], nothing); f = c === nothing ? nothing : get(c, "file", nothing);
                 f === nothing ? main : abspath(joinpath(p["path"], f)))

    # deleted
    for (o, w) in baseby
        haskey(cur, o) && continue
        _mtk_delete!(edits, src, o)
    end
    # renamed: every use of the name, as a name
    for (o, v) in cur
        v["name"] == o && continue
        _mtk_rename!(edits, src, o, String(v["name"]))
    end
    # changed (an expression that only has the new names is left to the renames)
    renames = Dict(o => String(v["name"]) for (o, v) in cur if v["name"] != o)
    for (o, v) in cur
        _mtk_changed!(edits, src, baseby[o], v, o, renames)
    end
    # new
    for v in doc["variables"]
        objectid(v) in claimed && continue
        v["kind"] in ("stock", "flow", "auxiliary", "parameter") || _mtk_no("a new $(v["kind"])")
        _mtk_add!(edits, src, p, v, fileof(v), main)
    end
    # time settings
    for (k, c) in (("start", "initial_time"), ("stop", "final_time"), ("dt", "time_step"), ("saveat", "saveper"))
        old, new = base["time"][k], doc["time"][k]
        old == new && continue
        s = get(src.controls, c, nothing)
        s === nothing && _mtk_no("the time setting `$c`, which the code doesn't set")
        k == "saveat" && new == doc["time"]["dt"] && _text(src.texts[s.file], s.range) == "time_step" && continue
        push!(edits, MtkEdit(s.file, s.range, string(new)))
    end
    edits, b
end

function _mtk_delete!(edits, src, o)
    d = get(src.decls, o, nothing)
    if d !== nothing
        push!(edits, d.alone ? _remove_item(src, d.stmt) : _remove_item(src, d.entry))
    end
    for e in get(src.eqs, o, MtkEquation[])
        push!(edits, _remove_item(src, e.item))
    end
    for e in get(src.u0, o, MtkEquation[])
        push!(edits, _remove_item(src, e.item))
    end
end

function _mtk_rename!(edits, src, old, new)
    for (f, bytes) in src.texts
        for tok in JS.tokenize(String(copy(bytes)))
            JS.kind(tok) == JS.K"Identifier" || continue
            r = Int(first(tok.range)):Int(last(tok.range))
            String(bytes[r]) == old && push!(edits, MtkEdit(f, r, new; soft = true))
        end
    end
end

# where a variable's unit comment and limits go: above its first equation, else its declaration
function _mtk_anchor(src, o)
    es = get(src.eqs, o, MtkEquation[])
    isempty(es) || return es[1].item, es[1].rhs
    d = get(src.decls, o, nothing)
    d === nothing && return nothing, nothing
    (d.alone ? d.stmt : d.entry), something(d.value, d.entry)
end

# a text with names renamed, as names
function _mtk_renamed(text::AbstractString, renames)
    isempty(renames) && return String(text)
    buf = IOBuffer()
    for tok in JS.tokenize(text)
        t = text[Int(first(tok.range)):thisind(text, Int(last(tok.range)))]
        write(buf, JS.kind(tok) == JS.K"Identifier" ? get(renames, t, t) : t)
    end
    String(take!(buf))
end

function _mtk_changed!(edits, src, w, v, o, renames = Dict{String,String}())
    v["kind"] == w["kind"] || Set([v["kind"], w["kind"]]) ⊆ Set(["auxiliary", "flow"]) || _mtk_no("`$o`: a change of kind")
    collect(v["dims"]) == collect(w["dims"]) || _mtk_no("`$o`: a change of dimensions")
    kind = v["kind"]
    # the expression
    old, new = _field(w), _field(v)
    if _mtk_renamed(old, renames) != new
        if kind in ("lookup", "data")
            _mtk_no("`$o`: a lookup's or data's values")
        elseif kind == "parameter"
            d = get(src.decls, o, nothing)
            (d === nothing || d.value === nothing) && _mtk_no("`$o`: a value the code doesn't write as one")
            push!(edits, MtkEdit(d.value.file, d.value.range, new;
                                 param = d.kind == :parameters ? (String(v["id"]), new) : nothing))
        else
            stock = kind == "stock"
            es = [e for e in get(src.eqs, o, MtkEquation[]) if startswith(e.lhs, "D(") == stock]
            _mtk_parts_edit!(edits, src, es, old, new, o, stock ? "D($o)" : o, " ~ ", :eqs)
        end
    end
    if kind == "stock"
        oi, ni = String(get(w, "initialValue", "")), String(get(v, "initialValue", ""))
        _mtk_renamed(oi, renames) == ni || _mtk_parts_edit!(edits, src, get(src.u0, o, MtkEquation[]), oi, ni, o, o, " => ", :u0)
    end
    # unit and description
    ou, od = String(get(w, "unit", "")), String(get(w, "description", ""))
    nu, nd = String(get(v, "unit", "")), String(get(v, "description", ""))
    if (ou, od) != (nu, nd)
        item, _ = _mtk_anchor(src, o)
        item === nothing && _mtk_no("`$o`: a unit or description where the code has no line for it")
        bytes = src.texts[item.file]
        a = first(item.range)
        c = _comment_above(bytes, _line_start(bytes, a))
        line = _units_text(nu, nd)
        ind = _indent(bytes, a)
        if c !== nothing
            push!(edits, MtkEdit(item.file, c, isempty(nu) && isempty(nd) ? "" : ind * line * "\n"))
        elseif !(isempty(nu) && isempty(nd))
            push!(edits, MtkEdit(item.file, _line_start(bytes, a):_line_start(bytes, a)-1, ind * line * "\n"))
        end
    end
    # limits
    ol, nl = get(w, "limits", nothing), get(v, "limits", nothing)
    if ol != nl
        _, after = _mtk_anchor(src, o)
        after === nothing && _mtk_no("`$o`: limits where the code has no line for them")
        bytes = src.texts[after.file]
        e = _line_end(bytes, last(after.range))
        rest = String(bytes[last(after.range)+1:e])
        m = match(r"\s*#=\s*limits:[^=]*=#", rest)
        has = nl !== nothing && any(!isnothing, nl)
        if m !== nothing
            a = last(after.range) + m.offset
            push!(edits, MtkEdit(after.file, a:a+ncodeunits(m.match)-1, has ? "  " * _limits_text(nl) : ""))
        elseif has
            push!(edits, MtkEdit(after.file, last(after.range)+1:last(after.range), "  " * _limits_text(nl)))
        end
    end
end

# a variable's equations (or initial values), several parts by their left-hand sides
function _mtk_parts_edit!(edits, src, es, old, new, o, lhs1, sep, where)
    if length(es) == 1 && !occursin('\n', strip(new)) && !occursin(sep, new)
        push!(edits, MtkEdit(es[1].rhs.file, es[1].rhs.range, strip(new)))
        return
    end
    if isempty(es)
        list = where === :u0 ? src.u0list : get(src.lists, first(keys(src.lists)), nothing)
        list === nothing && _mtk_no("`$o`: $(where === :u0 ? "an initial value" : "an equation") where the code has no list for it")
        parts = occursin(sep, new) ? _mtk_parts(new, sep) : [lhs1 => String(strip(new))]
        parts === nothing && _mtk_no("`$o`: can't read the parts")
        _mtk_append!(edits, src, list, [l * sep * r for (l, r) in parts])
        return
    end
    parts = _mtk_parts(new, sep)
    parts === nothing && _mtk_no("`$o`: several parts are written `lhs$(sep)rhs`, a line each")
    byl = Dict(e.lhs => e for e in es)
    seen = Set{String}()
    added = String[]
    for (l, r) in parts
        push!(seen, l)
        e = get(byl, l, nothing)
        if e === nothing
            push!(added, l * sep * r)
        elseif _text(src.texts[e.rhs.file], e.rhs.range) != r
            push!(edits, MtkEdit(e.rhs.file, e.rhs.range, r))
        end
    end
    for e in es
        e.lhs in seen || push!(edits, _remove_item(src, e.item))
    end
    if !isempty(added)
        f = es[end].item.file
        list = where === :u0 ? src.u0list : get(src.lists, f, nothing)
        _mtk_append!(edits, src, list, added)
    end
end

# lines added at the end of a list `[…]`, at the indentation of its entries
function _mtk_append!(edits, src, list::MtkSpan, lines; comment = nothing)
    bytes = src.texts[list.file]
    open_, close = first(list.range), last(list.range)
    while open_ < close && bytes[open_] != UInt8('[')
        open_ += 1                                      # `Equation[`: its bracket
    end
    # the last entry: the last byte before `]` that is neither blank nor in a comment line
    b = close - 1
    while b > open_
        if isspace(Char(bytes[b]))
            b -= 1
        elseif startswith(strip(String(bytes[_line_start(bytes, b):b])), "#")
            b = _line_start(bytes, b) - 1
        else
            break
        end
    end
    b > open_ && bytes[b] != UInt8(',') && push!(edits, MtkEdit(list.file, b+1:b, ","))
    ind = b > open_ ? _indent(bytes, _first_nonblank(bytes, _line_start(bytes, b))) :
          _indent(bytes, _first_nonblank(bytes, _line_start(bytes, open_))) * "    "
    text = join((ind * x * (x === comment ? "\n" : ",\n") for x in (comment === nothing ? lines : [comment; lines])))
    ls = _line_start(bytes, close)
    if all(isspace, String(bytes[ls:close-1]))
        push!(edits, MtkEdit(list.file, ls:ls-1, text))
    else
        push!(edits, MtkEdit(list.file, close:close-1, "\n" * text))
    end
end
_first_nonblank(bytes, s) = (while s < length(bytes) && bytes[s] in (UInt8(' '), UInt8('\t')); s += 1; end; s)

function _mtk_add!(edits, src, p, v, file, main)
    kind = v["kind"]
    n = String(v["name"])
    dims = String.(v["dims"])
    sizes = [_mtk_size(src, p, d) for d in dims]
    idx = ["_i$(k-1)" for k in eachindex(dims)]
    decl_dims = isempty(dims) ? "" : "[" * join(("1:$s" for s in sizes), ", ") * "]"
    u, d = String(get(v, "unit", "")), String(get(v, "description", ""))
    lim = get(v, "limits", nothing)
    limc = lim !== nothing && any(!isnothing, lim) ? "  " * _limits_text(lim) : ""
    comment = isempty(u) && isempty(d) ? nothing : _units_text(u, d)
    if kind == "parameter"
        line = "@parameters $n$decl_dims = $(String(get(v, "value", "0.0")))$limc"
        after = something(get(src.lastdecl, :parameters, nothing), get(src.lastdecl, :variables, nothing), src.anchor, Some(nothing))
        after === nothing && _mtk_no("`$n`: a new parameter where the code has no declarations")
        _mtk_after!(edits, src, after, comment === nothing ? [line] : [comment, line])
        return
    end
    meta = kind == "stock" ? " [irreducible = true]" : ""
    line = "@variables $n(t)$decl_dims$meta"
    after = something(get(src.lastdecl, :variables, nothing), src.anchor, Some(nothing))
    after === nothing && _mtk_no("`$n`: a new variable where the code has no declarations")
    _mtk_after!(edits, src, after, [line])
    list = something(get(src.lists, file, nothing), get(src.lists, main, nothing),
                     isempty(src.lists) ? nothing : first(values(src.lists)), Some(nothing))
    list === nothing && _mtk_no("`$n`: a new variable where the code has no equation list")
    lhs = kind == "stock" ? (isempty(dims) ? "D($n)" : "D($n[$(join(idx, ", "))])") :
          (isempty(dims) ? n : "$n[$(join(idx, ", "))]")
    rhs = strip(_field(v))
    isempty(rhs) && (rhs = "0.0")
    eq = isempty(dims) ? "$lhs ~ $rhs$limc" :
         "[$lhs ~ $rhs for $(join(("$i in 1:$s" for (i, s) in zip(idx, sizes)), ", "))]...$limc"
    _mtk_append!(edits, src, list, [eq]; comment)
    if kind == "stock"
        src.u0list === nothing && _mtk_no("`$n`: a new stock where the code has no `u0`")
        init = strip(String(get(v, "initialValue", "0.0")))
        isempty(init) && (init = "0.0")
        entry = isempty(dims) ? "$n => $init" :
                "[$n[$(join(idx, ", "))] => $init for $(join(("$i in 1:$s" for (i, s) in zip(idx, sizes)), ", "))]..."
        _mtk_append!(edits, src, src.u0list, [entry])
    end
end

# the size constant of a dimension: `N_` and its name, as the translator writes it
function _mtk_size(src, p, d)
    dim = findfirst(x -> x["name"] == d, p["doc"]["dimensions"])
    dim === nothing && _mtk_no("dimension `$d`")
    label = get(p["doc"]["dimensions"][dim], "description", d)
    for k in (label, d)
        s = "N_" * uppercase(replace(lowercase(k), r"[^a-z0-9]" => "_"))
        haskey(src.sizes, s) && return s
    end
    string(length(p["doc"]["dimensions"][dim]["elements"]))
end

# lines after a statement, at its indentation: at the start of the next line (so never in a line removed)
function _mtk_after!(edits, src, s::MtkSpan, lines)
    bytes = src.texts[s.file]
    e = _line_end(bytes, last(s.range))
    ind = _indent(bytes, first(s.range))
    if e + 1 < length(bytes)                       # bytes[e+1] is the newline
        push!(edits, MtkEdit(s.file, e+2:e+1, join((ind * l * "\n" for l in lines))))
    else
        push!(edits, MtkEdit(s.file, length(bytes)+1:length(bytes), join(("\n" * ind * l for l in lines))))
    end
end

"""
    apply_mtk_edits(source, edits) -> Dict{String,String}

The files' texts with the edits applied (only the files that change). A
rename's edit inside another edit's range gives way to it (the other edit's
text has the new name already).
"""
function apply_mtk_edits(src::MtkSource, edits::AbstractVector{MtkEdit})
    out = Dict{String,String}()
    for (f, bytes) in src.texts
        es = [e for e in edits if e.file == f]
        isempty(es) && continue
        hard = [e for e in es if !e.soft]
        keep = [e for e in es if !e.soft || !any(h -> !isempty(h.range) && first(h.range) <= first(e.range) && last(e.range) <= last(h.range), hard)]
        # back to front; at one place, inserts before a replacement there, in their order
        sort!(keep; by = e -> (first(e.range), isempty(e.range) ? 0 : 1), rev = false)
        for e in keep, h in hard
            isempty(e.range) && !isempty(h.range) && first(h.range) < first(e.range) <= last(h.range) &&
                throw(ApiError(409, "two changes of the code overlap in $(basename(f)): save the changes one at a time"))
        end
        for k in 2:length(keep)
            a, b = keep[k-1], keep[k]
            !isempty(a.range) && !isempty(b.range) && first(b.range) <= last(a.range) &&
                throw(ApiError(409, "two changes of the code overlap in $(basename(f)): save the changes one at a time"))
        end
        crlf = occursin("\r\n", String(copy(bytes)))          # a file with Windows line ends keeps them
        buf = IOBuffer()
        pos = 1
        for e in keep
            a = first(e.range)
            write(buf, @view bytes[pos:a-1])
            write(buf, crlf ? replace(e.text, r"(?<!\r)\n" => "\r\n") : e.text)
            pos = isempty(e.range) ? a : last(e.range) + 1
        end
        write(buf, @view bytes[pos:end])
        new = String(take!(buf))
        new == String(copy(bytes)) || (out[f] = new)
    end
    out
end

"""
    mtk_texts(project) -> (Dict{String,String}, Vector{MtkEdit})

The files of an MTK project with its document's changes written in (only the
files that change), checked to parse, and the edits.
"""
function mtk_texts(p::AbstractDict)
    edits, b = mtk_edits(p)
    texts = apply_mtk_edits(b.source, edits)
    for (f, t) in texts
        try
            ex = Meta.parseall(t; filename = f)
            for a in ex.args
                a isa Expr && a.head in (:error, :incomplete) && throw(Meta.ParseError(string(a.args[1])))
            end
        catch e
            throw(ApiError(400, "the changed code of $(basename(f)) doesn't parse: " * sprint(showerror, e)))
        end
    end
    texts, edits
end

# ---------------------------------------------------------------------------
# the code view, saving, checks, runs

"""
    mtk_code(project; edited = false) -> Dict{String,String}

The model's files, for the code view: the main file and its view files, by
path relative to the folder; `edited`: with the document's changes written in.
"""
function mtk_code(p::AbstractDict; edited::Bool = false)
    files = Dict{String,String}(String(f) => read(joinpath(p["path"], f), String) for f in p["mtk"]["files"])
    edited || return files
    texts = try
        first(mtk_texts(p))
    catch e
        e isa ApiError || rethrow()
        return files
    end
    for (f, t) in texts
        files[replace(relpath(f, p["path"]), '\\' => '/')] = t
    end
    files
end

"""
    save_mtk_project!(s::Session, path = nothing; name = nothing, by = "?") -> Dict

Save an MTK project: the document's changes into its files, as text in place
(the rest of each file as it was), and the layout into `<name>.studio.json`.
With `path` another folder ("Save as"): every file of the model, the data
next to it and the original model too, changes written in; the project is
then the one in that folder. The files keep their names (`name` can't
change).
"""
function save_mtk_project!(s::Session, path = nothing; name = nothing, by::AbstractString = "?")
    res = lock(s.lock) do
        p = s.project
        dir = abspath(p["path"])
        to = path === nothing ? dir : abspath(expanduser(String(path)))
        name !== nothing && name != p["name"] &&
            throw(ApiError(409, "a ModelingToolkit model keeps the names of its files: save it into another folder to copy it"))
        texts, _ = mtk_texts(p)
        written = String[]
        if to == dir
            for (f, t) in texts
                write(f, t)
                push!(written, relpath(f, dir))
            end
        else
            main = joinpath(to, relpath(p["mtk"]["file"], dir))
            isfile(main) && throw(ApiError(409, "$(basename(main)) is already in $to: choose another folder"))
            for f in _mtk_folder_files(p)
                dst = joinpath(to, relpath(f, dir))
                mkpath(dirname(dst))
                t = get(texts, abspath(f), nothing)
                t === nothing ? cp(f, dst; force = true) : write(dst, t)
                push!(written, relpath(f, dir))
            end
        end
        q = copy(p)
        q["path"] = to
        if to != dir
            m = copy(p["mtk"])
            m["file"] = joinpath(to, relpath(p["mtk"]["file"], dir))
            src = get(m, "source", nothing)
            m["source"] = src isa AbstractString ? joinpath(to, relpath(src, dir)) : src
            q["mtk"] = m
        end
        q["doc"] = mtk_mark_saved(p["doc"])
        lf = readonly_layout_file(q)
        write(lf, layout_json(saved_layout(q)))
        push!(written, basename(lf))
        q["dirty"] = false
        q["version"] = p["version"] + 1
        s.project = q
        s.saved = length(s.undo)
        (to, q["name"], written, q["version"])
    end
    dir, nm, files, version = res
    emit!(s, "ops", Dict("ops" => Any[], "version" => version, "by" => by,
                         "patch" => Dict("dirty" => false, "path" => dir, "name" => nm)))
    Dict("path" => dir, "name" => nm, "files" => files)
end

# the files of an MTK model's folder that are the model's: its code, the original model, its data
function _mtk_folder_files(p)
    file = p["mtk"]["file"]
    dir = dirname(file)
    files = String[joinpath(p["path"], f) for f in p["mtk"]["files"]]
    src = get(p["mtk"], "source", nothing)
    src isa AbstractString && isfile(src) && push!(files, src)
    for f in readdir(dir)
        x = joinpath(dir, f)
        isfile(x) && !islink(x) && (_isdata(f) || endswith(f, "_data.json")) && push!(files, x)
    end
    unique!(abspath.(files))
end

const _MTK_FUNCTION_MODULES = (Base, Base.Math)

# names an expression reads (not the functions it calls, not its comprehension's indices)
function _mtk_reads!(out, ex, bound = Set{Symbol}())
    if ex isa Symbol
        ex in bound || push!(out, ex)
    elseif ex isa Expr
        if ex.head === :call
            foreach(a -> _mtk_reads!(out, a, bound), ex.args[2:end])
        elseif ex.head in (:comprehension, :generator)
            g = ex.head === :comprehension ? ex.args[1] : ex
            b = copy(bound)
            for it in g.args[2:end]
                it isa Expr && it.head === :(=) && it.args[1] isa Symbol && push!(b, it.args[1])
                it isa Expr && it.head === :(=) && _mtk_reads!(out, it.args[2], bound)
            end
            _mtk_reads!(out, g.args[1], b)
        elseif ex.head === :. && length(ex.args) == 2      # Module.name
            nothing
        elseif ex.head === :kw
            _mtk_reads!(out, ex.args[2], bound)
        else
            foreach(a -> _mtk_reads!(out, a, bound), ex.args)
        end
    end
    out
end

"""
    mtk_check(project) -> Dict

Check an MTK project's expressions as the editor can: each must parse, and
read only names of the model or of its code (`N_A`, `_ticks` …), the time
`t`, comprehension indices (`_i0`), or Julia's and PySD.jl's. ModelingToolkit
reports the rest when the model is built.
"""
function mtk_check(p::AbstractDict)
    diags = Dict{String,Any}()
    glob = Any[]
    known = Set{Symbol}([:t, :pi, :π, :ℯ, :Inf, :NaN])
    for v in p["doc"]["variables"]
        push!(known, Symbol(v["name"]))
    end
    b = try
        mtk_base(p)
    catch e
        push!(glob, Dict("severity" => "error", "source" => "build", "message" => "can't read the model's code: " * sprint(showerror, e)))
        nothing
    end
    b === nothing || union!(known, b.source.defined)
    for v in p["doc"]["variables"]
        ds = Any[]
        fields = v["kind"] == "stock" ? [("rate", get(v, "rate", nothing)), ("initialValue", get(v, "initialValue", nothing))] :
                 v["kind"] in ("lookup", "data") ? Tuple{String,Any}[] :
                 v["kind"] == "parameter" ? [("value", get(v, "value", nothing))] : [("equation", get(v, "equation", nothing))]
        for (field, text) in fields
            text isa AbstractString || continue
            for line in (occursin('\n', text) ? _eq_lines(text) : [String(text)])
                isempty(strip(line)) && continue
                ex = try
                    e = Meta.parse(line; raise = true)
                    e isa Expr && e.head === :incomplete && error(e.args[1])
                    e
                catch err
                    push!(ds, Dict("severity" => "error", "source" => "syntax", "field" => field,
                                   "message" => "can't read the expression: " * (err isa Meta.ParseError ? err.msg : sprint(showerror, err))))
                    continue
                end
                rhs = ex isa Expr && ex.head === :call && ex.args[1] in (:~, :(=>)) ? ex.args[3] : ex
                for n in unique(_mtk_reads!(Symbol[], rhs))
                    n in known || occursin(r"^_i\d+$", String(n)) || any(m -> isdefined(m, n), (_MTK_FUNCTION_MODULES..., PySD)) ||
                        push!(ds, Dict("severity" => "error", "source" => "deps", "field" => field,
                                       "message" => "unknown name `$n`"))
                end
            end
        end
        isempty(ds) || (diags[String(v["id"])] = ds)
    end
    try
        mtk_texts(p)
    catch e
        e isa ApiError || rethrow()
        push!(glob, Dict("severity" => "error", "source" => "build", "message" => e.msg))
    end
    ok = isempty(glob) && isempty(diags)
    Dict{String,Any}("ok" => ok, "diagnostics" => diags, "global" => glob)
end
