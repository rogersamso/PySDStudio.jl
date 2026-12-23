@testset "HTTP server" begin
    s = P.session()
    P.set_project!(s, P.read_project(joinpath(DSL, "teacup")))
    info = joinpath(mktempdir(), "server.json")
    server = P.studio(; port = 0, open = false, wait = false, token = "secret", info_file = info)
    try
        port = HTTP.port(server)
        url = "http://127.0.0.1:$port"
        j = JSON3.read(read(info, String))
        @test j.url == url && j.token == "secret" && j.pid == getpid()
        @test filemode(info) & 0o777 == 0o600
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
        sse = @async try
            HTTP.open("GET", url * "/api/events?token=secret") do io
                buf = ""
                while !eof(io)
                    buf *= String(readavailable(io))
                    while (k = findfirst("\n\n", buf)) !== nothing
                        chunk, buf = buf[1:first(k)-1], buf[last(k)+1:end]
                        m = match(r"event: (\w+)\ndata: (.*)"s, chunk)
                        m === nothing || put!(events, (m.captures[1], JSON3.read(m.captures[2])))
                    end
                end
            end
        catch
        end
        timedwait(() -> length(s.clients) > 0, 10)
        @test length(s.clients) == 1

        r = post("/api/ops", Dict("ops" => [Dict("op" => "updateVariable", "id" => "room_temperature",
                                                   "set" => Dict("value" => "75"))]))
        @test r.status == 200 && body(r).version == 1
        @test body(r).patch.variables.room_temperature.value == "75"
        timedwait(() -> isready(events), 10)
        type, ev = take!(events)
        @test type == "ops" && ev.by == "ui-test" && ev.version == 1

        r = post("/api/ops", Dict("ops" => [Dict("op" => "deleteVariable", "id" => "nothere")]))
        @test r.status == 404 && haskey(body(r), :error)
        @test post("/api/ops", Dict("x" => 1)).status == 400
        @test HTTP.post(url * "/api/ops", auth, "not json"; status_exception = false).status == 400

        @test body(post("/api/undo", Dict())).version == 2
        @test only(v for v in body(get("/api/project")).doc.variables if v.id == "room_temperature").value == "70"
        @test body(post("/api/redo", Dict())).version == 3

        code = body(get("/api/project/code")).files
        @test occursin("room_temperature = 75", code[Symbol("cooling.jl")])

        @test body(post("/api/expr/deps", Dict("expr" => "room_temperature * k"))) ==
              JSON3.read("""{"deps":["room_temperature"],"unknown":["k"]}""")
        @test haskey(body(post("/api/expr/deps", Dict("expr" => "a +"))), :error)

        fs = get("/api/fs/list")
        @test fs.status == 200 && body(fs).path == realpath(homedir())
        @test get("/api/fs/list?path=/etc").status == 403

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
        @test post("/api/project/open", Dict("path" => "/nonexistent")).status == 404
        r = post("/api/project/new", Dict("name" => "fresh"))
        @test body(r).name == "fresh" && length(body(r).doc.components) == 1
        @test post("/api/project/new", Dict("name" => "1x")).status == 400
        timedwait(() -> any(e -> e[1] == "project", collect(events.data)), 10)
        @test any(e -> e[1] == "project", collect(events.data))

        r = post("/api/check", Dict())
        @test r.status == 200 && body(r).ok
        @test get("/").status in (200, 404)
    finally
        P.stop_studio(s)
    end
end
