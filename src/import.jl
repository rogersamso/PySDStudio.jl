# import.jl — MDL/XMILE → project, through Python PySD's translator.
# See docs/src/dev/design.md §2 "Import".
#
# The translator is Python PySD (≥ 3.15, which has the Julia builder):
# `pysd.translate_to_julia(path, backend = "dsl", split_views = True)` writes
# `<name>_dsl/` next to the model, one equation set per view of an .mdl model. Settings:
#   PYSDSTUDIO_PYTHON      the Python executable (default "python3")
#   PYSDSTUDIO_PYTHONPATH  prepended to PYTHONPATH for it (a PySD checkout)

"""
    TranslationError(msg, details)

Importing a model failed: Python or PySD missing, PySD too old, or the
translator stopped (`details` holds the end of its output).
"""
struct TranslationError <: Exception
    msg::String
    details::Any
end
Base.showerror(io::IO, e::TranslationError) =
    print(io, "TranslationError: ", e.msg, e.details === nothing ? "" : "\n" * string(e.details))

const MODEL_EXTENSIONS = (".mdl", ".xmile", ".stmx", ".itmx", ".xml")
const DATA_EXTENSIONS = (".xlsx", ".xlsm", ".xls", ".csv", ".tab", ".tsv", ".txt", ".dat", ".nc")

# what Python runs: exit 3 = no pysd, 4 = no translate_to_julia; prints the main file
const _import_TRANSLATE_PY = """
import sys
try:
    import pysd
except Exception as e:
    print("PySD can't be imported:", repr(e), file=sys.stderr)
    sys.exit(3)
if not hasattr(pysd, "translate_to_julia"):
    print("PySD", getattr(pysd, "__version__", "?"), file=sys.stderr)
    sys.exit(4)
print(pysd.translate_to_julia(sys.argv[1], backend="dsl", split_views=True))
"""

"""
    data_references(source) -> Vector{String}

The data files a model file names (quoted paths ending in a data extension:
`GET XLS DATA('../inputs.xlsx', …)`), as written.
"""
function data_references(source::AbstractString)
    text = read(source, String)
    exts = join((e[2:end] for e in DATA_EXTENSIONS), "|")
    re = Regex("['\"]([^'\"\\n\\r]+\\.(?:$exts))['\"]", "i")
    unique!([String(m[1]) for m in eachmatch(re, text)])
end

"""
    stage_source(source, into) -> String

Copy `source` into the folder `into`, with the data files it names and the
data files next to it, keeping their relative places: when the model names
files above its folder (`../inputs.xlsx`), it goes as many folders down
inside `into` (named as the source's). Returns the copy's path. An `.itmx`
file is copied as `.xmile` (the translator reads it so).
"""
function stage_source(source::AbstractString, into::AbstractString)
    src = abspath(source)
    srcdir = dirname(src)
    refs = filter(r -> !isabspath(r), data_references(src))
    depth = maximum((count(==(".."), splitpath(normpath(r))) for r in refs); init = 0)
    base = srcdir
    for _ in 1:depth
        base = dirname(base)
    end
    modeldir = joinpath(into, relpath(srcdir, base))
    mkpath(modeldir)
    name, ext = splitext(basename(src))
    dest = joinpath(modeldir, name * (lowercase(ext) == ".itmx" ? ".xmile" : ext))
    cp(src, dest; force = true)
    copied = Set{String}()
    for f in readdir(srcdir; join = true)
        isfile(f) && lowercase(splitext(f)[2]) in DATA_EXTENSIONS || continue
        cp(f, joinpath(modeldir, basename(f)); force = true)
        push!(copied, f)
    end
    for r in refs
        f = normpath(joinpath(srcdir, r))
        (isfile(f) && !(f in copied)) || continue
        to = joinpath(into, relpath(f, base))
        mkpath(dirname(to))
        cp(f, to; force = true)
        push!(copied, f)
    end
    dest
end

"""
    translate(model_file; python, pythonpath) -> String

Run Python PySD's translator on `model_file` (in place: it writes
`<name>_dsl/` next to it) and return the main `.jl` file it wrote.
Throws [`TranslationError`](@ref).
"""
function translate(model_file::AbstractString;
                   python::AbstractString = get(ENV, "PYSDSTUDIO_PYTHON", "python3"),
                   pythonpath::AbstractString = get(ENV, "PYSDSTUDIO_PYTHONPATH", ""))
    pp = join(filter(!isempty, [pythonpath, get(ENV, "PYTHONPATH", "")]), ':')
    cmd = Cmd(`$python -c $_import_TRANSLATE_PY $(basename(model_file))`; dir = dirname(abspath(model_file)))
    isempty(pp) || (cmd = addenv(cmd, "PYTHONPATH" => pp))
    out, err = IOBuffer(), IOBuffer()
    proc = try
        run(pipeline(ignorestatus(cmd); stdout = out, stderr = err))
    catch e
        throw(TranslationError("Python can't be run (`$python`): set PYSDSTUDIO_PYTHON to a Python with PySD",
                               sprint(showerror, e)))
    end
    stderr_tail = _import_tail(String(take!(err)))
    if proc.exitcode == 3
        throw(TranslationError("PySD isn't installed for `$python` (set PYSDSTUDIO_PYTHON, or PYSDSTUDIO_PYTHONPATH to a PySD checkout)", stderr_tail))
    elseif proc.exitcode == 4
        throw(TranslationError("this PySD can't translate to Julia: install PySD 3.15 or later (pip install --upgrade pysd)", stderr_tail))
    elseif proc.exitcode != 0
        throw(TranslationError("PySD couldn't translate $(basename(model_file))", stderr_tail))
    end
    lines = filter(!isempty, strip.(split(String(take!(out)), '\n')))
    isempty(lines) && throw(TranslationError("PySD's translator wrote no file", stderr_tail))
    main = String(last(lines))
    isabspath(main) || (main = joinpath(dirname(abspath(model_file)), main))
    isfile(main) || throw(TranslationError("PySD's translator didn't write $main", stderr_tail))
    main
end

# the last lines of a process's output: where the error is
function _import_tail(s::AbstractString; lines = 25)
    ls = split(rstrip(s), '\n')
    join(ls[max(1, end - lines + 1):end], '\n')
end

"""
    import_model(source; into = nothing, python, pythonpath) -> Dict

Import an .mdl or XMILE (`.xmile`, `.stmx`, `.itmx`) model: copy
it (and its data files) into the folder `into` (default
`<source folder>/<name>_studio`), translate it with Python PySD into a project
folder there (`<name>_dsl/`), read it (`read_project`), group its components
into modules (the translator's `group`s, else `group_by_title_prefix!`) and lay
it out from the source's diagram (`layout_from_source`). Returns the Project (docs/src/dev/design.md
§3.1), `dirty` since its layout isn't saved yet.

```julia
project = import_model("teacup.mdl"; into = mktempdir())
project["layout"]["nodes"]["teacup_temperature"]   # (x, y) of its centre, w, h, region
```
"""
function import_model(source::AbstractString; into = nothing,
                      python::AbstractString = get(ENV, "PYSDSTUDIO_PYTHON", "python3"),
                      pythonpath::AbstractString = get(ENV, "PYSDSTUDIO_PYTHONPATH", ""))
    isfile(source) || throw(ArgumentError("no such file: $source"))
    ext = lowercase(splitext(source)[2])
    ext in MODEL_EXTENSIONS ||
        throw(ArgumentError("$(basename(source)) is not an .mdl or XMILE (.xmile, .stmx, .itmx) file"))
    name = splitext(basename(source))[1]
    folder = into === nothing ? joinpath(dirname(abspath(source)), name * "_studio") : String(into)
    staged = stage_source(source, folder)
    main = translate(staged; python, pythonpath)
    neutral_wording!(dirname(main))        # the translator's comments, in the editor's words
    project = read_project(dirname(main))
    # modules: the translator's `group`s, else the components' title prefixes
    # ("CLIMATE-Carbon cycle" → group "Climate", title "Carbon cycle")
    # (the engine's helper; until it is there, the import leaves titles alone)
    if !any(c -> _import_has_group(c), project["doc"]["components"]) &&
       isdefined(@__MODULE__, :group_by_title_prefix!)
        getfield(@__MODULE__, :group_by_title_prefix!)(project)
    end
    project["layout"] = layout_from_source(staged, project; names_tsv = joinpath(dirname(main), "names.tsv"))
    project["dirty"] = true
    project
end

_import_has_group(c) = (g = get(c, "group", nothing); g isa AbstractString && !isempty(g))

route!("POST", "/api/project/import") do req, params, s
    body = json_body(req)
    path = get(body, "path", nothing)
    path isa AbstractString && !isempty(path) || throw(ApiError(400, "`path` (the model file) is needed"))
    into = get(body, "into", nothing)
    into isa Union{Nothing,AbstractString} || throw(ApiError(400, "`into` is a folder path"))
    project = try
        import_model(expanduser(path); into = into === nothing || isempty(into) ? nothing : expanduser(into))
    catch e
        e isa TranslationError && throw(ApiError(422, e.msg, e.details))
        e isa ArgumentError && throw(ApiError(400, e.msg))
        rethrow()
    end
    set_project!(s, project; by = client_id(req))
end
