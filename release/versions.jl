# The version of PySDStudio lives in several files that must agree (docs/src/dev/release.md):
#   Project.toml, ui/package.json (+ lock), mcp/package.json (+ lock), mcp/src/tools.ts (VERSION)
#
#   julia release/versions.jl                 # check that they agree (exit 1 if not)
#   julia release/versions.jl check 0.1.0     # …and that they are 0.1.0, a release (CI of a release)
#   julia release/versions.jl set 0.1.0       # write 0.1.0 into all of them
#
# Only standard libraries: it runs with a bare `julia`, without the package's environment.

# (file, what, regex whose capture 1 is the version): the first match in the file is the one
const VERSION_PLACES = [
    ("Project.toml", "version", r"^version\s*=\s*\"([^\"]*)\""m),
    ("ui/package.json", "version", r"^  \"version\":\s*\"([^\"]*)\""m),
    ("ui/package-lock.json", "version", r"^  \"version\":\s*\"([^\"]*)\""m),
    ("ui/package-lock.json", "packages[\"\"].version", r"^    \"\": \{\r?\n(?:      .*\r?\n)*?      \"version\":\s*\"([^\"]*)\""m),
    ("mcp/package.json", "version", r"^  \"version\":\s*\"([^\"]*)\""m),
    ("mcp/package-lock.json", "version", r"^  \"version\":\s*\"([^\"]*)\""m),
    ("mcp/package-lock.json", "packages[\"\"].version", r"^    \"\": \{\r?\n(?:      .*\r?\n)*?      \"version\":\s*\"([^\"]*)\""m),
    ("mcp/src/tools.ts", "VERSION", r"^export const VERSION = \"([^\"]*)\""m),
]

"""
    read_versions(root) -> Vector{Tuple{String,String,Union{String,Nothing}}}

`(file, what, version)` for every place that holds the version (`nothing`
when the file or the field is missing).
"""
function read_versions(root::AbstractString)
    map(VERSION_PLACES) do (file, what, re)
        path = joinpath(root, file)
        m = isfile(path) ? match(re, read(path, String)) : nothing
        (file, what, m === nothing ? nothing : String(m.captures[1]))
    end
end

"""
    check_versions(root; expect = nothing) -> Vector{String}

The problems: places that are missing or don't hold the same version as
Project.toml (or `expect`, which must then be a release: no `-dev` suffix).
Empty when all is well.
"""
function check_versions(root::AbstractString; expect::Union{Nothing,AbstractString} = nothing)
    found = read_versions(root)
    want = expect === nothing ? found[1][3] : String(expect)
    problems = String[]
    want === nothing && return ["Project.toml has no version"]
    v = tryparse(VersionNumber, want)
    v === nothing && push!(problems, "`$want` is not a version number")
    expect !== nothing && v !== nothing && !isempty(v.prerelease) &&
        push!(problems, "`$want` is not a release version (it has a `-$(join(v.prerelease, "."))` suffix)")
    for (file, what, got) in found
        got === nothing && (push!(problems, "$file: no $what"); continue)
        got == want || push!(problems, "$file: $what is $got, not $want")
    end
    return problems
end

"""
    set_version!(root, version)

Write `version` into every place of [`VERSION_PLACES`](@ref).
"""
function set_version!(root::AbstractString, version::AbstractString)
    tryparse(VersionNumber, version) === nothing && error("`$version` is not a version number")
    for (file, _, re) in VERSION_PLACES
        path = joinpath(root, file)
        text = read(path, String)
        m = match(re, text)
        m === nothing && error("$file: no version found")
        a = m.offsets[1]                                # where the version starts (byte index)
        b = a + ncodeunits(m.captures[1])
        write(path, text[1:prevind(text, a)] * version * text[b:end])
    end
    return nothing
end

function main(args = ARGS; root = dirname(@__DIR__), io = stdout)
    if isempty(args) || args[1] == "check"
        problems = check_versions(root; expect = length(args) >= 2 ? args[2] : nothing)
        isempty(problems) && (println(io, "versions agree: ", read_versions(root)[1][3]); return 0)
        foreach(p -> println(io, p), problems)
        return 1
    elseif args[1] == "set" && length(args) == 2
        set_version!(root, args[2])
        println(io, "version set to ", args[2], " in ", join(unique(first.(VERSION_PLACES)), ", "))
        return 0
    end
    println(io, "usage: julia release/versions.jl [check [VERSION] | set VERSION]")
    return 2
end

if abspath(PROGRAM_FILE) == @__FILE__
    exit(main())
end
