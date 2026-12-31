# mtkmodel.jl — models translated by Python PySD's ModelingToolkit backend
# (`translate_to_julia(…; backend = "mtk")`: a `model.jl` that builds a
# ModelingToolkit `System`), edited in its own code (src/mtksource.jl).
# See docs/src/dev/design.md §8 "Read-only models".
#
# An MTK project is a Project (§3.1) with `backend: "mtk"` and
# `mtk: {file, files, source, packages}`. Its document is read from the code,
# parsed and never run: the declarations (`@variables`, `@parameters`,
# `const`), the equations (`D(x) ~ …` for the stocks), the initial values
# (`u0`), the time settings, the dimensions (`_dim_labels`), and the units,
# descriptions and limits written as comments. Expressions are Julia, shown
# as written. A run loads the file into a module of its own, once per
# session and version of the file (mtkcompile can take minutes), and calls
# its `run_model`; that needs ModelingToolkit and the packages the file uses
# in the environment Studio runs in.

"""
    is_mtk(project) -> Bool

Whether `project` is a model of Python PySD's ModelingToolkit backend
(`backend: "mtk"`), read-only.
"""
is_mtk(p::AbstractDict) = get(p, "backend", "julia") == "mtk"

"""
    is_readonly(project) -> Bool

Whether `project` is opened read-only: a Python PySD model. Only its layout,
lenses and stories change.
"""
is_readonly(p::AbstractDict) = is_python(p)

"""
    is_translated(project) -> Bool

Whether `project` is a model in the code of one of Python PySD's other
backends (Python, ModelingToolkit), not a PySD.jl project: it converts to
PySD.jl, and doesn't export to XMILE.
"""
is_translated(p::AbstractDict) = is_python(p) || is_mtk(p)

"""
    is_mtk_file(path) -> Bool

Whether `path` is a `.jl` file written by Python PySD's ModelingToolkit
backend: it builds a `System` of `eqs` and calls `mtkcompile`.
"""
function is_mtk_file(path::AbstractString)
    (isfile(path) && lowercase(splitext(path)[2]) == ".jl") || return false
    text = read(path, String)
    occursin(r"@named\s+sys\s*=\s*System\(eqs", text) && occursin("mtkcompile(", text)
end

"""
    MtkModelError(msg)

Reading or running a ModelingToolkit model failed (a package missing, or the
model's own code failed).
"""
struct MtkModelError <: Exception
    msg::String
end
Base.showerror(io::IO, e::MtkModelError) = print(io, "MtkModelError: ", e.msg)

# names of the generated code that are not the model's variables
const _MTK_CONTROLS = ("initial_time", "final_time", "time_step", "saveper")
_mtk_internal(n::AbstractString) = startswith(n, '_') || startswith(n, "N_") || n in _MTK_CONTROLS ||
    n in ("t", "D", "eqs", "sys", "u0", "u0_map", "u0_full", "prob", "tspan")

# the files of the model: the main one, then the view files it includes
function _mtk_files(file::AbstractString)
    files = [abspath(file)]
    for m in eachmatch(r"^\s*include\(\"([^\"]+)\"\)"m, read(file, String))
        f = joinpath(dirname(abspath(file)), m[1])
        isfile(f) && push!(files, f)
    end
    files
end

# the packages the model loads (`using A, B`)
function _mtk_packages(text::AbstractString)
    m = match(r"^using\s+([^\n]+)$"m, text)
    m === nothing ? String[] : String[strip(x) for x in split(m[1], ',') if !isempty(strip(x))]
end

# x(t) → :x; x(t)[1:N_A, 1:N_B] → (:x, [:N_A, :N_B])
function _mtk_decl(ex)
    if ex isa Expr && ex.head === :ref && ex.args[1] isa Expr && ex.args[1].head === :call
        name, _ = _mtk_decl(ex.args[1])
        return name, Symbol[_mtk_range_size(r) for r in ex.args[2:end]]
    elseif ex isa Expr && ex.head === :call && length(ex.args) == 2 && ex.args[2] === :t && ex.args[1] isa Symbol
        return ex.args[1], Symbol[]
    end
    return nothing, Symbol[]
end
_mtk_range_size(r) = r isa Expr && r.head === :call && r.args[1] === :(:) && r.args[end] isa Symbol ?
    r.args[end] : Symbol("?")

# x = v and x[1:N] = v of @parameters
function _mtk_param(ex)
    ex isa Expr && ex.head === :(=) || return nothing, Symbol[], nothing
    lhs = ex.args[1]
    lhs isa Symbol && return lhs, Symbol[], ex.args[2]
    if lhs isa Expr && lhs.head === :ref && lhs.args[1] isa Symbol
        return lhs.args[1], Symbol[_mtk_range_size(r) for r in lhs.args[2:end]], ex.args[2]
    end
    return nothing, Symbol[], nothing
end

# the variable an equation's left-hand side defines, and whether it is a stock's D(x)
function _mtk_lhs(lhs)
    if lhs isa Expr && lhs.head === :call && lhs.args[1] === :D
        name, _ = _mtk_lhs(lhs.args[2])
        return name, true
    elseif lhs isa Symbol
        return lhs, false
    elseif lhs isa Expr && lhs.head === :ref && lhs.args[1] isa Symbol
        return lhs.args[1], false
    end
    return nothing, false
end

# the equations of `eqs = Equation[…]` (and `<view>_eqs = Equation[…]`): (lhs, rhs, text)
function _mtk_equations!(out, ex, file)
    if ex isa Expr && ex.head === :(=) && ex.args[1] isa Symbol && endswith(String(ex.args[1]), "eqs") &&
       ex.args[2] isa Expr && ex.args[2].head === :ref && ex.args[2].args[1] === :Equation
        for item in ex.args[2].args[2:end]
            if item isa Expr && item.head === :call && item.args[1] === :~
                push!(out, (item.args[2], item.args[3], nothing, file))
            elseif item isa Expr && item.head === :... && item.args[1] isa Expr && item.args[1].head === :comprehension
                gen = item.args[1].args[1]
                eq = gen.args[1]
                (eq isa Expr && eq.head === :call && eq.args[1] === :~) || continue
                loops = join((string(a.args[1], " in ", a.args[2]) for a in gen.args[2:end]
                              if a isa Expr && a.head === :(=)), ", ")
                push!(out, (eq.args[2], eq.args[3], loops, file))
            end
        end
    end
    out
end

# the symbols an expression uses
_mtk_symbols!(out, s::Symbol) = push!(out, s)
_mtk_symbols!(out, ex::Expr) = (foreach(a -> _mtk_symbols!(out, a), ex.head === :call ? ex.args[2:end] : ex.args); out)
_mtk_symbols!(out, _) = out

# a + b - c → ([:a, :b], [:c]); nothing when the rate isn't plain names added and subtracted
function _mtk_terms(ex)
    ins, outs = Symbol[], Symbol[]
    function walk(e, sign)
        if e isa Symbol
            push!(sign > 0 ? ins : outs, e)
            return true
        elseif e isa Expr && e.head === :call && e.args[1] === :+
            return all(a -> walk(a, sign), e.args[2:end])
        elseif e isa Expr && e.head === :call && e.args[1] === :- && length(e.args) == 3
            return walk(e.args[2], sign) && walk(e.args[3], -sign)
        elseif e isa Expr && e.head === :call && e.args[1] === :- && length(e.args) == 2
            return walk(e.args[2], -sign)
        end
        return false
    end
    walk(ex, 1) ? (ins, outs) : nothing
end

# an expression as text, without the parser's #= file:line =# of its macro calls (@__DIR__)
_mtk_string(ex) = replace(string(Base.remove_linenums!(deepcopy(ex))), r"#=[^=]*=#\s*" => "")

# comments the translation writes: "# units: U | description" above a
# variable's equations or declaration, "#= limits: [a, b] =#" after it
function _mtk_comments(texts)
    units, descr, limits = Dict{String,String}(), Dict{String,String}(), Dict{String,Any}()
    for text in texts
        pending = nothing
        in_eqs = false
        for line in eachline(IOBuffer(text))
            s = strip(line)
            occursin(r"^\w*eqs\s*=\s*Equation\[", s) && (in_eqs = true; continue)
            in_eqs && s == "]" && (in_eqs = false; continue)
            if startswith(s, "#") && !startswith(s, "#=")
                c = rstrip(strip(s[2:end]), ',')
                (startswith(c, "units:") || in_eqs) && (pending = c)
                continue
            end
            m = match(r"^(?:@variables|@parameters|const)\s+([A-Za-z]\w*)|^\[?(?:D\()?([A-Za-z]\w*)\s*(?:\[[^\]]*\])?\)?\s*~", s)
            name = m === nothing ? nothing : String(something(m[1], m[2]))
            if name !== nothing
                if pending !== nothing && !haskey(units, name) && !haskey(descr, name)
                    u = match(r"^units:\s*([^|]*?)\s*(?:\|\s*(.*))?$", pending)
                    if u === nothing
                        descr[name] = pending
                    else
                        isempty(u[1]) || (units[name] = u[1])
                        u[2] === nothing || isempty(u[2]) || (descr[name] = u[2])
                    end
                end
                l = match(r"#=\s*limits:\s*\[([^\],]*),\s*([^\]]*)\]\s*=#", s)
                if l !== nothing && !haskey(limits, name)
                    num(x) = (v = tryparse(Float64, strip(x)); v === nothing || !isfinite(v) ? nothing : v)
                    limits[name] = Any[num(l[1]), num(l[2])]
                end
            end
            pending = nothing
        end
    end
    units, descr, limits
end

_mtk_pretty(s) = (t = replace(String(s), '_' => ' '); isempty(t) ? t : uppercase(t[1:1]) * t[2:end])

"""
    read_mtk_project(file) -> Dict

Open a model of Python PySD's ModelingToolkit backend (`model.jl`),
read-only: the Project (docs/src/dev/design.md §3.1) with `backend = "mtk"`,
read from the code without running it. The layout comes from
`<name>.studio.json` next to the file, else from the original model's
diagram when the `.mdl`/XMILE file is next to it, else none.

```julia
p = read_mtk_project("teacup.jl")
p["backend"]                         # "mtk"
p["mtk"]["source"]                   # "…/teacup.mdl" when it is there, else nothing
```
"""
function read_mtk_project(file::AbstractString)
    isfile(file) || throw(ArgumentError("no such file: $file"))
    is_mtk_file(file) || throw(ArgumentError("$(basename(file)) is not a model of PySD's ModelingToolkit backend"))
    file = abspath(file)
    files = _mtk_files(file)
    texts = [read(f, String) for f in files]
    stem = splitext(basename(file))[1]
    name = replace(stem, r"[^\p{L}\p{N}_]" => "_")
    (isempty(name) || isdigit(first(name))) && (name = "_" * name)

    sizes = Dict{Symbol,Int}()
    labels = Dict{String,Vector{String}}()
    stocks, auxs, params, consts = Dict{Symbol,Vector{Symbol}}(), Dict{Symbol,Vector{Symbol}}(),
                                   Dict{Symbol,Tuple{Vector{Symbol},Any}}(), Dict{Symbol,Any}()
    order = Symbol[]
    lookups = Dict{Symbol,String}()
    lookup_lines = Dict{Symbol,String}()
    controls = Dict{String,Any}()
    u0 = Dict{Symbol,Vector{String}}()
    eqs = Any[]
    for (k, (f, text)) in enumerate(zip(files, texts))
        for ex in Meta.parseall(text; filename = f).args
            ex isa LineNumberNode && continue
            _mtk_equations!(eqs, ex, f)
            if ex isa Expr && ex.head === :const && ex.args[1] isa Expr && ex.args[1].head === :(=)
                n, v = ex.args[1].args
                n isa Symbol || continue
                if startswith(String(n), "N_") && v isa Integer
                    sizes[n] = v
                elseif n === :_dim_labels && v isa Expr && v.head === :call && v.args[1] === :Dict
                    for p in v.args[2:end]
                        (p isa Expr && p.head === :call && p.args[1] === :(=>) && p.args[2] isa String) || continue
                        p.args[3] isa Expr && (labels[p.args[2]] = String[string(x) for x in p.args[3].args])
                    end
                elseif !_mtk_internal(String(n))
                    consts[n] = v
                    push!(order, n)
                end
            elseif ex isa Expr && ex.head === :macrocall && ex.args[1] === Symbol("@variables")
                decls = [a for a in ex.args[2:end] if !(a isa LineNumberNode)]
                stock = any(a -> a isa Expr && a.head === :vect, decls)
                for a in decls
                    n, ds = _mtk_decl(a)
                    (n === nothing || _mtk_internal(String(n))) && continue
                    (stock ? stocks : auxs)[n] = ds
                    push!(order, n)
                end
            elseif ex isa Expr && ex.head === :macrocall && ex.args[1] === Symbol("@parameters")
                for a in ex.args[2:end]
                    n, ds, v = _mtk_param(a)
                    (n === nothing || _mtk_internal(String(n))) && continue
                    params[n] = (ds, v)
                    push!(order, n)
                end
            elseif ex isa Expr && ex.head === :macrocall && ex.args[1] === Symbol("@register_symbolic")
                call = ex.args[end]
                call isa Expr && call.head === :call && call.args[1] isa Symbol && !_mtk_internal(String(call.args[1])) &&
                    (lookups[call.args[1]] = "")
            elseif ex isa Expr && ex.head === :(=) && ex.args[1] isa Symbol && String(ex.args[1]) in _MTK_CONTROLS
                controls[String(ex.args[1])] = ex.args[2]
            elseif ex isa Expr && ex.head === :(=) && ex.args[1] === :u0 && ex.args[2] isa Expr && ex.args[2].head === :vect
                for p in ex.args[2].args
                    (p isa Expr && p.head === :call && p.args[1] === :(=>)) || continue
                    n, _ = _mtk_lhs(p.args[2])
                    n === nothing && continue
                    lhs = p.args[2] isa Symbol ? "" : _mtk_string(p.args[2]) * " => "
                    push!(get!(u0, n, String[]), lhs * _mtk_string(p.args[3]))
                end
            end
        end
    end
    # the lines that define the lookups (their tables are in the code)
    for text in texts, line in eachline(IOBuffer(text))
        m = match(r"^(?:const\s+)?([A-Za-z]\w*)(?:_itp|_fns)?\s*(?:\(|=)", line)
        m === nothing && continue
        for n in keys(lookups)
            startswith(line, String(n)) || startswith(line, "const " * String(n)) || continue
            lookup_lines[n] = get(lookup_lines, n, "") * (haskey(lookup_lines, n) ? "\n" : "") * strip(line)
        end
    end

    # dimensions: N_X → the range of _dim_labels whose name gives N_X
    nname(k) = Symbol("N_" * uppercase(replace(lowercase(k), r"[^a-z0-9]" => "_")))
    dimof = Dict{Symbol,String}()
    dims = Any[]
    for k in sort!(collect(keys(labels)))
        id = _py_ident(k)
        d = Dict{String,Any}("name" => id, "elements" => Any[labels[k]...])
        k == id || (d["description"] = k)
        push!(dims, d)
        dimof[nname(k)] = id
    end
    for (n, size) in sizes          # a size without labels: numbered elements
        haskey(dimof, n) && continue
        id = lowercase(String(n)[3:end])
        push!(dims, Dict{String,Any}("name" => id, "elements" => Any[string.(1:size)...]))
        dimof[n] = id
    end
    infer_subranges!(dims)
    dimnames(ds) = Any[get(dimof, d, String(d)) for d in ds]

    # equations by variable, in the files' order
    byvar = Dict{Symbol,Vector{Any}}()
    for e in eqs
        n, _ = _mtk_lhs(e[1])
        n === nothing && continue
        push!(get!(byvar, n, Any[]), e)
    end

    # components: the main file's, and one per view file
    rel(f) = replace(relpath(f, dirname(file)), '\\' => '/')      # the same on Windows
    comps = Any[]
    compof = Dict{String,String}()
    mainid = name * "_view"
    push!(comps, Dict{String,Any}("id" => mainid, "name" => nothing, "title" => stem,
                                  "metadata" => Dict{String,Any}(), "file" => basename(file)))
    compof[file] = mainid
    taken = Set([mainid])
    for f in files[2:end]
        parts = split(rel(f), '/')
        p = [splitext(x)[1] for x in parts[2:end]]
        id = join(p, "_") * "_view"
        while id in taken
            id *= "_"
        end
        push!(taken, id)
        c = Dict{String,Any}("id" => id, "name" => nothing, "title" => _mtk_pretty(p[end]),
                             "metadata" => Dict{String,Any}(), "file" => rel(f))
        length(p) > 1 && (c["group"] = join(_mtk_pretty.(p[1:end-1]), '/'))
        push!(comps, c)
        compof[f] = id
    end

    units, descr, limits = _mtk_comments(texts)
    known = Set(order)
    vars = Any[]
    comp_of_var = Dict{Symbol,String}()
    for (n, es) in byvar
        comp_of_var[n] = compof[es[1][4]]
    end
    # a parameter or constant goes with the first view that uses it
    for (n, es) in byvar, e in es, s in _mtk_symbols!(Symbol[], e[2])
        s in known && !haskey(comp_of_var, s) && (comp_of_var[s] = comp_of_var[n])
    end
    eqtext(es) = length(es) == 1 && es[1][3] === nothing ? _mtk_string(es[1][2]) :
        length(es) == 1 ? _mtk_string(es[1][2]) :
        join((string(_mtk_string(e[1]), " ~ ", _mtk_string(e[2])) for e in es), '\n')
    deps_of(exprs) = Any[String(s) for s in unique(reduce(vcat, (_mtk_symbols!(Symbol[], x) for x in exprs); init = Symbol[]))
                         if (s in known || haskey(lookups, s))]
    for n in unique(order)
        id = String(n)
        v = Dict{String,Any}("id" => id, "name" => id, "component" => get(comp_of_var, n, mainid),
                             "unit" => get(units, id, ""), "title" => _mtk_pretty(id),
                             "extra" => Dict{String,Any}("mtk" => Dict{String,Any}("name" => id)))
        haskey(descr, id) && (v["description"] = descr[id])
        lim = get(limits, id, nothing)
        lim !== nothing && any(!isnothing, lim) && (v["limits"] = lim)
        es = get(byvar, n, Any[])
        if haskey(stocks, n)
            v["kind"] = "stock"
            v["dims"] = dimnames(stocks[n])
            v["initialValue"] = join(get(u0, n, ["0.0"]), '\n')
            rates = [e for e in es if e[1] isa Expr && e[1].head === :call && e[1].args[1] === :D]
            v["rate"] = eqtext(rates)
            terms = length(rates) == 1 ? _mtk_terms(rates[1][2]) : nothing
            v["_terms"] = terms
            v["deps"] = deps_of([e[2] for e in rates])
        elseif haskey(auxs, n)
            v["kind"] = "auxiliary"
            v["dims"] = dimnames(auxs[n])
            v["equation"] = isempty(es) ? "" : eqtext(es)
            v["deps"] = deps_of([e[2] for e in es])
        elseif haskey(params, n)
            ds, val = params[n]
            v["kind"] = "parameter"
            v["dims"] = dimnames(ds)
            v["value"] = val === nothing ? "" : _mtk_string(val)
            v["deps"] = Any[]
        else
            v["kind"] = "parameter"
            v["dims"] = Any[]
            v["value"] = _mtk_string(consts[n])
            v["extra"]["mtk"]["constant"] = true
            v["deps"] = deps_of([consts[n]])
        end
        push!(vars, v)
    end
    for (n, _) in lookups
        String(n) in (v["id"] for v in vars) && continue
        push!(vars, Dict{String,Any}("id" => String(n), "name" => String(n), "component" => get(comp_of_var, n, mainid),
                                     "kind" => "lookup", "dims" => Any[], "unit" => get(units, String(n), ""),
                                     "title" => _mtk_pretty(n), "value" => get(lookup_lines, n, ""), "deps" => Any[],
                                     "extra" => Dict{String,Any}("mtk" => Dict{String,Any}("name" => String(n)))))
    end
    # flows: the plain +/- terms of a stock's rate that are auxiliaries of its component
    byid = Dict(v["id"] => v for v in vars)
    for v in vars
        terms = pop!(v, "_terms", nothing)
        terms === nothing && continue
        ins, outs = String.(terms[1]), String.(terms[2])
        all_ = [ins; outs]
        ok = !isempty(all_) && allunique(all_) && all(all_) do f
            w = get(byid, f, nothing)
            w !== nothing && w["component"] == v["component"] && w["kind"] in ("auxiliary", "flow")
        end
        ok || continue
        v["inflows"], v["outflows"] = Any[ins...], Any[outs...]
        delete!(v, "rate")
        foreach(f -> byid[f]["kind"] = "flow", all_)
    end
    corder = Dict(c["id"] => k for (k, c) in enumerate(comps))
    sort!(vars; by = v -> (corder[v["component"]], v["name"]))
    filter!(c -> c["id"] == mainid || any(v -> v["component"] == c["id"], vars), comps)

    num(x, default) = x isa Real ? x : x === nothing ? default : _mtk_string(x)
    dt = num(get(controls, "time_step", nothing), 1)
    saveat = num(get(controls, "saveper", nothing), dt)
    saveat == "time_step" && (saveat = dt)
    doc = Dict{String,Any}(
        "time" => Dict{String,Any}("start" => num(get(controls, "initial_time", nothing), 0),
                                   "stop" => num(get(controls, "final_time", nothing), 10),
                                   "dt" => dt, "saveat" => saveat, "unit" => ""),
        "numerics" => "julia", "dimensions" => dims, "units" => Any[], "inputs" => Any[],
        "components" => comps, "variables" => vars, "code" => Any[])
    source = python_source(file)
    project = Dict{String,Any}("format" => "pysdstudio/1", "name" => name, "path" => dirname(file),
                               "doc" => doc, "layout" => empty_layout(), "version" => 0, "dirty" => false,
                               "backend" => "mtk",
                               "mtk" => Dict{String,Any}("file" => file, "files" => Any[rel.(files)...],
                                                         "source" => source,
                                                         "packages" => Any[_mtk_packages(texts[1])...]))
    lf = readonly_layout_file(project)
    if isfile(lf)
        project["layout"] = read_layout(lf)
        apply_subrange_choices!(doc["dimensions"], pop!(project["layout"], "subranges", nothing))
    elseif source !== nothing
        try
            project["layout"] = layout_from_source(source, project; names_tsv = nothing)
        catch e
            @debug "no layout from $source" exception = e
        end
    end
    project
end

# ---------------------------------------------------------------------------
# runs

# loaded models: file → (stamp of its files, module)
const _MTK_LOADED = Dict{String,Tuple{Any,Module}}()
const _MTK_LOCK = ReentrantLock()

_mtk_stamp(p) = [(f, mtime(joinpath(p["path"], f))) for f in p["mtk"]["files"]]

# the model loaded into a module of its own: once per version of its files, or of
# their text with the open document's changes written in (`texts`: file → text)
function _mtk_module(p::AbstractDict, texts::AbstractDict = Dict{String,String}())
    file = p["mtk"]["file"]
    lock(_MTK_LOCK) do
        stamp = isempty(texts) ? _mtk_stamp(p) : Any[sort!([(f, hash(t)) for (f, t) in texts])..., _mtk_stamp(p)...]
        got = get(_MTK_LOADED, file, nothing)
        got !== nothing && got[1] == stamp && return got[2]
        missing = [pkg for pkg in p["mtk"]["packages"] if Base.find_package(String(pkg)) === nothing]
        isempty(missing) || throw(MtkModelError(
            "running a ModelingToolkit model needs the packages it uses in the environment Studio runs in: add " *
            join(missing, ", ") * " (pkg> add " * join(missing, " ") * ")"))
        m = Module(Symbol("MtkModel_", splitext(basename(file))[1]))
        # a view file `include`d: its changed text when there is one (paths relative to the main file's folder)
        dir = dirname(file)
        load = (f -> (g = isabspath(f) ? f : joinpath(dir, f);
                      haskey(texts, abspath(g)) ? include_string(m, texts[abspath(g)], abspath(g)) : Base.include(m, g)))
        Core.eval(m, :(include(f) = $load(f)))
        try
            haskey(texts, abspath(file)) ? include_string(m, texts[abspath(file)], abspath(file)) : Base.include(m, file)
        catch e
            e isa LoadError && (e = e.error)
            throw(MtkModelError("the model couldn't be loaded: " * sprint(showerror, e)))
        end
        _MTK_LOADED[file] = (stamp, m)
        m
    end
end

"""
    run_mtk(project, params = Dict(), time = Dict()) -> PyResults

Run a ModelingToolkit model with its own `run_model`: loaded once per
session and version of its files. `params`: parameter id → number or numbers
(an array's elements in the order of its element labels); `time`: `stop` and
`dt` (the steps of `run_model`) and `saveat`.
"""
function run_mtk(p::AbstractDict, params::AbstractDict = Dict{String,Any}(),
                 time::AbstractDict = Dict{String,Any}())
    # unsaved changes: only parameters' values → the saved model, those values for the run; else the changed code
    texts, edits = mtk_texts(p)
    if !isempty(edits) && all(e -> e.param !== nothing && tryparse(Float64, e.param[2]) !== nothing, edits)
        params = merge(Dict{String,Any}(e.param[1] => parse(Float64, e.param[2]) for e in edits), params)
        texts = Dict{String,String}()
    end
    m = _mtk_module(p, texts)
    doc = p["doc"]
    byid = Dict(String(v["id"]) => v for v in doc["variables"])
    for (k, _) in params
        get(get(byid[k], "extra", Dict()), "mtk", Dict()) |> x -> get(x, "constant", false) &&
            throw(MtkModelError("`$k` is a constant of the generated code, not a parameter: it can't be changed for a run"))
    end
    kw = Pair{Symbol,Any}[]
    tm = doc["time"]
    if haskey(time, "stop") || haskey(time, "start")
        start = get(time, "start", tm["start"])
        stop = get(time, "stop", tm["stop"])
        (start isa Real && stop isa Real) || throw(MtkModelError("time: the start and stop must be numbers"))
        push!(kw, :tspan => (Float64(start), Float64(stop)))
    end
    haskey(time, "dt") && push!(kw, :dt => Float64(time["dt"]))
    sol = Base.invokelatest() do
        prob0 = getglobal(m, :prob)
        try
            if !isempty(params)
                ps = Pair{Any,Any}[]
                for (k, v) in params
                    sym = getglobal(m, Symbol(k))
                    push!(ps, sym => (v isa Real ? Float64(v) : _runs_unflat(Float64.(v), size(sym))))
                end
                setglobal!(m, :prob, Base.invokelatest(getglobal(m, :remake), prob0; p = ps))
            end
            Base.invokelatest(getglobal(m, :run_model); kw...)
        catch e
            throw(MtkModelError("the run failed: " * sprint(showerror, e)))
        finally
            setglobal!(m, :prob, prob0)
        end
    end
    # (in the newest world: the model's names were defined after this call began, when it loaded the model)
    Base.invokelatest(mtk_results, p, m, sol)
end

"""
    mtk_results(project, module, sol) -> PyResults

The values of the model's variables in a solution: from the solution for
its unknowns and observed variables, the value itself for a constant of the
code. Lookups have no values over time.
"""
function mtk_results(p::AbstractDict, m::Module, sol)
    ts = Float64.(sol.t)
    dimlabels = Dict(String(d["name"]) => String.(d["elements"]) for d in p["doc"]["dimensions"])
    r = PyResults(ts, String[], Dict(), Dict(), Dict())
    for v in p["doc"]["variables"]
        v["kind"] == "lookup" && continue
        id = String(v["id"])
        isdefined(m, Symbol(id)) || continue
        x = getglobal(m, Symbol(id))
        ds = String.(v["dims"])
        if isempty(ds) && x isa AbstractArray{<:Real}
            # a constant array of the code (no declared dimensions): its elements by index
            push!(r.ids, id)
            r.dims[id] = String[]
            r.elements[id] = vec([join(Tuple(c), ',') for c in CartesianIndices(x)])
            r.values[id] = vec([fill(Float64(x[c]), length(ts)) for c in CartesianIndices(x)])
            continue
        end
        sizes = [length(get(dimlabels, d, String[])) for d in ds]
        cells = isempty(ds) ? [()] : vec([reverse(Tuple(c)) for c in CartesianIndices(Tuple(reverse(sizes)))])
        els = String[]
        vals = Vector{Float64}[]
        for c in cells
            series = try
                target = isempty(c) ? x : x[c...]
                # a number of the code (not a ModelingToolkit variable: those are `Real`s too)
                target isa Union{AbstractFloat,Integer} ? fill(Float64(target), length(ts)) : Float64.(sol[target])
            catch
                fill(NaN, length(ts))
            end
            push!(els, join((dimlabels[ds[k]][c[k]] for k in eachindex(c)), ','))
            push!(vals, series)
        end
        push!(r.ids, id)
        r.dims[id] = ds
        r.elements[id] = els
        r.values[id] = vals
    end
    r
end
