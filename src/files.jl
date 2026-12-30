# files.jl — files between the browser and the engine, for when the engine runs on
# another machine (a tablet's browser reaching a laptop's engine): uploads land in a
# per-server workspace folder and open or import from there; the project downloads as
# a .zip. See docs/src/dev/design.md §5 "Uploads and downloads".

"The file types an upload may hold (a `.zip` is unpacked; `.studio.json` is a layout)."
const UPLOAD_EXTENSIONS = (MODEL_EXTENSIONS..., DATA_EXTENSIONS..., ".jl", ".toml", ".zip", ".py")
# the files Python PySD writes beside a model: its subscripts, its modules (split views)
_pysd_json(n) = startswith(n, "_subscripts_") && endswith(n, ".json") || n == "_modules.json"

"The default upload limit: 100 MiB a file (a .zip: what it unpacks to may be 4 times that)."
const DEFAULT_UPLOAD_LIMIT = 100 * 2^20
"The most files a .zip may unpack to."
const ZIP_MAX_ENTRIES = 5000

"The default workspace of uploads: `~/.pysdstudio/uploads`."
default_workspace() = joinpath(homedir(), ".pysdstudio", "uploads")

"""
    configure_files!(s::Session; workspace = default_workspace(), upload_limit = DEFAULT_UPLOAD_LIMIT)

Where the uploads of this server go (a folder of its own per upload, under `workspace`)
and the largest file accepted (bytes). [`studio`](@ref) calls it with its own keywords.
"""
function configure_files!(s::Session; workspace::AbstractString = default_workspace(),
                          upload_limit::Integer = DEFAULT_UPLOAD_LIMIT)
    upload_limit > 0 || throw(ArgumentError("upload_limit must be positive"))
    lock(s.lock) do
        s.cache["files:workspace"] = abspath(expanduser(workspace))
        s.cache["files:limit"] = Int(upload_limit)
    end
    return s
end

workspace(s::Session) = lock(() -> get(s.cache, "files:workspace", default_workspace()), s.lock)::String
upload_limit(s::Session) = lock(() -> get(s.cache, "files:limit", DEFAULT_UPLOAD_LIMIT), s.lock)::Int

# ---------------------------------------------------------------------------
# names

"""
    upload_parts(name) -> Vector{String}

The folders and file name of a relative path sent by a browser (`teacup/teacup.jl`,
also with `\\`). Throws `ApiError(400)` for a path that could leave the folder it is
written into: absolute, a drive (`C:`), `.` or `..` parts, control or reserved characters.
"""
function upload_parts(name::AbstractString)
    n = replace(String(name), '\\' => '/')
    bad() = throw(ApiError(400, "unsafe file name: $(repr(first(n, 200)))"))
    (isempty(n) || startswith(n, '/') || occursin(r"^[A-Za-z]:", n)) && bad()
    parts = String.(split(n, '/'; keepempty = false))
    (isempty(parts) || length(parts) > 32) && bad()
    for p in parts
        (p in (".", "..") || occursin(r"[\x00-\x1f\x7f:*?\"<>|]", p) || ncodeunits(p) > 255) && bad()
    end
    return parts
end

"Hidden files and folders (`.DS_Store`, `.git/…`) and a Mac's `__MACOSX/`: left out of a .zip."
_hidden(parts) = any(p -> startswith(p, '.') || p == "__MACOSX", parts)

"""
    upload_allowed(name) -> Bool

Whether a file of this name may be uploaded: a model (`.mdl`, XMILE), a DSL file
(`.jl`, `.toml`, `<name>.studio.json`), a data file (`.xlsx`, `.csv`, `.nc`, …), a
Python PySD model (`.py`, with its `_subscripts_*.json` and `_modules.json`) or a `.zip` of those.
"""
function upload_allowed(name::AbstractString)
    n = lowercase(name)
    (endswith(n, ".studio.json") || _pysd_json(basename(n))) && return true
    return lowercase(splitext(n)[2]) in UPLOAD_EXTENSIONS
end

_isdata(name) = lowercase(splitext(name)[2]) in DATA_EXTENSIONS

_inside(path, root) = (path == root || startswith(path, joinpath(root, "")))

# ---------------------------------------------------------------------------
# the workspace

const _BATCH_RE = r"^[0-9a-f]{16}$"

# the folder of one upload (a "batch": several files sent one by one land together)
function _batch_dir(s::Session, batch; create::Bool)
    ws = workspace(s)
    mkpath(ws)
    root = realpath(ws)
    if batch === nothing || isempty(batch)
        create || throw(ApiError(400, "give the upload's batch"))
        batch = bytes2hex(rand(RandomDevice(), UInt8, 8))
    end
    batch isa AbstractString && occursin(_BATCH_RE, batch) || throw(ApiError(400, "not an upload batch: $(repr(batch))"))
    dir = joinpath(root, batch)
    if create
        mkpath(dir)
    else
        isdir(dir) || throw(ApiError(404, "no upload $batch"))
    end
    islink(dir) && throw(ApiError(400, "the upload folder is a link"))
    return String(batch), dir
end

"""
    write_inside(root, parts, data) -> String

Write `data` to `root/parts…`, making the folders, and return the file's path; refuses
(`ApiError(400)`) when a folder on the way or the file is a link, or the file is a
folder, so nothing is written outside `root`. A file already there is replaced.
"""
function write_inside(root::AbstractString, parts::Vector{String}, data::AbstractVector{UInt8})
    rr = realpath(root)
    target = joinpath(rr, parts...)
    mkpath(dirname(target))
    _inside(realpath(dirname(target)), rr) || throw(ApiError(400, "$(join(parts, '/')) would land outside the upload folder"))
    (islink(target) || isdir(target)) && throw(ApiError(400, "$(join(parts, '/')) can't be written: a link or a folder is there"))
    write(target, data)
    return target
end

"""
    unzip_into(root, data; limit) -> (files, skipped)

Unpack the .zip `data` into the folder `root`. Every entry is checked first and nothing
is written when one fails: an unsafe path (absolute, `..`: "zip slip") or more than
[`ZIP_MAX_ENTRIES`](@ref) files is a 400, more than `4 limit` bytes unpacked a 413.
Hidden files, `__MACOSX/`, nested .zip files and types an upload can't hold are skipped.
Returns the paths written (relative to `root`) and those skipped.
"""
function unzip_into(root::AbstractString, data::AbstractVector{UInt8}; limit::Integer = DEFAULT_UPLOAD_LIMIT)
    r = try
        ZipReader(data)
    catch
        throw(ApiError(400, "not a readable .zip file"))
    end
    n = zip_nentries(r)
    n > ZIP_MAX_ENTRIES && throw(ApiError(400, "the .zip holds $n entries; at most $ZIP_MAX_ENTRIES"))
    plan, skipped = Tuple{Int,Vector{String}}[], String[]
    total = 0
    for i in 1:n
        name = zip_name(r, i)
        zip_isdir(r, i) && (upload_parts(name); continue)
        parts = upload_parts(name)
        if _hidden(parts) || !upload_allowed(last(parts)) || lowercase(splitext(last(parts))[2]) == ".zip"
            push!(skipped, join(parts, '/'))
            continue
        end
        total += zip_uncompressed_size(r, i)
        total > 4limit && throw(ApiError(413, "the .zip unpacks to more than $(_mib(4limit))"))
        push!(plan, (i, parts))
    end
    files = String[]
    for (i, parts) in plan
        bytes = try
            zip_readentry(r, i)
        catch e
            throw(ApiError(400, "can't unpack $(join(parts, '/')) from the .zip: " * first(sprint(showerror, e), 300)))
        end
        write_inside(root, parts, bytes)
        push!(files, join(parts, '/'))
    end
    return files, skipped
end

_mib(n) = string(round(n / 2^20; digits = 1), " MiB")

"""
    upload!(s::Session, name, data; batch = nothing, into = nothing) -> Dict

Store an uploaded file in the workspace: into the upload `batch` (a new one when
`nothing`), or with `into = "project"` (a data file only) into the open project's
folder when that folder is in the workspace (an uploaded project). A `.zip` is
unpacked ([`unzip_into`](@ref)). Returns `{batch, folder, files, skipped}` (files
relative to `folder`).
"""
function upload!(s::Session, name::AbstractString, data::AbstractVector{UInt8}; batch = nothing, into = nothing)
    parts = upload_parts(name)
    _hidden(parts) && throw(ApiError(400, "hidden files aren't uploaded: $(join(parts, '/'))"))
    upload_allowed(last(parts)) ||
        throw(ApiError(415, "$(last(parts)): not a file type the editor uploads (a model, DSL files, a data file or a .zip of them)"))
    limit = upload_limit(s)
    length(data) > limit && throw(ApiError(413, "$(last(parts)) is $(_mib(length(data))); the limit is $(_mib(limit))"))
    if into == "project"
        _isdata(last(parts)) || throw(ApiError(400, "only data files go into the project's folder"))
        folder = lock(() -> s.project["path"], s.lock)
        root = realpath(mkpath(workspace(s)))
        (folder !== nothing && isdir(folder) && _inside(realpath(folder), root)) ||
            throw(ApiError(409, "the open project isn't an uploaded one: upload the data file with its model, or on its own"))
        write_inside(folder, parts, data)
        return Dict("batch" => nothing, "folder" => realpath(folder), "files" => [join(parts, '/')], "skipped" => String[])
    end
    into === nothing || throw(ApiError(400, "into: \"project\" or nothing"))
    fresh = batch === nothing || isempty(batch)
    batch, dir = _batch_dir(s, batch; create = true)
    files, skipped = try
        if lowercase(splitext(last(parts))[2]) == ".zip"
            unzip_into(dir, data; limit)
        else
            write_inside(dir, parts, data)
            [join(parts, '/')], String[]
        end
    catch
        fresh && rm(dir; recursive = true, force = true)      # a refused upload leaves nothing behind
        rethrow()
    end
    return Dict("batch" => batch, "folder" => dir, "files" => files, "skipped" => skipped)
end

# every file under `dir`, relative, sorted; not the hidden ones (`.import/`: what an import wrote)
function _walk(dir)
    out = String[]
    for (root, _, fs) in walkdir(dir), f in fs
        rel = relpath(joinpath(root, f), dir)
        _hidden(splitpath(rel)) || push!(out, rel)
    end
    sort!(out)
end

"""
    upload_target(dir) -> String

What to open in an upload folder: its one model file (`.mdl`, XMILE), else the
shallowest folder holding a project (a `.studio.json`, else a `.jl` calling
`Model(…)`). Throws `ApiError(400)` when there is none, or several to choose from
(`details`: the choices, relative to `dir`).
"""
function upload_target(dir::AbstractString)
    files = _walk(dir)
    models = filter(f -> lowercase(splitext(f)[2]) in MODEL_EXTENSIONS, files)
    length(models) == 1 && return joinpath(dir, only(models))
    length(models) > 1 && throw(ApiError(400, "the upload holds several models: choose one", models))
    # a Python PySD model: a .py outside the modules_<stem>/ folders PySD writes for split views
    pys = filter(f -> endswith(lowercase(f), ".py") && !any(startswith("modules_"), splitpath(f)[1:end-1]), files)
    length(pys) == 1 && return joinpath(dir, only(pys))
    length(pys) > 1 && throw(ApiError(400, "the upload holds several Python models: choose one", pys))
    depth(f) = length(splitpath(f))
    for pick in (f -> endswith(lowercase(f), ".studio.json"), f -> endswith(f, ".jl"))
        cands = unique!(map(dirname, filter(pick, files)))
        cands = filter(d -> _has_main(joinpath(dir, d)), cands)
        isempty(cands) && continue
        top = minimum(depth, cands)
        best = filter(d -> depth(d) == top, cands)
        length(best) == 1 || throw(ApiError(400, "the upload holds several projects: choose one", best))
        return joinpath(dir, only(best))
    end
    throw(ApiError(400, "no model in the upload: send an .mdl or XMILE file, or a project folder (its .jl files and .studio.json)"))
end

_has_main(d) = try
    find_main(d)
    true
catch
    false
end

"""
    open_upload!(s::Session, batch; file = nothing, by = "?") -> Project

Open what was uploaded in `batch`: `file` (relative to the upload's folder: a model to
import, a project folder or its main `.jl`), else [`upload_target`](@ref). A model is
imported into the upload's folder (`.import/<name>/`).
"""
function open_upload!(s::Session, batch; file = nothing, by::AbstractString = "?")
    _, dir = _batch_dir(s, batch; create = false)
    target = if file === nothing || isempty(file)
        upload_target(dir)
    else
        file isa AbstractString || throw(ApiError(400, "file: a path in the upload"))
        t = joinpath(dir, upload_parts(file)...)
        ispath(t) || throw(ApiError(404, "no $file in the upload"))
        _inside(realpath(t), realpath(dir)) || throw(ApiError(400, "$file is outside the upload"))
        t
    end
    project = if isfile(target) && lowercase(splitext(target)[2]) == ".py"
        try
            read_python_project(target)
        catch e
            e isa ApiError && rethrow()
            throw(ApiError(400, "can't open the Python model: " * first(sprint(showerror, e), 2000)))
        end
    elseif is_mtk_file(target)
        try
            read_mtk_project(target)
        catch e
            e isa ApiError && rethrow()
            throw(ApiError(400, "can't open the ModelingToolkit model: " * first(sprint(showerror, e), 2000)))
        end
    elseif lowercase(splitext(target)[2]) in MODEL_EXTENSIONS
        try
            # into a hidden folder of the upload, so opening the upload again finds the one model
            import_model(target; into = joinpath(dir, ".import", splitext(basename(target))[1]))
        catch e
            e isa TranslationError && throw(ApiError(422, e.msg, e.details))
            e isa ArgumentError && throw(ApiError(400, e.msg))
            rethrow()
        end
    else
        try
            read_project(target)
        catch e
            e isa ApiError && rethrow()
            throw(ApiError(400, "can't open the upload: " * first(sprint(showerror, e), 2000)))
        end
    end
    set_project!(s, project; by)
end

# ---------------------------------------------------------------------------
# the project as a .zip

const _DATA_REF_RE = Regex("['\"]([^'\"\\n\\r]+\\.(?:" * join((e[2:end] for e in DATA_EXTENSIONS), "|") * "))['\"]", "i")

"""
    project_zip(project) -> Vector{UInt8}

The project as a .zip: the DSL files a save would write and its `.studio.json`, in a
folder named after the model, from the document as it is now (unsaved changes
included). A project with a folder also brings its data files: those next to it,
`names.tsv`, and those its code names by a relative path, also above its folder
(`../inputs.xlsx`: the project then goes as many folders down in the .zip).
"""
function project_zip(project::AbstractDict)
    is_python(project) && return _python_zip(project)
    is_mtk(project) && return _mtk_zip(project)
    name = project["name"]
    texts = generate_code(project)
    texts["$name.studio.json"] = layout_json(project["layout"])
    dir = project["path"]
    extra = String[]                       # absolute paths of data files
    if dir isa AbstractString && isdir(dir)
        dir = realpath(dir)
        for f in readdir(dir)
            p = joinpath(dir, f)
            isfile(p) && !islink(p) && (_isdata(f) || f == "names.tsv") && !haskey(texts, f) && push!(extra, p)
        end
        for t in values(texts), m in eachmatch(_DATA_REF_RE, t)
            r = m[1]
            isabspath(r) && continue
            p = normpath(joinpath(dir, r))
            isfile(p) && !islink(p) && push!(extra, p)
        end
        unique!(extra)
    end
    base = dir isa AbstractString && !isempty(extra) ? _common_dir(dir, extra) : nothing
    prefix = base === nothing || base == dir ? name : joinpath(name, relpath(dir, base))
    io = IOBuffer()
    ZipWriter(io) do w
        for rel in sort!(collect(keys(texts)))
            _zipfile(w, _zipname(prefix, rel), codeunits(texts[rel]))
        end
        for p in extra
            try
                _zipfile(w, _zipname(name, relpath(p, base)), read(p))
            catch e
                @debug "left out of the zip" p exception = e
            end
        end
    end
    return take!(io)
end

# A Python PySD model goes as it is: its .py, the files PySD wrote beside it (`_subscripts_<stem>.json`,
# `modules_<stem>/`), the data files next to it, and the drawing as `<stem>.studio.json`.
function _python_zip(project::AbstractDict)
    file = project["python"]["file"]
    dir, stem = dirname(file), splitext(basename(file))[1]
    files = String[file]
    for f in readdir(dir)
        p = joinpath(dir, f)
        (isfile(p) && !islink(p) && (_isdata(f) || startswith(f, "_subscripts_" * stem))) && push!(files, p)
    end
    mods = joinpath(dir, "modules_" * stem)
    if isdir(mods) && !islink(mods)
        for (root, _, fs) in walkdir(mods), f in fs
            p = joinpath(root, f)
            isfile(p) && !islink(p) && (endswith(f, ".py") || endswith(f, ".json")) && push!(files, p)
        end
    end
    io = IOBuffer()
    ZipWriter(io) do w
        for p in unique!(files)
            _zipfile(w, _zipname(stem, relpath(p, dir)), read(p))
        end
        _zipfile(w, _zipname(stem, stem * ".studio.json"), codeunits(layout_json(project["layout"])))
    end
    return take!(io)
end

# a ModelingToolkit model as a .zip: its files, the data files next to it and its layout
function _mtk_zip(project::AbstractDict)
    file = project["mtk"]["file"]
    dir, stem = dirname(file), splitext(basename(file))[1]
    files = String[joinpath(dir, f) for f in project["mtk"]["files"]]
    src = project["mtk"]["source"]
    src isa AbstractString && isfile(src) && push!(files, src)          # what Convert translates
    for f in readdir(dir)
        p = joinpath(dir, f)
        isfile(p) && !islink(p) && (_isdata(f) || endswith(f, "_data.json")) && push!(files, p)
    end
    io = IOBuffer()
    ZipWriter(io) do w
        for p in unique!(files)
            _zipfile(w, _zipname(stem, relpath(p, dir)), read(p))
        end
        _zipfile(w, _zipname(stem, stem * ".studio.json"), codeunits(layout_json(project["layout"])))
    end
    return take!(io)
end

function _zipfile(w, name, data)
    zip_newfile(w, name; compress = true)
    write(w, data)
    zip_commitfile(w)
end

_zipname(prefix, rel) = join(splitpath(joinpath(prefix, rel)), '/')

# the deepest folder holding `dir` and every file (data named above the project's folder)
function _common_dir(dir, files)
    base = dir
    for f in files
        while !_inside(f, base)
            base = dirname(base)
        end
    end
    return base
end

# ---------------------------------------------------------------------------
# routes

route!("GET", "/api/files/info") do req, params, s
    Dict("workspace" => workspace(s), "limit" => upload_limit(s),
         "extensions" => sort!([UPLOAD_EXTENSIONS..., ".studio.json", ".json"]))
end

route!("POST", "/api/files/upload") do req, params, s
    q = query_params(req)
    name = get(q, "name", "")
    isempty(name) && throw(ApiError(400, "give the file's name: ?name="))
    data = req.body isa AbstractVector{UInt8} ? req.body : Vector{UInt8}(body_string(req))
    upload!(s, name, data; batch = get(q, "batch", nothing), into = get(q, "into", nothing))
end

route!("POST", "/api/files/open") do req, params, s
    b = json_body(req)
    open_upload!(s, get(b, "batch", nothing); file = get(b, "file", nothing), by = client_id(req))
end

route!("GET", "/api/project/export") do req, params, s
    p = lock(() -> s.project, s.lock)
    body = offload(() -> project_zip(p))
    HTTP.Response(200, ["Content-Type" => "application/zip", "Cache-Control" => "no-store",
                        "Content-Disposition" => "attachment; filename=\"$(p["name"]).zip\""], body)
end
