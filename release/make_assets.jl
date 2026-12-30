# Packs the release assets and binds them in Artifacts.toml (docs/src/dev/release.md):
#
#   julia release/make_assets.jl VERSION URL [OUT]
#
# VERSION  the release, e.g. 0.1.0
# URL      where the tarball will be downloaded from: the asset of the GitHub release
#          assets-vVERSION, https://github.com/<owner>/PySDStudio.jl/releases/download/assets-vVERSION/pysdstudio-assets-VERSION.tar.gz
# OUT      the folder for the files to attach to that release (default build/release)
#
# Needs the built UI (ui/dist: `npm run build` in ui/) and the bundled MCP server
# (mcp/dist/pysdstudio-mcp.mjs: `npm run bundle` in mcp/), each with the licences of the
# packages it includes (THIRD_PARTY_LICENSES.txt beside it, which those commands write:
# release/third_party_licenses.mjs). Writes into OUT
#   pysdstudio-assets-VERSION.tar.gz   ui/ (the built UI, with its THIRD_PARTY_LICENSES.txt),
#                                      mcp/pysdstudio-mcp.mjs and mcp/THIRD_PARTY_LICENSES.txt,
#                                      LICENSE (PySDStudio's), VERSION
#   pysdstudio-mcp-VERSION.mjs         the MCP server alone, for people who don't use Julia's copy
#   pysdstudio-mcp-VERSION-THIRD_PARTY_LICENSES.txt   the licences that go with it
#   SHA256SUMS
# and binds the tarball as the lazy artifact `pysdstudio_assets` in Artifacts.toml (its git
# tree hash and SHA-256, the URL): an installed PySDStudio downloads it on its first start.
#
# Only standard libraries: it runs with a bare `julia`.
using Pkg.Artifacts, SHA

const ASSETS_ARTIFACT = "pysdstudio_assets"
const MCP_FILE = "pysdstudio-mcp.mjs"
const LICENSES_FILE = "THIRD_PARTY_LICENSES.txt"

"""
    make_assets(; version, url, ui, mcp, license, out, artifacts_toml) -> NamedTuple

Pack `ui` (a built UI folder), `mcp` (the bundled MCP server) and `license`
(PySDStudio's LICENSE) as the release assets of `version` into `out`, and bind
the tarball, to be downloaded from `url`, in `artifacts_toml`. `ui` and the
folder of `mcp` must each hold the THIRD_PARTY_LICENSES.txt of their bundle.
Returns `(; tree_hash, sha256, tarball, mcp, licenses)`.
"""
function make_assets(; version::AbstractString, url::AbstractString, ui::AbstractString,
                     mcp::AbstractString, license::AbstractString, out::AbstractString,
                     artifacts_toml::AbstractString)
    isfile(joinpath(ui, "index.html")) || error("$ui holds no built UI (index.html): run `npm run build` in ui/")
    isfile(mcp) || error("$mcp is missing: run `npm run bundle` in mcp/")
    mcp_licenses = joinpath(dirname(mcp), LICENSES_FILE)
    for f in (joinpath(ui, LICENSES_FILE), mcp_licenses)
        isfile(f) || error("$f is missing: `npm run build` in ui/ and `npm run bundle` in mcp/ write it")
    end
    isfile(license) || error("$license is missing")
    tree = create_artifact() do dir
        cp(ui, joinpath(dir, "ui"))
        mkpath(joinpath(dir, "mcp"))
        cp(mcp, joinpath(dir, "mcp", MCP_FILE))
        cp(mcp_licenses, joinpath(dir, "mcp", LICENSES_FILE))
        cp(license, joinpath(dir, "LICENSE"))
        write(joinpath(dir, "VERSION"), version, "\n")
    end
    mkpath(out)
    tarball = joinpath(out, "pysdstudio-assets-$version.tar.gz")
    sha = archive_artifact(tree, tarball)
    mcp_out = joinpath(out, "pysdstudio-mcp-$version.mjs")
    cp(mcp, mcp_out; force = true)
    licenses_out = joinpath(out, "pysdstudio-mcp-$version-$LICENSES_FILE")
    cp(mcp_licenses, licenses_out; force = true)
    open(joinpath(out, "SHA256SUMS"), "w") do io
        for f in (tarball, mcp_out, licenses_out)
            println(io, bytes2hex(open(sha256, f)), "  ", basename(f))
        end
    end
    bind_artifact!(artifacts_toml, ASSETS_ARTIFACT, tree; download_info = [(url, sha)], lazy = true, force = true)
    return (; tree_hash = string(tree), sha256 = sha, tarball, mcp = mcp_out, licenses = licenses_out)
end

function main(args = ARGS; root = dirname(@__DIR__), io = stdout)
    if !(2 <= length(args) <= 3)
        println(io, "usage: julia release/make_assets.jl VERSION URL [OUT]")
        return 2
    end
    r = make_assets(; version = args[1], url = args[2], ui = joinpath(root, "ui", "dist"),
                    mcp = joinpath(root, "mcp", "dist", MCP_FILE), license = joinpath(root, "LICENSE"),
                    out = length(args) == 3 ? args[3] : joinpath(root, "build", "release"),
                    artifacts_toml = joinpath(root, "Artifacts.toml"))
    println(io, "assets: ", r.tarball, "\n  git-tree-sha1 ", r.tree_hash, "\n  sha256 ", r.sha256,
            "\nmcp: ", r.mcp, "\nArtifacts.toml: bound to ", args[2])
    return 0
end

if abspath(PROGRAM_FILE) == @__FILE__
    exit(main())
end
