# sketch.jl — the layout of an imported model, from its source's diagram
# (MDL sketch, XMILE views). See docs/design.md §2 "Import" and §3.3.
#
# Coordinate conventions of the layout this file builds:
#   - `nodes[id].x, y` are the CENTRE of the node (MDL and XMILE store
#     centres too); `w, h` (stocks only) are the full width and height.
#   - a flow's node sits on its valve; `labelPos` says where its name goes.
#   - `regions[key].x, y` are the TOP-LEFT corner of the region, `w, h` its size.
#   - `flows[id].points` is the pipe, from the source end to the sink end;
#     an end attached to a stock is clipped to the stock's box.
#   - `links["from->to"].bend` ∈ [-1, 1]: 0 = straight; positive = the arc
#     bulges to the LEFT of the from→to direction as seen on screen (y down);
#     |bend| = 1 is a half circle (bend = sagitta / half the chord).
#   - every view of the source becomes one region; the views are laid out in a
#     grid, left to right, wrapping, in the order the source lists them.

using XML: XML

# ---------------------------------------------------------------------------
# Intermediate form, shared by the MDL and XMILE readers: names as written
# in the source, coordinates of the source's view.

const Pt = Tuple{Float64,Float64}

"""One end of a flow's pipe in a source view."""
Base.@kwdef struct FlowEnd
    kind::Symbol                     # :stock, :cloud or :unknown (XMILE: decided by the document)
    stock::String = ""               # raw name of the stock, kind == :stock
    pt::Pt                           # where the end is (stock centre, cloud centre, pipe end)
    path::Vector{Pt} = Pt[]          # bend points from the valve towards this end
    head::Union{Nothing,Bool} = nothing   # arrow head drawn at this end (= sink), if known
    box::Union{Nothing,NTuple{2,Float64}} = nothing  # (w, h) of a stock to clip to
end

"""A flow (pipe + valve) in a source view."""
struct RawFlow
    name::String                     # raw name of the flow variable
    valve::Union{Nothing,Pt}
    ends::Vector{FlowEnd}            # two ends, unordered (MDL) or source, sink (XMILE)
end

"""A variable drawn in a source view."""
Base.@kwdef struct RawNode
    name::String
    x::Float64
    y::Float64
    w::Union{Nothing,Float64} = nothing
    h::Union{Nothing,Float64} = nothing
    labelPos::Union{Nothing,String} = nothing
end

"""One view of the source's diagram."""
Base.@kwdef struct RawView
    name::String
    nodes::Vector{RawNode} = RawNode[]
    flows::Vector{RawFlow} = RawFlow[]
    links::Vector{Tuple{String,String,Float64}} = Tuple{String,String,Float64}[]  # from, to, bend
end

# ---------------------------------------------------------------------------
# MDL sketch

"""
    split_sketch_fields(line) -> Vector{String}

Split a MDL sketch record at commas, keeping quoted names (which may hold
commas) in one field, quotes removed.
"""
function split_sketch_fields(line::AbstractString)
    fields = String[]
    buf = IOBuffer()
    inq = false
    prev = '\0'
    for c in line
        if c == '"' && prev != '\\'
            inq = !inq
        elseif c == ',' && !inq
            push!(fields, String(take!(buf)))
        else
            print(buf, c)
        end
        prev = c
    end
    push!(fields, String(take!(buf)))
    fields
end

_num(s) = something(tryparse(Float64, strip(s)), 0.0)
_int(s) = something(tryparse(Int, strip(s)), 0)

"""
    mdl_sketch_text(mdl_text) -> String

The sketch part of an .mdl model: what follows `\\\\\\---///` up to the
last `///---\\\\\\` (the settings after it are not part of the diagram).
"""
function mdl_sketch_text(text::AbstractString)
    i = findfirst("\\\\\\---///", text)
    i === nothing && return ""
    rest = text[first(i):end]
    j = findlast("///---\\\\\\", rest)
    j === nothing ? rest : rest[1:prevind(rest, first(j))]
end

"""
    parse_mdl_sketch(mdl_text) -> Vector{RawView}

Read the views of an .mdl model's sketch. Records used:

- `*name`: a new view;
- `10,id,name,x,y,w,h,shape,bits,…`: a variable at centre (x, y), half sizes
  (w, h); `shape & 3 == 3` and not attached to a valve is a stock box; an even
  `bits` field marks a shadow (ghost) copy, which is dropped;
- `11,id,…,x,y,…`: a valve; its flow variable is the next record (`10`, with
  shape bit 32, "attached to valve");
- `12,id,48,x,y,…`: a cloud (other `12` records are comments, ignored);
- `1,id,from,to,shape,…,n|(x,y)|…`: an arrow; one touching a valve and a stock
  or cloud with a non zero thickness field is a flow pipe (shape 100 = no head,
  i.e. the source end), the others are information links (their point gives
  the curvature).
"""
function parse_mdl_sketch(text::AbstractString)
    views = RawView[]
    # per view: id → record
    cur = nothing
    recs = Dict{Int,Vector{String}}()
    order = Int[]
    arrows = Vector{Vector{String}}()
    function finish!()
        cur === nothing && return
        push!(views, _mdl_view(cur, recs, order, arrows))
        empty!(recs); empty!(order); empty!(arrows)
    end
    for raw in eachsplit(mdl_sketch_text(text), '\n')
        line = rstrip(raw, ['\r', ' ', '\t'])
        isempty(line) && continue
        if startswith(line, '*')
            finish!()
            cur = strip(line[2:end])
        elseif cur === nothing || startswith(line, '$') || startswith(line, "\\\\\\") ||
               startswith(line, 'V')
            continue
        else
            f = split_sketch_fields(line)
            length(f) < 4 && continue
            code = _int(f[1])
            if code in (10, 11, 12)
                id = _int(f[2])
                recs[id] = f
                push!(order, id)
            elseif code == 1
                push!(arrows, f)
            end
        end
    end
    finish!()
    views
end

# the (x, y) points listed at the end of an arrow record: `n|(x,y)|(x,y)|`
function _arrow_points(f::Vector{String})
    s = join(f, ",")
    pts = Pt[]
    for m in eachmatch(r"\((-?[\d.]+),(-?[\d.]+)\)", s)
        push!(pts, (parse(Float64, m[1]), parse(Float64, m[2])))
    end
    pts
end

_isvar(r) = r !== nothing && _int(r[1]) == 10 && length(r) >= 9
_isvalve(r) = r !== nothing && _int(r[1]) == 11
_iscloud(r) = r !== nothing && _int(r[1]) == 12 && strip(r[3]) == "48"
_shape(r) = _int(r[8])
_isshadow(r) = iseven(_int(r[9]))
_onvalve(r) = _shape(r) & 32 != 0
_isstock(r) = _isvar(r) && !_onvalve(r) && _shape(r) & 3 == 3 && !_isshadow(r)
_pt(r) = (_num(r[4]), _num(r[5]))
_vname(r) = strip(replace(r[3], "\\n" => " ", '\n' => ' '))

function _mdl_view(name, recs, order, arrows)
    # valve id → flow variable record id
    valve_flow = Dict{Int,Int}()
    for id in order
        r = recs[id]
        _isvalve(r) || continue
        nxt = get(recs, id + 1, nothing)
        if _isvar(nxt) && _onvalve(nxt)
            valve_flow[id] = id + 1
        else   # fall back: the nearest variable attached to a valve
            best, bd = 0, Inf
            for (j, q) in recs
                (_isvar(q) && _onvalve(q)) || continue
                d = hypot((_pt(q) .- _pt(r))...)
                d < bd && ((best, bd) = (j, d))
            end
            best != 0 && (valve_flow[id] = best)
        end
    end
    flow_valve = Dict(v => k for (k, v) in valve_flow)

    nodes = RawNode[]
    for id in order
        r = recs[id]
        (_isvar(r) && !_isshadow(r)) || continue
        nm = _vname(r)
        isempty(nm) && continue
        if haskey(flow_valve, id)
            v = _pt(recs[flow_valve[id]])
            dx, dy = _pt(r) .- v
            lp = abs(dy) >= abs(dx) ? (dy >= 0 ? "bottom" : "top") : (dx >= 0 ? "right" : "left")
            push!(nodes, RawNode(; name = nm, x = v[1], y = v[2], labelPos = lp))
        elseif _isstock(r)
            push!(nodes, RawNode(; name = nm, x = _num(r[4]), y = _num(r[5]),
                                 w = 2_num(r[6]), h = 2_num(r[7])))
        else
            push!(nodes, RawNode(; name = nm, x = _num(r[4]), y = _num(r[5])))
        end
    end

    # pipes and links
    pipes = Dict{Int,Vector{FlowEnd}}()   # valve id → ends
    links = Tuple{String,String,Float64}[]
    for f in arrows
        length(f) < 8 && continue
        from, to = _int(f[3]), _int(f[4])
        rf, rt = get(recs, from, nothing), get(recs, to, nothing)
        (rf === nothing || rt === nothing) && continue
        pts = _arrow_points(f)
        ispipe(a, b) = _isvalve(a) && (_isvar(b) && !_onvalve(b) || _iscloud(b))
        if _int(f[8]) != 0 && (ispipe(rf, rt) || ispipe(rt, rf))
            valve, other = _isvalve(rf) ? (from, rt) : (to, rf)
            # the points run from the arrow's origin to its end; we want valve → end
            path = _isvalve(rf) ? pts : reverse(pts)
            head = _int(f[5]) == 100 ? false : true
            _isvalve(rf) || (head = !head)    # the head is drawn at the arrow's end
            vpt = _pt(recs[valve])
            # drop the single "anchor" point an MDL sketch has on straight pipes
            path = [p for p in path if !_collinear(vpt, p, _pt(other))]
            e = _iscloud(other) ? FlowEnd(; kind = :cloud, pt = _pt(other), path, head) :
                FlowEnd(; kind = :stock, stock = _vname(other), pt = _pt(other), path, head,
                        box = _shape(other) & 3 == 3 ? (2_num(other[6]), 2_num(other[7])) : nothing)
            push!(get!(pipes, valve, FlowEnd[]), e)
        else
            a = _isvalve(rf) ? get(recs, get(valve_flow, from, 0), nothing) : rf
            b = _isvalve(rt) ? get(recs, get(valve_flow, to, 0), nothing) : rt
            (_isvar(a) && _isvar(b)) || continue
            pa = _isvalve(rf) ? _pt(rf) : _pt(a)
            pb = _isvalve(rt) ? _pt(rt) : _pt(b)
            bend = isempty(pts) ? 0.0 : _bend(pa, pb, pts[1])
            push!(links, (_vname(a), _vname(b), bend))
        end
    end
    flows = RawFlow[]
    for (valve, ends) in sort!(collect(pipes); by = first)
        fid = get(valve_flow, valve, 0)
        r = get(recs, fid, nothing)
        _isvar(r) || continue
        push!(flows, RawFlow(_vname(r), _pt(recs[valve]), ends))
    end
    RawView(; name = String(name), nodes, flows, links)
end

function _collinear(a::Pt, p::Pt, b::Pt; tol = 2.0)
    L = hypot((b .- a)...)
    L == 0 && return true
    abs((b[1] - a[1]) * (p[2] - a[2]) - (b[2] - a[2]) * (p[1] - a[1])) / L <= tol
end

"""
    _bend(a, b, p) -> Float64

Curvature of an arc from `a` to `b` through `p` (screen coordinates, y down):
signed distance of `p` from the chord over half the chord, positive when `p`
is on the left of the a→b direction as seen on screen. Clamped to [-1, 1].
"""
function _bend(a::Pt, b::Pt, p::Pt)
    L = hypot((b .- a)...)
    L == 0 && return 0.0
    cross = (b[1] - a[1]) * (p[2] - a[2]) - (b[2] - a[2]) * (p[1] - a[1])
    clamp(-cross / L / (L / 2), -1.0, 1.0)
end

# ---------------------------------------------------------------------------
# XMILE views

_xchildren(n) = [c for c in XML.children(n) if XML.nodetype(c) == XML.Element]
_xtag(n) = (t = XML.tag(n); t === nothing ? "" : last(split(t, ':')))
_xattr(n, k, default = nothing) = (a = XML.attributes(n); a === nothing ? default : get(a, k, default))
_xnum(n, k) = (v = _xattr(n, k); v === nothing ? nothing : tryparse(Float64, v))
_xfind(n, tag) = (i = findfirst(c -> _xtag(c) == tag, _xchildren(n)); i === nothing ? nothing : _xchildren(n)[i])
function _xtext(n)
    n === nothing && return ""
    io = IOBuffer()
    for c in XML.children(n)
        XML.nodetype(c) in (XML.Text, XML.CData) && print(io, XML.value(c))
    end
    strip(String(take!(io)))
end

"""
    parse_xmile_views(xml_text) -> Vector{RawView}

Read the stock-and-flow views of an XMILE file: one view per `<model>` (the
root model's is named after the file's model, or "main"; a submodel's after
its name). `<stock>`, `<aux>`, `<flow>` (with `<pts>`, first point at the
source end) and `<connector>` (`angle` = takeoff angle, degrees,
counter-clockwise) are read; `<alias>` (ghosts) and interface views are
skipped. Object x, y are centres; when `width`/`height` are given they are the
top-left corner (as Stella writes them), converted to the centre.
"""
function parse_xmile_views(text::AbstractString)
    doc = parse(XML.Node, text)
    root = only(c for c in _xchildren(doc) if _xtag(c) == "xmile")
    views = RawView[]
    for model in _xchildren(root)
        _xtag(model) == "model" || continue
        mname = something(_xattr(model, "name"), "main")
        vs = _xfind(model, "views")
        vs === nothing && continue
        k = 0
        for v in _xchildren(vs)
            _xtag(v) == "view" || continue
            (something(_xattr(v, "type"), "stock_flow") == "stock_flow" &&
             _xattr(v, "name") != "interface") || continue
            rv = _xmile_view(v, mname)
            isempty(rv.nodes) && isempty(rv.flows) && continue
            k += 1
            push!(views, k == 1 ? rv : RawView(; name = "$(rv.name) $k", rv.nodes, rv.flows, rv.links))
        end
    end
    views
end

function _xcentre(n)
    x, y = something(_xnum(n, "x"), 0.0), something(_xnum(n, "y"), 0.0)
    w, h = _xnum(n, "width"), _xnum(n, "height")
    w !== nothing && h !== nothing ? (x + w / 2, y + h / 2, w, h) : (x, y, w, h)
end

function _xmile_view(v, mname)
    nodes = RawNode[]
    flows = RawFlow[]
    pos = Dict{String,Pt}()
    connectors = Tuple{String,String,Union{Nothing,Float64}}[]
    for o in _xchildren(v)
        t = _xtag(o)
        if t in ("stock", "aux", "module", "flow")
            nm = _xattr(o, "name")
            nm === nothing && continue
            x, y, w, h = _xcentre(o)
            pos[xmile_key(nm)] = (x, y)
            ls = _xattr(o, "label_side")
            lp = ls in ("top", "bottom", "left", "right", "center") ? ls : nothing
            if t == "stock"
                push!(nodes, RawNode(; name = nm, x, y, w = something(w, 45.0), h = something(h, 35.0), labelPos = lp))
            elseif t == "flow"
                push!(nodes, RawNode(; name = nm, x, y, labelPos = lp))
                ptsn = _xfind(o, "pts")
                pts = ptsn === nothing ? Pt[] :
                      [(something(_xnum(p, "x"), 0.0), something(_xnum(p, "y"), 0.0))
                       for p in _xchildren(ptsn) if _xtag(p) == "pt"]
                length(pts) >= 2 || continue
                push!(flows, RawFlow(nm, nothing,
                    [FlowEnd(; kind = :unknown, pt = pts[1], head = false),
                     FlowEnd(; kind = :unknown, pt = pts[end], path = pts[2:end-1], head = true)]))
            elseif t == "aux"
                push!(nodes, RawNode(; name = nm, x, y, labelPos = lp))
            end   # a module is not a variable: only its position (for connectors) is kept
        elseif t == "connector"
            fn, tn = _xfind(o, "from"), _xfind(o, "to")
            (fn === nothing || tn === nothing) && continue
            # a connector from/to an alias names it by uid: skip
            (any(c -> _xtag(c) == "alias", _xchildren(fn)) || any(c -> _xtag(c) == "alias", _xchildren(tn))) && continue
            push!(connectors, (_xtext(fn), _xtext(tn), _xnum(o, "angle")))
        end
    end
    links = Tuple{String,String,Float64}[]
    for (a, b, angle) in connectors
        pa, pb = get(pos, xmile_key(a), nothing), get(pos, xmile_key(b), nothing)
        bend = 0.0
        if angle !== nothing && pa !== nothing && pb !== nothing && pa != pb
            chord = atand(-(pb[2] - pa[2]), pb[1] - pa[1])   # y up, as the angle
            θ = mod(angle - chord + 180, 360) - 180           # takeoff relative to the chord
            bend = clamp(tand(θ / 2), -1.0, 1.0)              # positive = bulges left
        end
        push!(links, (a, b, bend))
    end
    RawView(; name = mname, nodes, flows, links)
end

xmile_key(s) = normalize_name(s)

# ---------------------------------------------------------------------------
# Names → Variable ids

"""
    normalize_name(s) -> String

A source name in a comparable form: quotes removed, `\\n`, newlines,
underscores and runs of spaces turned into one space, lower case.
"""
function normalize_name(s::AbstractString)
    s = replace(s, "\\n" => " ", '\n' => ' ', '\r' => ' ', '_' => ' ', '"' => "")
    lowercase(strip(replace(s, r"\s+" => " ")))
end

"""Julia identifier rule (as PySD's): lower case, runs of other characters → `_`."""
_ident_rule(s) = strip(replace(lowercase(replace(s, "\\n" => " ", '"' => "")), r"[^\p{L}\p{N}]+" => "_"), '_')

"""
    NameIndex(project; names_tsv = nothing)

Finds the Variable id of a name as written in the source diagram: by
`names.tsv` (.mdl name → Julia name, written by the translator), by the
variable's `title` (the translator writes the source name there), by its name
or id, then by PySD's identifier rule.
"""
struct NameIndex
    byname::Dict{String,String}
end

function NameIndex(project::AbstractDict; names_tsv = nothing)
    vars = project["doc"]["variables"]
    idx = Dict{String,String}()
    byjulia = Dict{String,Vector{String}}()
    for v in vars
        push!(get!(byjulia, String(v["name"]), String[]), String(v["id"]))
    end
    rule = Dict{String,String}()
    # least to most reliable: later writes win
    for v in vars
        id = String(v["id"])
        rule[_ident_rule(String(v["name"]))] = id
        idx[normalize_name(String(v["name"]))] = id
        idx[normalize_name(id)] = id
    end
    for v in vars
        t = get(v, "title", nothing)
        t isa AbstractString && !isempty(t) && (idx[normalize_name(t)] = String(v["id"]))
    end
    if names_tsv !== nothing && isfile(names_tsv)
        for line in eachline(names_tsv)
            (startswith(line, '#') || !occursin('\t', line)) && continue
            src, jl = split(line, '\t'; limit = 2)
            ids = get(byjulia, strip(jl), String[])
            length(ids) == 1 && (idx[normalize_name(src)] = ids[1])
        end
    end
    for (k, id) in rule
        haskey(idx, "rule:" * k) || (idx["rule:" * k] = id)
    end
    NameIndex(idx)
end

"""Variable id of a source name, or `nothing`."""
function lookup_id(ix::NameIndex, name::AbstractString)
    id = get(ix.byname, normalize_name(name), nothing)
    id !== nothing && return id
    get(ix.byname, "rule:" * _ident_rule(name), nothing)
end

# ---------------------------------------------------------------------------
# Assembling the layout

const REGION_PAD = 40.0      # space around a view's content inside its region
const REGION_TITLE = 30.0    # extra space at the top of a region for its title
const REGION_GAP = 80.0      # space between regions in the grid
const NODE_W, NODE_H = 80.0, 24.0   # assumed size of a node without w, h (for bounding boxes)

"""
    SketchReport

What `layout_from_views` did: views read, nodes placed, source names that
match no Variable (ghosts of hidden variables, `Time`, …), grid size.
"""
Base.@kwdef mutable struct SketchReport
    views::Int = 0
    nodes::Int = 0
    flows::Int = 0
    clouds::Int = 0
    links::Int = 0
    unmatched::Vector{String} = String[]
    grid::Tuple{Int,Int} = (0, 0)      # rows, columns of the top level
    modules::Int = 0                   # module regions ("group:<path>")
    depth::Int = 0                     # deepest nesting of regions (1 = no modules)
    top::Int = 0                       # regions at the top level (the cards of the far zoom)
end

_point(p::Pt) = Dict{String,Any}("x" => p[1], "y" => p[2])

"""
    layout_from_views(views, project; names_tsv = nothing) -> (layout, report)

Turn source views into a layout keyed by the project's Variable ids. Each
view becomes a region: keyed by the id of the component whose title (with its
module path in front, or its id) is the view's name (PySD's translator makes
one equation set per view), by the only component when there's one view and
one component, else by `"view:<name>"`. A variable drawn in several views
keeps its first position. Components with a `group` go inside module regions
`"group:<path>"` (nested modules nest; `parent` is the enclosing region's
key); each level is a grid, sized by its children (docs/design.md §3.4).
"""
function layout_from_views(views::Vector{RawView}, project::AbstractDict; names_tsv = nothing)
    ix = NameIndex(project; names_tsv)
    doc = project["doc"]
    vars = Dict(String(v["id"]) => v for v in doc["variables"])
    comps = doc["components"]
    report = SketchReport()
    layout = empty_layout()
    placed = Set{String}()

    # outflow/inflow relations: flow id → (source stock ids, sink stock ids)
    src_of = Dict{String,Vector{String}}()
    snk_of = Dict{String,Vector{String}}()
    for v in doc["variables"]
        get(v, "kind", "") == "stock" || continue
        for f in something(get(v, "outflows", nothing), String[])
            push!(get!(src_of, String(f), String[]), String(v["id"]))
        end
        for f in something(get(v, "inflows", nothing), String[])
            push!(get!(snk_of, String(f), String[]), String(v["id"]))
        end
    end

    # per view: content in view coordinates, then its bounding box
    contents = []
    for v in views
        nodes = Dict{String,Any}()
        stock_at = Dict{String,Pt}()
        for n in v.nodes
            id = lookup_id(ix, n.name)
            if id === nothing || !haskey(vars, id)
                n.name in report.unmatched || push!(report.unmatched, n.name)
                continue
            end
            (id in placed || haskey(nodes, id)) && continue
            d = Dict{String,Any}("x" => n.x, "y" => n.y)
            n.w === nothing || (d["w"] = n.w)
            n.h === nothing || (d["h"] = n.h)
            n.labelPos === nothing || (d["labelPos"] = n.labelPos)
            nodes[id] = d
        end
        flows = Dict{String,Vector{Pt}}()
        clouds = Dict{String,Pt}()
        for f in v.flows
            id = lookup_id(ix, f.name)
            (id === nothing || id in placed || haskey(flows, id)) && continue
            r = _orient(f, id, ix, src_of, snk_of)
            r === nothing && continue
            (src, snk), (srcrole, snkrole) = r
            pts = Pt[_end_pt(src, f.valve)]
            append!(pts, reverse(src.path))
            f.valve === nothing || push!(pts, f.valve)
            append!(pts, snk.path)
            push!(pts, _end_pt(snk, f.valve))
            flows[id] = _simplify(pts)
            srcrole == :cloud && (clouds[id * ":source"] = src.pt)
            snkrole == :cloud && (clouds[id * ":sink"] = snk.pt)
        end
        links = Dict{String,Float64}()
        for (a, b, bend) in v.links
            ia, ib = lookup_id(ix, a), lookup_id(ix, b)
            (ia === nothing || ib === nothing || ia == ib) && continue
            abs(bend) < 0.01 && continue
            k = "$ia->$ib"
            haskey(links, k) || (links[k] = round(bend; digits = 3))
        end
        union!(placed, keys(nodes))
        isempty(nodes) && isempty(flows) && continue
        push!(contents, (v.name, nodes, flows, clouds, links, _bbox(nodes, flows, clouds)))
    end

    n = length(contents)
    report.views = n
    n == 0 && return layout, report

    # each view's component: by title (with its module path), or by id
    single = n == 1 && length(comps) == 1
    bykey = Dict{String,Any}()
    for c in comps
        t = get(c, "title", nothing)
        g = _group_path(c)
        id = String(c["id"])
        bykey[_alnum(replace(id, r"_view$" => ""))] = c
        if t isa AbstractString
            bykey[_alnum(t)] = c
            g === nothing || (bykey[_alnum(replace(g, '/' => ' ') * " " * t)] = c)
        end
    end
    boxes = _Box[]
    for (k, c) in enumerate(contents)
        vname, bb = c[1], c[6]
        comp = single ? comps[1] : get(bykey, _alnum(vname), nothing)
        key = comp === nothing ? "view:" * vname : String(comp["id"])
        t = comp === nothing ? nothing : get(comp, "title", nothing)
        title = t isa AbstractString && !single ? t : vname
        push!(boxes, _Box(; key, title, path = comp === nothing ? nothing : _group_path(comp), content = k,
                          w = bb[3] - bb[1] + 2REGION_PAD, h = bb[4] - bb[2] + 2REGION_PAD + REGION_TITLE))
    end
    top = _module_tree(boxes)
    report.modules = count(b -> b.content == 0, _all_boxes(top))
    report.depth = maximum(_depth, top; init = 0)
    report.top = length(top)
    # the top level: a grid of modules and ungrouped components
    gw, gh, ncol = _grid!(top, REGION_GAP)
    report.grid = (cld(length(top), ncol), ncol)
    _place!(top, 0.0, 0.0, ncol, REGION_GAP, nothing, layout, contents)
    report.nodes = length(layout["nodes"])
    report.flows = length(layout["flows"])
    report.clouds = length(layout["clouds"])
    report.links = length(layout["links"])
    layout, report
end

# ---------------------------------------------------------------------------
# The hierarchy: module regions "group:<path>" enclose their submodules and
# components; each level is a grid (⌈√n⌉ columns, column widths and row
# heights from the largest child), with padding and a title band.

const GROUP_GAP = 40.0       # space between the children of a module

Base.@kwdef mutable struct _Box
    key::String
    title::String
    path::Union{Nothing,String} = nothing   # module path of a component; a module's own path
    content::Int = 0                         # index into the views' contents; 0 = a module
    children::Vector{_Box} = _Box[]
    w::Float64 = 0.0
    h::Float64 = 0.0
end

_alnum(s) = lowercase(replace(s, r"[^\p{L}\p{N}]+" => ""))

function _group_path(c)
    g = get(c, "group", nothing)
    g isa AbstractString || return nothing
    g = strip(g, '/')
    isempty(g) ? nothing : String(g)
end

# components into module boxes, in the order they first appear
function _module_tree(boxes::Vector{_Box})
    top = _Box[]
    mods = Dict{String,_Box}()
    function module_box(path)
        get!(mods, path) do
            parts = split(path, '/')
            b = _Box(; key = "group:" * path, title = String(parts[end]), path)
            push!(length(parts) == 1 ? top : module_box(join(parts[1:end-1], '/')).children, b)
            b
        end
    end
    for b in boxes
        push!(b.path === nothing ? top : module_box(b.path).children, b)
    end
    foreach(_measure!, top)
    top
end

_all_boxes(bs) = Iterators.flatten((b, _all_boxes(b.children)...) for b in bs)
_depth(b::_Box) = 1 + maximum(_depth, b.children; init = 0)

function _measure!(b::_Box)
    b.content != 0 && return b
    foreach(_measure!, b.children)
    gw, gh, _ = _grid!(b.children, GROUP_GAP)
    b.w = gw + 2REGION_PAD
    b.h = gh + 2REGION_PAD + REGION_TITLE
    b
end

# the size of a grid of boxes, and its number of columns
function _grid!(bs::Vector{_Box}, gap)
    isempty(bs) && return 0.0, 0.0, 1
    ncol = ceil(Int, sqrt(length(bs)))
    cw, rh = _cells(bs, ncol)
    sum(cw) + gap * (length(cw) - 1), sum(rh) + gap * (length(rh) - 1), ncol
end

function _cells(bs, ncol)
    nrow = cld(length(bs), ncol)
    cw = zeros(min(ncol, length(bs))); rh = zeros(nrow)
    for (k, b) in enumerate(bs)
        r, c = fldmod1(k, ncol)
        cw[c] = max(cw[c], b.w); rh[r] = max(rh[r], b.h)
    end
    cw, rh
end

# put boxes in a grid at (x, y): regions, then the components' content
function _place!(bs::Vector{_Box}, x, y, ncol, gap, parent, layout, contents)
    isempty(bs) && return
    cw, rh = _cells(bs, ncol)
    colx = x .+ cumsum([0.0; cw[1:end-1] .+ gap])
    rowy = y .+ cumsum([0.0; rh[1:end-1] .+ gap])
    for (k, b) in enumerate(bs)
        r, c = fldmod1(k, ncol)
        bx, by = colx[c], rowy[r]
        reg = Dict{String,Any}("x" => bx, "y" => by, "w" => b.w, "h" => b.h, "title" => b.title)
        parent === nothing || (reg["parent"] = parent)
        layout["regions"][b.key] = reg
        if b.content == 0
            _, _, nc = _grid!(b.children, GROUP_GAP)
            _place!(b.children, bx + REGION_PAD, by + REGION_PAD + REGION_TITLE, nc, GROUP_GAP, b.key, layout, contents)
        else
            _place_content!(layout, contents[b.content], b.key, bx, by)
        end
    end
end

function _place_content!(layout, content, key, rx, ry)
    _, nodes, flows, clouds, links, bb = content
    ox = rx + REGION_PAD - bb[1]
    oy = ry + REGION_PAD + REGION_TITLE - bb[2]
    for (id, d) in nodes
        d["x"] = round(d["x"] + ox; digits = 1)
        d["y"] = round(d["y"] + oy; digits = 1)
        d["region"] = key
        layout["nodes"][id] = d
    end
    for (id, pts) in flows
        layout["flows"][id] = Dict{String,Any}("points" =>
            [_point((round(p[1] + ox; digits = 1), round(p[2] + oy; digits = 1))) for p in pts])
    end
    for (ck, p) in clouds
        layout["clouds"][ck] = _point((p[1] + ox, p[2] + oy))
    end
    for (lk, b) in links
        layout["links"][lk] = Dict{String,Any}("bend" => b)
    end
end

# Decide which end of a pipe is the source and which the sink, and whether
# each is a stock or a cloud. Returns ((src, snk), (srcrole, snkrole)).
function _orient(f::RawFlow, id, ix, src_of, snk_of)
    length(f.ends) == 2 || return nothing
    a, b = f.ends
    srcs, snks = get(src_of, id, String[]), get(snk_of, id, String[])
    role(e) = e.kind == :stock ? (lookup_id(ix, e.stock) in srcs ? :source :
                                  lookup_id(ix, e.stock) in snks ? :sink : nothing) : nothing
    ra, rb = role(a), role(b)
    swap = if ra == :sink || rb == :source
        true
    elseif ra == :source || rb == :sink
        false
    elseif a.head !== nothing && b.head !== nothing && a.head != b.head
        a.head          # the head is at the sink
    else
        false           # XMILE: listed source first
    end
    src, snk = swap ? (b, a) : (a, b)
    kindof(e, stocks) = e.kind == :cloud ? :cloud : e.kind == :stock ? :stock :
                        isempty(stocks) ? :cloud : :stock
    (src, snk), (kindof(src, srcs), kindof(snk, snks))
end

# a pipe end: stock ends are clipped to the stock's box, towards the next point
function _end_pt(e::FlowEnd, valve)
    e.box === nothing && return e.pt
    toward = isempty(e.path) ? valve : e.path[end]
    toward === nothing && return e.pt
    _clip_box(e.pt, e.box, toward)
end

# where the segment from the centre `c` of a w×h box towards `p` leaves the box
function _clip_box(c::Pt, (w, h)::NTuple{2,Float64}, p::Pt)
    dx, dy = p .- c
    (dx == 0 && dy == 0) && return c
    t = min(dx == 0 ? Inf : (w / 2) / abs(dx), dy == 0 ? Inf : (h / 2) / abs(dy))
    t >= 1 ? c : (c[1] + t * dx, c[2] + t * dy)
end

# drop repeated and collinear interior points
function _simplify(pts::Vector{Pt})
    out = Pt[]
    for p in pts
        (!isempty(out) && hypot((p .- out[end])...) < 0.5) && continue
        push!(out, p)
    end
    length(out) <= 2 && return out
    keep = Pt[out[1]]
    for i in 2:length(out)-1
        _collinear(keep[end], out[i], out[i+1]; tol = 0.5) || push!(keep, out[i])
    end
    push!(keep, out[end])
    keep
end

function _bbox(nodes, flows, clouds)
    x0, y0, x1, y1 = Inf, Inf, -Inf, -Inf
    for d in values(nodes)
        w, h = get(d, "w", NODE_W), get(d, "h", NODE_H)
        x0 = min(x0, d["x"] - w / 2); x1 = max(x1, d["x"] + w / 2)
        y0 = min(y0, d["y"] - h / 2); y1 = max(y1, d["y"] + h / 2)
    end
    for p in Iterators.flatten((Iterators.flatten(values(flows)), values(clouds)))
        x0 = min(x0, p[1] - 10); x1 = max(x1, p[1] + 10)
        y0 = min(y0, p[2] - 10); y1 = max(y1, p[2] + 10)
    end
    isfinite(x0) ? (x0, y0, x1, y1) : (0.0, 0.0, 0.0, 0.0)
end

# ---------------------------------------------------------------------------
# Entry points

"""
    read_source_views(source) -> Vector{RawView}

The diagram views of an .mdl or XMILE (`.xmile`, `.stmx`, `.itmx`,
`.xml`) file.
"""
function read_source_views(source::AbstractString)
    ext = lowercase(splitext(source)[2])
    text = read(source, String)
    ext == ".mdl" ? parse_mdl_sketch(text) :
    ext in (".xmile", ".stmx", ".itmx", ".xml") ? parse_xmile_views(text) :
    throw(ArgumentError("not an .mdl or XMILE file: $source"))
end

"""
    layout_from_source(source, project; names_tsv) -> Dict

The layout of `project` (a Project Dict, docs/design.md §3) from the diagram
of the model file it was translated from. Nodes without a position in the
diagram get no entry (the UI places them). `names_tsv` defaults to the
`names.tsv` the translator writes in the project folder.
"""
function layout_from_source(source::AbstractString, project::AbstractDict;
                            names_tsv = _default_names_tsv(project))
    first(layout_and_report(source, project; names_tsv))
end

"""
    layout_and_report(source, project; names_tsv) -> (layout, SketchReport)

As [`layout_from_source`](@ref), also returning what was placed and the
source names that match no variable.
"""
function layout_and_report(source::AbstractString, project::AbstractDict;
                           names_tsv = _default_names_tsv(project))
    layout_from_views(read_source_views(source), project; names_tsv)
end

function _default_names_tsv(project)
    p = get(project, "path", nothing)
    p isa AbstractString || return nothing
    f = joinpath(isdir(p) ? p : dirname(p), "names.tsv")
    isfile(f) ? f : nothing
end
