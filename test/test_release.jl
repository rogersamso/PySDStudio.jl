# Release: versions in step, compat bounds, the release assets (packing, the lazy artifact,
# the download on first start, the fallbacks) and the advice when the UI is missing.
const REPO = dirname(@__DIR__)
module ReleaseVersions; include(joinpath(dirname(@__DIR__), "release", "versions.jl")); end
module ReleaseAssets; include(joinpath(dirname(@__DIR__), "release", "make_assets.jl")); end
using TOML

@testset "release" begin
    @testset "versions agree" begin
        V = ReleaseVersions
        @test V.check_versions(REPO) == String[]
        mktempdir() do dir
            for (file, _, _) in V.VERSION_PLACES
                mkpath(dirname(joinpath(dir, file)))
                cp(joinpath(REPO, file), joinpath(dir, file); force = true)
            end
            # a Windows checkout has CRLF line endings: the versions are found all the same
            for (file, _, _) in V.VERSION_PLACES
                f = joinpath(dir, file)
                write(f, replace(read(f, String), "\r\n" => "\n", "\n" => "\r\n"))
            end
            @test V.check_versions(dir) == String[]
            V.set_version!(dir, "0.2.0")
            @test V.check_versions(dir) == String[] && V.check_versions(dir; expect = "0.2.0") == String[]
            @test all(x -> x[3] == "0.2.0", V.read_versions(dir))
            @test any(contains("not a release"), V.check_versions(dir; expect = "0.2.0-dev"))
            @test any(contains("not a version number"), V.check_versions(dir; expect = "two"))
            @test_throws ErrorException V.set_version!(dir, "two")
            # one place behind: named
            write(joinpath(dir, "mcp", "src", "tools.ts"), "export const VERSION = \"0.1.0\";\n")
            @test V.check_versions(dir) == ["mcp/src/tools.ts: VERSION is 0.1.0, not 0.2.0"]
            io = IOBuffer()
            @test V.main(String[]; root = dir, io) == 1 && contains(String(take!(io)), "tools.ts")
            @test V.main(["set", "0.3.0"]; root = dir, io) == 0
            @test V.main(["check", "0.3.0"]; root = dir, io) == 0 && contains(String(take!(io)), "versions agree: 0.3.0")
            @test V.main(["what"]; root = dir, io) == 2
            rm(joinpath(dir, "mcp", "src", "tools.ts"))
            @test V.check_versions(dir) == ["mcp/src/tools.ts: no VERSION"]
            @test_throws SystemError V.set_version!(dir, "0.4.0")
            rm(joinpath(dir, "Project.toml"))
            @test V.check_versions(dir) == ["Project.toml has no version"]
        end
    end

    @testset "compat bounds for every dependency (General registry)" begin
        proj = TOML.parsefile(joinpath(REPO, "Project.toml"))
        compat = proj["compat"]
        @test haskey(compat, "julia")
        for dep in [collect(keys(proj["deps"])); collect(keys(get(proj, "extras", Dict())))]
            @test haskey(compat, dep)
        end
    end

    @testset "release assets: packing, lazy artifact, download, fallbacks" begin
        depot = mktempdir()
        pushfirst!(DEPOT_PATH, depot)          # artifacts go into a throwaway depot
        try
            withenv("JULIA_PKG_SERVER" => "", "PYSDSTUDIO_UI" => nothing) do
                src = mktempdir()
                ui = joinpath(src, "dist"); mkpath(joinpath(ui, "assets"))
                write(joinpath(ui, "index.html"), "<!DOCTYPE html><title>test UI</title>")
                write(joinpath(ui, "assets", "app.js"), "console.log(1)")
                write(joinpath(ui, "THIRD_PARTY_LICENSES.txt"), "ui licences\n")
                mcp = joinpath(src, "pysdstudio-mcp.mjs"); write(mcp, "#!/usr/bin/env node\n")
                write(joinpath(src, "THIRD_PARTY_LICENSES.txt"), "mcp licences\n")
                license = joinpath(src, "LICENSE"); write(license, "MIT License\n")
                out = joinpath(src, "out")
                toml = joinpath(src, "Artifacts.toml")
                url = "file://" * replace(joinpath(out, "pysdstudio-assets-9.9.9.tar.gz"), '\\' => '/')
                r = ReleaseAssets.make_assets(; version = "9.9.9", url, ui, mcp, license, out, artifacts_toml = toml)
                @test isfile(r.tarball) && isfile(r.mcp)
                @test read(r.licenses, String) == "mcp licences\n" && basename(r.licenses) == "pysdstudio-mcp-9.9.9-THIRD_PARTY_LICENSES.txt"
                sums = read(joinpath(out, "SHA256SUMS"), String)
                @test contains(sums, r.sha256) && contains(sums, "pysdstudio-mcp-9.9.9.mjs") &&
                      contains(sums, "pysdstudio-mcp-9.9.9-THIRD_PARTY_LICENSES.txt")
                packed = ReleaseAssets.artifact_path(Base.SHA1(r.tree_hash))
                @test read(joinpath(packed, "LICENSE"), String) == "MIT License\n"
                @test read(joinpath(packed, "ui", "THIRD_PARTY_LICENSES.txt"), String) == "ui licences\n"
                @test read(joinpath(packed, "mcp", "THIRD_PARTY_LICENSES.txt"), String) == "mcp licences\n"
                meta = TOML.parsefile(toml)["pysdstudio_assets"]
                @test meta["lazy"] == true && meta["git-tree-sha1"] == r.tree_hash &&
                      only(meta["download"])["url"] == url && only(meta["download"])["sha256"] == r.sha256
                @test_throws ErrorException ReleaseAssets.make_assets(; version = "1", url, ui = src, mcp, license, out, artifacts_toml = toml)
                @test_throws ErrorException ReleaseAssets.make_assets(; version = "1", url, ui, mcp = joinpath(src, "no.mjs"), license, out, artifacts_toml = toml)
                @test_throws ErrorException ReleaseAssets.make_assets(; version = "1", url, ui, mcp, license = joinpath(src, "NO"), out, artifacts_toml = toml)
                nolic = joinpath(src, "nolic"); mkpath(nolic); nomcp = joinpath(nolic, "pysdstudio-mcp.mjs"); write(nomcp, "")
                @test_throws ErrorException ReleaseAssets.make_assets(; version = "1", url, ui, mcp = nomcp, license, out, artifacts_toml = toml)
                @test ReleaseAssets.main(["only-one"]; io = devnull) == 2

                nowhere = joinpath(src, "nowhere")
                look(; kw...) = P.find_ui(; env = "", local_dist = nowhere, artifacts_toml = toml, kw...)
                # packing installed it here already; remove it to see the first start of a user
                hash = Base.SHA1(r.tree_hash)
                ReleaseAssets.remove_artifact(hash)
                @test look(; download = false) === nothing
                @test P.assets_dir(; download = false, artifacts_toml = toml) === nothing
                found = look()                                       # downloads from the file:// URL
                @test found isa P.UISource && found.kind === :artifact
                @test read(joinpath(found.dir, "index.html"), String) == read(joinpath(ui, "index.html"), String)
                @test P._assets_version(dirname(found.dir)) == "9.9.9"
                @test look(; download = false).dir == found.dir     # now on this computer
                @test P.mcp_server(; artifacts_toml = toml, checkout = nowhere) ==
                      joinpath(dirname(found.dir), "mcp", "pysdstudio-mcp.mjs")

                # the order: PYSDSTUDIO_UI, then ui/dist of a checkout, then the artifact
                @test P.find_ui(; env = ui, local_dist = nowhere, artifacts_toml = toml).kind === :env
                @test P.find_ui(; env = "", local_dist = ui, artifacts_toml = toml) == P.UISource(abspath(ui), :local)
                @test (@test_logs (:warn, r"holds no index.html") P.find_ui(; env = nowhere, local_dist = ui, artifacts_toml = toml)).kind === :local
                # no Artifacts.toml (a checkout before the first release), or no entry in it
                @test P.find_ui(; env = "", local_dist = nowhere, artifacts_toml = joinpath(src, "none.toml")) === nothing
                write(joinpath(src, "other.toml"), "[something_else]\ngit-tree-sha1 = \"$(r.tree_hash)\"\n")
                @test P.assets_dir(; artifacts_toml = joinpath(src, "other.toml")) === nothing
                # a download that fails: a warning, no UI
                bad = joinpath(src, "bad.toml")
                write(bad, replace(read(toml, String), r.tree_hash => "0"^40, url => url * ".missing"))
                @test (@test_logs (:warn, r"couldn't download") match_mode = :any P.assets_dir(; artifacts_toml = bad)) === nothing

                # the MCP server of a checkout comes first: the bundle, else the tsc build
                co = joinpath(src, "checkout"); mkpath(joinpath(co, "mcp", "dist"))
                write(joinpath(co, "mcp", "dist", "index.js"), "")
                @test P.mcp_server(; artifacts_toml = toml, checkout = co) == joinpath(co, "mcp", "dist", "index.js")
                write(joinpath(co, "mcp", "dist", "pysdstudio-mcp.mjs"), "")
                @test P.mcp_server(; artifacts_toml = toml, checkout = co) == joinpath(co, "mcp", "dist", "pysdstudio-mcp.mjs")
                err = try P.mcp_server(; artifacts_toml = joinpath(src, "none.toml"), checkout = nowhere); "" catch e; sprint(showerror, e) end
                @test contains(err, "MCP server wasn't found") && contains(err, "npm run bundle")
                io = IOBuffer()
                P.mcp_config(io; server = "/opt/x y/pysdstudio-mcp.mjs")
                cfg = String(take!(io))
                @test contains(cfg, "claude mcp add") && contains(cfg, "codex mcp add") && contains(cfg, "\"/opt/x y/pysdstudio-mcp.mjs\"")

                # studio(): where the UI comes from, or how to get one; the server serves it or the advice page
                saved = P._UI[]
                try
                    @test (@test_logs (:warn, r"web interface wasn't found") P._locate_ui!(; env = "", local_dist = nowhere,
                                                                                         artifacts_toml = joinpath(src, "none.toml"))) === nothing
                    @test P._UI[] === nothing
                    P._UI[] = P.UISource(joinpath(nowhere, "gone"), :env)       # a folder deleted meanwhile: looked up again
                    withenv("PYSDSTUDIO_UI" => nowhere) do
                        (@test_logs (:warn, r"holds no index.html") P.ui_dir()) === nothing || return                        # a developer's ui/dist: nothing to check here
                        resp = @test_logs (:warn,) match_mode = :any P._static("/")
                        @test resp.status == 404 && contains(String(resp.body), "web interface is missing")
                    end
                    redirect_stdout(devnull) do
                        @test P._locate_ui!(; env = "", local_dist = nowhere, artifacts_toml = toml).kind === :artifact
                        @test P._locate_ui!(; env = ui, local_dist = nowhere, artifacts_toml = toml).kind === :env
                    end
                    resp = P._static("/assets/app.js")
                    @test resp.status == 200 && String(resp.body) == "console.log(1)"
                    @test String(P._static("/some/route").body) == read(joinpath(ui, "index.html"), String)
                    @test P._static("/../secret").status == 404
                finally
                    P._UI[] = saved
                end
            end
        finally
            popfirst!(DEPOT_PATH)
            rm(depot; recursive = true, force = true)
        end
    end
end
