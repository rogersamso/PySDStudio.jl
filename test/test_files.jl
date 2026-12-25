# Uploads into the workspace and the project as a .zip (src/files.jl), with the security
# cases: unsafe names, zip slip, links, oversized files and archives, wrong types, no token.
using ZipArchives: ZipWriter, ZipReader, zip_newfile, zip_commitfile, zip_names, zip_readentry, zip_mkdir

function _zip(entries; check_names = true)
    io = IOBuffer()
    ZipWriter(io; check_names) do w
        for (n, d) in entries
            endswith(n, "/") ? zip_mkdir(w, n) : (zip_newfile(w, n; compress = true); write(w, d); zip_commitfile(w))
        end
    end
    take!(io)
end

_status(f) = try
    f()
    nothing
catch e
    e isa P.ApiError ? e.status : rethrow()
end

const TEACUP_JL = read(joinpath(DSL, "teacup", "teacup.jl"), String)

@testset "files: uploads and downloads" begin
    ws = mktempdir()
    s = P.Session()
    P.configure_files!(s; workspace = ws, upload_limit = 10_000)
    @test P.workspace(s) == abspath(ws) && P.upload_limit(s) == 10_000
    @test_throws ArgumentError P.configure_files!(P.Session(); upload_limit = 0)
    @test P.workspace(P.Session()) == P.default_workspace()
    @test P.upload_limit(P.Session()) == P.DEFAULT_UPLOAD_LIMIT

    @testset "names" begin
        @test P.upload_parts("teacup/teacup.jl") == ["teacup", "teacup.jl"]
        @test P.upload_parts("a\\b.csv") == ["a", "b.csv"]
        @test P.upload_parts("dir/") == ["dir"]
        for bad in ("", "/etc/passwd", "../x.jl", "a/../../x.jl", "a/./b.jl", "C:x.jl", "c:\\x.jl", "a\0b.jl",
                    "a\nb.jl", "a:b.jl", "a|b.csv", join(fill("d", 40), '/'), "x"^300 * ".jl")
            @test _status(() -> P.upload_parts(bad)) == 400
        end
        @test all(P.upload_allowed, ["m.mdl", "M.XMILE", "a.stmx", "a.jl", "Project.toml", "m.studio.json",
                                     "d.xlsx", "d.csv", "d.nc", "p.zip"])
        @test !any(P.upload_allowed, ["x.json", "x.sh", "x.exe", "x", "x.so", "x.html"])
        @test P._hidden(["a", ".git", "x"]) && P._hidden(["__MACOSX", "a.jl"]) && !P._hidden(["a", "b.jl"])
    end

    @testset "one file, batches" begin
        r = P.upload!(s, "teacup.jl", Vector{UInt8}(TEACUP_JL))
        @test occursin(r"^[0-9a-f]{16}$", r["batch"]) && r["files"] == ["teacup.jl"] && isempty(r["skipped"])
        @test r["folder"] == joinpath(realpath(ws), r["batch"])
        @test read(joinpath(r["folder"], "teacup.jl"), String) == TEACUP_JL
        # a second file joins the batch; the same name again is replaced, inside the batch
        r2 = P.upload!(s, "data/inputs.csv", Vector{UInt8}("a,b\n1,2\n"); batch = r["batch"])
        @test r2["batch"] == r["batch"] && isfile(joinpath(r["folder"], "data", "inputs.csv"))
        P.upload!(s, "data/inputs.csv", Vector{UInt8}("a\n"); batch = r["batch"])
        @test read(joinpath(r["folder"], "data", "inputs.csv"), String) == "a\n"
        # batches are names the engine made: nothing else
        @test _status(() -> P.upload!(s, "x.csv", UInt8[]; batch = "../../etc")) == 400
        @test _status(() -> P.upload!(s, "x.csv", UInt8[]; batch = "ABCDEF0123456789")) == 400
        @test _status(() -> P.open_upload!(s, "0123456789abcdef")) == 404
        @test _status(() -> P.open_upload!(s, nothing)) == 400
        # wrong types, hidden files, too large, traversal
        @test _status(() -> P.upload!(s, "evil.sh", UInt8[])) == 415
        @test _status(() -> P.upload!(s, ".bashrc.jl", UInt8[])) == 400
        @test _status(() -> P.upload!(s, "big.csv", zeros(UInt8, 10_001))) == 413
        @test _status(() -> P.upload!(s, "../../outside.jl", UInt8[])) == 400
        @test _status(() -> P.upload!(s, "/tmp/outside.jl", UInt8[])) == 400
        @test _status(() -> P.upload!(s, "x.csv", UInt8[]; into = "elsewhere")) == 400
        @test !ispath(joinpath(dirname(ws), "outside.jl"))
        # a link inside the batch must not lead the write outside it
        if !Sys.iswindows()
            outside = mktempdir()
            symlink(outside, joinpath(r["folder"], "link"))
            @test _status(() -> P.upload!(s, "link/x.csv", UInt8[1]; batch = r["batch"])) == 400
            symlink(joinpath(outside, "f.csv"), joinpath(r["folder"], "f.csv"))
            @test _status(() -> P.upload!(s, "f.csv", UInt8[1]; batch = r["batch"])) == 400
            @test isempty(readdir(outside))
        end
    end

    @testset "zip" begin
        ok = _zip(["teacup/" => "", "teacup/teacup.jl" => TEACUP_JL, "teacup/inputs.xlsx" => "x",
                   "teacup/.DS_Store" => "x", "__MACOSX/teacup/._teacup.jl" => "x", "teacup/run.sh" => "x",
                   "teacup/inner.zip" => "x"])
        r = P.upload!(s, "teacup.zip", ok)
        @test sort(r["files"]) == ["teacup/inputs.xlsx", "teacup/teacup.jl"]
        @test sort(r["skipped"]) == ["__MACOSX/teacup/._teacup.jl", "teacup/.DS_Store", "teacup/inner.zip", "teacup/run.sh"]
        @test !isfile(joinpath(r["folder"], "teacup", "run.sh"))
        p = P.open_upload!(s, r["batch"]; by = "ui-test")
        @test p["name"] == "teacup" && p["path"] == joinpath(r["folder"], "teacup")
        @test s.project === p

        # zip slip: nothing at all is written
        for evil in ("../evil.jl", "a/../../evil.jl", "/tmp/evil.jl")
            z = _zip(["fine.jl" => "x", evil => "x"]; check_names = false)
            @test _status(() -> P.upload!(s, "evil.zip", z)) == 400
        end
        @test !ispath(joinpath(dirname(ws), "evil.jl"))
        @test all(b -> !isfile(joinpath(ws, b, "fine.jl")), readdir(ws))
        # an archive that unpacks to too much (a zip bomb), too many entries, not a zip
        bomb = _zip(["a.csv" => repeat("0", 25_000), "b.csv" => repeat("0", 25_000)])
        @test length(bomb) < 10_000
        @test _status(() -> P.upload!(s, "bomb.zip", bomb)) == 413
        many = _zip(["f$i.csv" => "" for i in 1:(P.ZIP_MAX_ENTRIES + 1)])
        s2 = P.Session()
        P.configure_files!(s2; workspace = ws)
        @test _status(() -> P.upload!(s2, "many.zip", many)) == 400
        @test _status(() -> P.upload!(s, "junk.zip", Vector{UInt8}("not a zip"))) == 400
    end

    @testset "what an upload opens" begin
        d = mktempdir()
        @test _status(() -> P.upload_target(d)) == 400
        write(joinpath(d, "notes.csv"), "x")
        e = try P.upload_target(d) catch e; e end
        @test e.status == 400 && occursin("no model", e.msg)
        mkpath(joinpath(d, "a")); mkpath(joinpath(d, "b"))
        write(joinpath(d, "a", "a.jl"), TEACUP_JL); write(joinpath(d, "b", "b.jl"), TEACUP_JL)
        e = try P.upload_target(d) catch e; e end
        @test e.status == 400 && sort(e.details) == ["a", "b"]
        mkpath(joinpath(d, "a", "deeper")); write(joinpath(d, "a", "deeper", "c.jl"), TEACUP_JL)
        write(joinpath(d, "b", "b.studio.json"), "{}")
        @test P.upload_target(d) == joinpath(d, "b")          # a layout first, then the shallowest
        write(joinpath(d, "m1.mdl"), ""); write(joinpath(d, "m2.xmile"), "")
        e = try P.upload_target(d) catch e; e end
        @test e.status == 400 && e.details == ["m1.mdl", "m2.xmile"]
        rm(joinpath(d, "m2.xmile"))
        @test P.upload_target(d) == joinpath(d, "m1.mdl")

        # a chosen file; a file that isn't there; a project that doesn't read
        r = P.upload!(s, "proj/teacup.jl", Vector{UInt8}(TEACUP_JL))
        P.upload!(s, "other/broken.jl", Vector{UInt8}("x = Model(nothing_here)"); batch = r["batch"])
        @test P.open_upload!(s, r["batch"]; file = "proj/teacup.jl")["name"] == "teacup"
        @test _status(() -> P.open_upload!(s, r["batch"]; file = "nope.jl")) == 404
        @test _status(() -> P.open_upload!(s, r["batch"]; file = "../x")) == 400
        @test _status(() -> P.open_upload!(s, r["batch"]; file = 3)) == 400
        @test _status(() -> P.open_upload!(s, r["batch"]; file = "other")) == 400
    end

    @testset "an .mdl model is imported" begin
        fix = joinpath(DSL, "teacup", "teacup.jl")
        bin = mktempdir()
        py = joinpath(bin, "fakepython")
        # a stand-in for Python PySD's translator: writes <stem>_dsl/teacup.jl, prints its path
        write(py, """#!/bin/sh
                  stem="\${3%.*}"; mkdir -p "\${stem}_dsl"; cp "$fix" "\${stem}_dsl/teacup.jl"; echo "\${stem}_dsl/teacup.jl"
                  """)
        chmod(py, 0o755)
        r = P.upload!(s, "teacup.mdl", read(joinpath(@__DIR__, "models", "mdl", "teacup.mdl")))
        if !Sys.iswindows()
            p = withenv("PYSDSTUDIO_PYTHON" => py) do
                P.open_upload!(s, r["batch"])
            end
            @test p["name"] == "teacup" && p["dirty"] && startswith(p["path"], joinpath(r["folder"], ".import"))
            # opening the upload again imports the one model again (not its copy in .import/)
            p2 = withenv(() -> P.open_upload!(s, r["batch"]), "PYSDSTUDIO_PYTHON" => py)
            @test p2["name"] == "teacup"
        end
        e = try withenv(() -> P.open_upload!(s, r["batch"]), "PYSDSTUDIO_PYTHON" => "/nonexistent/python") catch e; e end
        @test e isa P.ApiError && e.status == 422
    end

    @testset "data into an uploaded project" begin
        r = P.upload!(s, "teacup/teacup.jl", Vector{UInt8}(TEACUP_JL))
        P.open_upload!(s, r["batch"])
        a = P.upload!(s, "inputs.xlsx", UInt8[1, 2]; into = "project")
        @test a["folder"] == joinpath(r["folder"], "teacup") && isfile(joinpath(a["folder"], "inputs.xlsx"))
        @test _status(() -> P.upload!(s, "model.jl", UInt8[]; into = "project")) == 400
        P.set_project!(s, P.read_project(joinpath(DSL, "teacup")))        # not in the workspace
        @test _status(() -> P.upload!(s, "inputs.xlsx", UInt8[]; into = "project")) == 409
        P.set_project!(s, P.empty_project("fresh"))                          # no folder
        @test _status(() -> P.upload!(s, "inputs.xlsx", UInt8[]; into = "project")) == 409
    end

    @testset "a Python PySD model: uploaded, opened read-only, downloaded as its own files" begin
        py = get(ENV, "PYSDSTUDIO_PYTHON", "python3")
        @test P.upload_allowed("teacup.py") && P.upload_allowed("_subscripts_teacup.json") &&
              P.upload_allowed("modules_m/_modules.json") && !P.upload_allowed("other.json")
        if Sys.which(py) === nothing && !isfile(py)
            @warn "no Python ($py): Python upload test skipped"
        else
            fx = joinpath(@__DIR__, "fixtures", "python")
            s3 = P.Session()
            P.configure_files!(s3; workspace = mktempdir())
            r = P.upload!(s3, "modules.py", read(joinpath(fx, "modules.py")))
            for (root, _, fs) in walkdir(joinpath(fx, "modules_modules")), f in fs
                P.upload!(s3, relpath(joinpath(root, f), fx), read(joinpath(root, f)); batch = r["batch"])
            end
            p = P.open_upload!(s3, r["batch"]; by = "ui-test")
            @test P.is_python(p) && p["name"] == "modules"
            @test length(p["doc"]["components"]) > 1                       # the split views found their modules
            z = ZipReader(P.project_zip(p))
            names = zip_names(z)
            @test "modules/modules.py" in names && "modules/modules.studio.json" in names
            @test "modules/modules_modules/_modules.json" in names
            @test any(n -> startswith(n, "modules/modules_modules/energy/"), names)
            @test !any(n -> endswith(n, ".jl"), names)                     # no DSL made up from Python code
            P.upload!(s3, "teacup.py", read(joinpath(fx, "teacup.py")); batch = r["batch"])
            @test _status(() -> P.open_upload!(s3, r["batch"])) == 400     # two models: choose one
            @test P.open_upload!(s3, r["batch"]; file = "teacup.py")["name"] == "teacup"
            P.upload!(s3, "broken.py", Vector{UInt8}("def (:"); batch = r["batch"])
            @test _status(() -> P.open_upload!(s3, r["batch"]; file = "broken.py")) == 400
        end
    end

    @testset "the project as a zip" begin
        # a project without a folder: its DSL files and layout, from the document
        p = P.read_project(joinpath(DSL, "teacup"))
        p["path"] = nothing
        z = ZipReader(P.project_zip(p))
        @test sort(zip_names(z)) == sort(["teacup/" * k for k in [keys(P.generate_code(p))..., "teacup.studio.json"]])
        @test String(zip_readentry(z, "teacup/teacup.studio.json")) == P.layout_json(p["layout"])
        # with data next to it and named above its folder: the project goes one folder down
        root = mktempdir()
        proj = joinpath(root, "work", "teacup")
        mkpath(proj); mkpath(joinpath(root, "work", "data"))
        cp(joinpath(DSL, "teacup", "teacup.jl"), joinpath(proj, "teacup.jl"))
        write(joinpath(proj, "local.csv"), "a\n1\n"); write(joinpath(proj, "names.tsv"), "x\ty\n")
        write(joinpath(proj, "notes.txt.bak"), "skip me")
        write(joinpath(root, "work", "data", "inputs.xlsx"), "xlsx")
        q = P.read_project(proj)
        push!(q["doc"]["inputs"], Dict{String,Any}("name" => "scenario", "file" => "../data/inputs.xlsx", "sheet" => "S"))
        names = zip_names(ZipReader(P.project_zip(q)))
        @test "teacup/teacup/teacup.jl" in names && "teacup/teacup/teacup.studio.json" in names
        @test "teacup/teacup/local.csv" in names && "teacup/teacup/names.tsv" in names
        @test "teacup/data/inputs.xlsx" in names && !any(n -> endswith(n, ".bak"), names)
        # without data above it, the folder is the model's
        pop!(q["doc"]["inputs"])
        names = zip_names(ZipReader(P.project_zip(q)))
        @test "teacup/teacup.jl" in names && "teacup/local.csv" in names
        # the round trip: the zip uploads back and opens as the same model
        back = P.upload!(s, "teacup.zip", P.project_zip(q))
        @test P.open_upload!(s, back["batch"])["doc"]["variables"] == q["doc"]["variables"]
        a = abspath(joinpath("/", "a"))                         # "/a", or "D:\\a" on Windows
        @test P._common_dir(joinpath(a, "b", "c"), [joinpath(a, "b", "c", "x"), joinpath(a, "y", "z")]) == a
    end

    @testset "HTTP: token, upload, open, download" begin
        s0 = P.session()
        P.set_project!(s0, P.read_project(joinpath(DSL, "teacup")))
        ws2 = mktempdir()
        server = P.studio(; port = 0, open = false, wait = false, token = "secret", info_file = nothing,
                          warmup = false, workspace = ws2, upload_limit = 50_000)
        try
            url = "http://127.0.0.1:$(HTTP.port(server))"
            auth = ["Authorization" => "Bearer secret"]
            body(r) = JSON3.read(String(copy(r.body)))
            up(q, data; h = auth) = HTTP.post("$url/api/files/upload?$q", h, data; status_exception = false)
            # no token, a token in the query (uploads need the header), a wrong one
            @test up("name=teacup.jl", TEACUP_JL; h = []).status == 401
            @test up("name=teacup.jl&token=secret", TEACUP_JL; h = []).status == 401
            @test up("name=teacup.jl", TEACUP_JL; h = ["Authorization" => "Bearer nope"]).status == 401
            @test isempty(readdir(ws2))
            @test body(HTTP.get("$url/api/files/info", auth)).limit == 50_000
            @test body(HTTP.get("$url/api/files/info", auth)).workspace == abspath(ws2)
            @test up("", TEACUP_JL).status == 400
            @test up("name=..%2F..%2Fevil.jl", TEACUP_JL).status == 400
            @test up("name=evil.exe", "x").status == 415
            @test up("name=big.csv", zeros(UInt8, 50_001)).status == 413
            r = up("name=teacup%2Fteacup.jl", TEACUP_JL)
            @test r.status == 200
            b = body(r)
            @test b.files == ["teacup/teacup.jl"]
            o = HTTP.post("$url/api/files/open", vcat(auth, ["Content-Type" => "application/json", "X-Client" => "ui-x"]),
                          JSON3.write(Dict("batch" => b.batch)); status_exception = false)
            @test o.status == 200 && body(o).name == "teacup" && startswith(body(o).path, realpath(ws2))
            # the download takes the token in the query: a plain link, no header
            d = HTTP.get("$url/api/project/export?token=secret"; status_exception = false)
            @test d.status == 200 && HTTP.header(d, "Content-Type") == "application/zip"
            @test occursin("teacup.zip", HTTP.header(d, "Content-Disposition"))
            @test "teacup/teacup.jl" in zip_names(ZipReader(d.body))
            @test HTTP.get("$url/api/project/export"; status_exception = false).status == 401
            @test HTTP.get("$url/api/project/export?token=wrong"; status_exception = false).status == 401
        finally
            P.stop_studio(s0)
        end
    end
end
