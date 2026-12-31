@testset "HTTP server" begin
    s = P.session()
    P.set_project!(s, P.read_project(joinpath(DSL, "teacup")))
    v0 = s.project["version"]                  # continues from the session's previous project
    info = joinpath(mktempdir(), "server.json")
    server = P.studio(; port = 0, open = false, wait = false, token = "secret", info_file = info)
    try
        port = HTTP.port(server)
        url = "http://127.0.0.1:$port"
        j = JSON3.read(read(info, String))
        @test j.url == url && j.token == "secret" && j.pid == getpid()
        Sys.iswindows() || @test filemode(info) & 0o777 == 0o600   # no POSIX modes on Windows
        auth = ["Authorization" => "Bearer secret", "X-Client" => "ui-test", "Content-Type" => "application/json"]
        get(path; h = auth) = HTTP.get(url * path, h; status_exception = false)
        post(path, body; h = auth) = HTTP.post(url * path, h, JSON3.write(body); status_exception = false)
        body(r) = JSON3.read(String(copy(r.body)))

        @test get("/api/health"; h = []).status == 401
        @test get("/api/health?token=secret"; h = []).status == 401       # only events and export take ?token
        r = get("/api/health")
        @test r.status == 200 && body(r).ok
        @test body(get("/api/project")).name == "teacup"
        @test get("/api/nope").status == 404

        # events
        events = Channel{Any}(100)
        pings = Channel{Any}(100)
        P.KEEPALIVE_SECONDS[] = 0.5
        sse = @async try
            HTTP.open("GET", url * "/api/events?token=secret") do io
                buf = ""
                while !eof(io)
                    buf *= String(readavailable(io))
                    while (k = findfirst("\n\n", buf)) !== nothing
                        chunk, buf = buf[1:first(k)-1], buf[last(k)+1:end]
                        m = match(r"event: (\w+)\ndata: (.*)"s, chunk)
                        m === nothing && continue
                        m.captures[1] == "ping" ? put!(pings, JSON3.read(m.captures[2])) :
                            put!(events, (m.captures[1], JSON3.read(m.captures[2])))
                    end
                end
            end
        catch
        end
        timedwait(() -> length(s.clients) > 0, 10)
        @test length(s.clients) == 1
        # the stream pings with the project's version (clients detect dead streams and gaps)
        timedwait(() -> isready(pings), 10)
        @test take!(pings).version == s.project["version"]
        P.KEEPALIVE_SECONDS[] = 15.0

        r = post("/api/ops", Dict("ops" => [Dict("op" => "updateVariable", "id" => "room_temperature",
                                                   "set" => Dict("value" => "75"))]))
        @test r.status == 200 && body(r).version == v0 + 1
        @test body(r).patch.variables.room_temperature.value == "75"
        timedwait(() -> isready(events), 10)
        type, ev = take!(events)
        @test type == "ops" && ev.by == "ui-test" && ev.version == v0 + 1

        r = post("/api/ops", Dict("ops" => [Dict("op" => "deleteVariable", "id" => "nothere")]))
        @test r.status == 404 && haskey(body(r), :error)
        @test post("/api/ops", Dict("x" => 1)).status == 400
        @test HTTP.post(url * "/api/ops", auth, "not json"; status_exception = false).status == 400

        @test body(post("/api/undo", Dict())).version == v0 + 2
        @test only(v for v in body(get("/api/project")).doc.variables if v.id == "room_temperature").value == "70"
        @test body(post("/api/redo", Dict())).version == v0 + 3

        code = body(get("/api/project/code")).files
        @test occursin("room_temperature = 75", code[Symbol("cooling.jl")])

        @test body(post("/api/expr/deps", Dict("expr" => "room_temperature * k"))) ==
              JSON3.read("""{"deps":["room_temperature"],"unknown":["k"]}""")
        @test haskey(body(post("/api/expr/deps", Dict("expr" => "a +"))), :error)

        fs = get("/api/fs/list")
        @test fs.status == 200 && body(fs).path == realpath(homedir())
        @test body(fs).parent == dirname(realpath(homedir()))
        out = get("/api/fs/list?path=" * HTTP.escapeuri(dirname(realpath(homedir()))))  # outside home too
        @test out.status == 200 && body(out).path == dirname(realpath(homedir()))
        root = body(get("/api/fs/list?path=" * HTTP.escapeuri(Sys.iswindows() ? splitdrive(homedir())[1] * "\\" : "/")))
        @test root.parent === nothing                                               # a root has no parent

        @test length(body(get("/api/functions"))) > 40
        @test any(f -> f.name == "smooth" && haskey(f, :aka), body(get("/api/functions")))

        dir = mktempdir()
        r = post("/api/project/save", Dict("path" => dir))
        @test r.status == 200 && isfile(joinpath(dir, "teacup.jl"))
        @test !body(get("/api/project")).dirty
        timedwait(() -> length(collect(events.data)) >= 2, 10)
        @test any(e -> e[1] == "ops" && haskey(e[2].patch, :dirty) && e[2].patch.dirty == false, collect(events.data))

        r = post("/api/project/open", Dict("path" => joinpath(DSL, "regions")))
        @test r.status == 200 && body(r).name == "m"
        # opened without a layout file: the client's automatic placement leaves it clean, also after undo
        @test !body(r).dirty && isempty(body(r).layout.nodes)
        id = first(body(r).doc.variables).id
        r = post("/api/ops", Dict("ops" => [Dict("op" => "layout", "auto" => true,
                                                  "set" => Dict("nodes" => Dict(id => Dict("x" => 1, "y" => 2))))]))
        @test r.status == 200 && !haskey(body(r).patch, :dirty)
        @test !body(get("/api/project")).dirty
        vu = body(get("/api/project")).version
        @test body(post("/api/undo", Dict())).version == vu            # nothing to undo
        p = body(get("/api/project"))
        @test !p.dirty && p.layout.nodes[Symbol(id)].x == 1
        @test post("/api/project/open", Dict("path" => "/nonexistent")).status == 404
        r = post("/api/project/new", Dict("name" => "fresh"))
        @test body(r).name == "fresh" && length(body(r).doc.components) == 1
        @test post("/api/project/new", Dict("name" => "1x")).status == 400
        # (the open above sent one too: wait for the new project's own)
        timedwait(() -> any(e -> e[1] == "project" && e[2].name == "fresh", collect(events.data)), 10)
        pe = filter(e -> e[1] == "project", collect(events.data))
        @test !isempty(pe)
        # light event: version, name, path; the project itself is fetched with GET /api/project
        ev = last(pe)[2]
        @test ev.name == "fresh" && ev.by == "ui-test" && !haskey(ev, :project) && haskey(ev, :path)
        @test ev.version == body(get("/api/project")).version
        @test ev.version > first(pe)[2].version             # never goes backwards

        r = post("/api/check", Dict())
        @test r.status == 200 && body(r).ok
        @test get("/").status in (200, 404)
    finally
        P.stop_studio(s)
    end
end

@testset "save as a new name renames the model" begin
    s = P.Session()
    P.set_project!(s, P.read_project(joinpath(DSL, "teacup")))
    s.project["layout"]["nodes"]["teacup_temperature"] = Dict("x" => 1, "y" => 2)
    ch = P.subscribe!(s)
    root = mktempdir()
    dir = joinpath(root, "cup2")
    r = P.save_project!(s, dir; name = "cup2", by = "ui-test")
    @test r["name"] == "cup2" && r["path"] == dir
    @test s.project["name"] == "cup2" && s.project["path"] == dir && !s.project["dirty"]
    @test isfile(joinpath(dir, "cup2.jl")) && isfile(joinpath(dir, "cup2.studio.json"))
    @test !isfile(joinpath(dir, "teacup.jl"))
    @test occursin("cup2 = Model(", read(joinpath(dir, "cup2.jl"), String))
    type, json = take!(ch)
    ev = JSON3.read(json)
    @test type == "ops" && ev.patch.name == "cup2" && ev.patch.path == dir && ev.patch.dirty == false
    q = P.read_project(dir)                                  # opens as the new name, with its layout
    @test q["name"] == "cup2" && q["doc"] == s.project["doc"]
    @test q["layout"]["nodes"]["teacup_temperature"] == Dict("x" => 1, "y" => 2)

    # renaming in the project's own folder leaves one model there
    P.save_project!(s; name = "cup3")
    @test isfile(joinpath(dir, "cup3.jl")) && isfile(joinpath(dir, "cup3.studio.json"))
    @test !isfile(joinpath(dir, "cup2.jl")) && !isfile(joinpath(dir, "cup2.studio.json"))
    @test P.read_project(dir)["name"] == "cup3"

    # no name: the name stays; bad or taken names are refused
    P.save_project!(s, joinpath(root, "other"))
    @test s.project["name"] == "cup3" && isfile(joinpath(root, "other", "cup3.jl"))
    e = try P.save_project!(s; name = "1x") catch e; e end
    @test e isa P.ApiError && e.status == 400
    taken = first(s.project["doc"]["variables"])["name"]
    e = try P.save_project!(s; name = taken) catch e; e end
    @test e isa P.ApiError && e.status == 400 && s.project["name"] == "cup3"
end
