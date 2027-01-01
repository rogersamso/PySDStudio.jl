# theme.jl — a theme of one's own: a TOML file of colours, shown in the editor as a palette
# next to the built-in ones. See docs/src/guide/themes.md.
#
#     name = "My colours"
#     [light]
#     accent = "#1f5f8b"
#     canvas-bg = "#eef1f3"
#     [dark]
#     accent = "#6fb3e0"
#
# Only the colours the editor's palettes set are taken (THEME_COLOURS), and only values that
# are colours: a theme can't add CSS of its own (it is served to every browser of the editor).

using TOML: TOML

"The colours a theme may set: the CSS variables of the editor's palettes (ui/src/index.css)."
const THEME_COLOURS = Set(split("""
    bg fg muted line line-2 panel panel-2 input-bg hover accent accent-hover accent-soft accent-fg
    stock flow error warn ok info hl-keyword hl-number hl-string hl-comment hl-operator hl-atom
    hl-builtin hl-def canvas-bg island module island-title island-sel tank-bg tank-border tank-name
    tank-a tank-b tank-line ribbon-a ribbon-b ribbon-dash valve-bg valve-border valve-fg cloud link
    link-hl mini-module mini-module-line mini-region mini-region-line p-param-bg p-param-bd p-param-fg
    p-aux-bg p-aux-bd p-aux-fg p-lookup-bg p-lookup-bd p-lookup-fg p-data-bg p-data-bd p-data-fg
    p-init-bg p-init-bd p-init-fg chip-bg chip-fg"""))

"Where `studio()` looks for a theme unless given one."
default_theme_file() = joinpath(homedir(), ".pysdstudio", "theme.toml")

# a CSS colour and nothing else: #rgb(a), #rrggbb(aa), rgb()/rgba()/hsl()/hsla() of numbers, or a name
const _HEX = r"^#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$"
const _FUNC = r"^(?:rgb|rgba|hsl|hsla)\(\s*[-+0-9.]+(?:deg|%)?(?:\s*[,\s/]\s*[-+0-9.]+%?){2,3}\s*\)$"
const _NAME = r"^[a-zA-Z]{3,20}$"
is_colour(v) = v isa AbstractString && (occursin(_HEX, v) || occursin(_FUNC, v) || occursin(_NAME, v))

"""
    read_theme(path) -> Dict("name", "light", "dark", "problems")

The theme in the TOML file at `path`: its `name` (the file's name without `.toml` if it has
none) and the colours of its `[light]` and `[dark]` tables that the editor knows and that are
colours. `problems` says what was left out, and why. Throws an `ArgumentError` when the file
can't be read as TOML.
"""
function read_theme(path::AbstractString)
    data = try
        TOML.parsefile(path)
    catch e
        throw(ArgumentError("the theme $path is not a TOML file: " * sprint(showerror, e)))
    end
    problems = String[]
    name = get(data, "name", splitext(basename(path))[1])
    name isa AbstractString || (push!(problems, "name: not text"); name = splitext(basename(path))[1])
    out = Dict{String,Any}("name" => strip(name)[1:min(end, 40)], "problems" => problems)
    for mode in ("light", "dark")
        cols = Dict{String,String}()
        t = get(data, mode, Dict{String,Any}())
        if !(t isa AbstractDict)
            push!(problems, "$mode: a table of colours ([$mode])")
            t = Dict{String,Any}()
        end
        for (k, v) in t
            if !(k in THEME_COLOURS)
                push!(problems, "$mode.$k: not a colour of the editor")
            elseif !is_colour(v)
                push!(problems, "$mode.$k: $(repr(v)) is not a colour")
            else
                cols[k] = v
            end
        end
        out[mode] = cols
    end
    for k in keys(data)
        k in ("name", "light", "dark") || push!(problems, "$k: unknown (name, [light] and [dark] only)")
    end
    sort!(problems)
    return out
end

"""
    theme_file(s) -> path or nothing

The session's theme file: the one given to `studio(theme = …)`, else ~/.pysdstudio/theme.toml
if there is one.
"""
function theme_file(s)
    p = get(s.cache, "theme", missing)
    p === missing && (p = isfile(default_theme_file()) ? default_theme_file() : nothing)
    return p
end

# at the start: what is wrong with the theme, if anything (the editor shows the rest)
function _advise_theme(path)
    path === nothing && return
    isfile(path) || return @warn "PySDStudio: no theme file $path"
    t = try
        read_theme(path)
    catch e
        e isa ArgumentError || rethrow()
        return @warn "PySDStudio: $(e.msg)"
    end
    isempty(t["problems"]) ||
        @warn "PySDStudio: the theme $path leaves out:\n  " * join(t["problems"], "\n  ")
    return
end

# the theme, read again at every request: an edited file shows at the next reload of the page
route!("GET", "/api/theme") do req, params, s
    p = theme_file(s)
    p === nothing && return Dict("theme" => nothing)
    isfile(p) || return Dict("theme" => nothing, "error" => "no theme file $p")
    try
        Dict("theme" => read_theme(p))
    catch e
        e isa ArgumentError || rethrow()
        Dict("theme" => nothing, "error" => e.msg)
    end
end
