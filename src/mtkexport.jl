# Export → ModelingToolkit: the project as the ModelingToolkit code of PySD's
# MTK backend, written by PySD.jl's `write_mtk` from the model the project
# builds (unsaved edits included). The project stays the one edited; the
# written folder is a product, written again on each export, and opens here as
# a ModelingToolkit model.

"""
    mtk_export_name(project) -> String

The name of the written model: the project's, when it is a Julia name (the
file is `<name>.jl`).
"""
mtk_export_name(project::AbstractDict) = (n = String(project["name"]); Base.isidentifier(n) ? n : "model")

"""
    mtk_export_folder(project, path = nothing) -> String

Where the ModelingToolkit model is written: `path`, else `<name>_mtk` next to
the project.
"""
function mtk_export_folder(project::AbstractDict, path = nothing)
    path === nothing || return abspath(expanduser(String(path)))
    dir = get(project, "path", nothing)
    dir === nothing && throw(ApiError(409, "the model isn't saved yet: save it first, give a folder, or download the file"))
    return joinpath(dir, project["name"] * "_mtk")
end

"""
    write_mtk_project(project, folder) -> String

Write `project` as ModelingToolkit code in `folder` (`<name>.jl`, replaced if
it is there) and return the file's path. What PySD.jl can't write as
ModelingToolkit code yet, or a model that doesn't build, is an `ApiError`
(409, 422) saying so.
"""
function write_mtk_project(project::AbstractDict, folder::AbstractString)
    m = try
        build_model(project)
    catch e
        e isa BuildError && throw(ApiError(422, sprint(showerror, e)))
        rethrow()
    end
    try
        return Base.invokelatest(PySD.write_mtk, m, folder; name = mtk_export_name(project))
    catch e
        e isa ArgumentError && startswith(e.msg, "write_mtk: ") &&
            throw(ApiError(409, "can't be written as ModelingToolkit code: " * chopprefix(e.msg, "write_mtk: ")))
        rethrow()
    end
end

route!("POST", "/api/project/mtk") do req, params, s
    b = json_body(req)
    p = lock(() -> s.project, s.lock)
    is_translated(p) && throw(ApiError(409, is_mtk(p) ? "this is a ModelingToolkit model already" :
        "a Python PySD model can't be exported to ModelingToolkit: convert it to PySD.jl first"))
    save = get(b, "save", false) == true
    path = get(b, "path", nothing)
    path isa Union{Nothing,AbstractString} || throw(ApiError(400, "`path` is a folder path"))
    path isa AbstractString && isempty(path) && (path = nothing)
    name = mtk_export_name(p) * ".jl"
    if save || path !== nothing
        file = write_mtk_project(p, mtk_export_folder(p, path))
        return Dict{String,Any}("name" => name, "file" => file)
    end
    dir = mktempdir(; prefix = "pysdstudio_mtk_")
    try
        file = write_mtk_project(p, dir)
        return Dict{String,Any}("name" => name, "code" => read(file, String))
    finally
        rm(dir; recursive = true, force = true)
    end
end
