# Error responses of every route, auth, the UI's static files, event delivery, request bodies,
# starting the server with a project, and edge cases of operations and code generation.
# Requests go straight to `handle` (no network) except where the server itself is tested.

# a response's body as text (HTTP gives bytes or, for some responses, a String)
bodytext(r) = r.body isa AbstractString ? String(r.body) : String(copy(r.body))

function call(s, method, path, body = nothing; headers = ["Content-Type" => "application/json", "X-Client" => "t"])
    b = body === nothing ? UInt8[] : body isa AbstractString ? Vector{UInt8}(body) : Vector{UInt8}(JSON3.write(body))
    r = P.handle(s, HTTP.Request(method, path, headers, b))
    text = bodytext(r)
    data = startswith(text, "{") || startswith(text, "[") ? JSON3.read(text) : text
    return r.status, data
end
status(s, args...; kw...) = first(call(s, args...; kw...))

@testset "error responses" begin
    teacup() = P.Session(P.read_project(joinpath(DSL, "teacup")))

    @testset "routing and auth" begin
        s = teacup()
        @test status(s, "GET", "/api/health") == 200
        @test status(s, "POST", "/api/health") == 405
        @test status(s, "GET", "/api/nothing/here") == 404
        s.token = "tok"
        @test status(s, "GET", "/api/project") == 401
        @test status(s, "GET", "/api/project"; headers = ["Authorization" => "Bearer nope"]) == 401
        @test status(s, "GET", "/api/project"; headers = ["Authorization" => "Bearer tok"]) == 200
        # downloads (and the event stream) may carry the token in the address
        @test status(s, "GET", "/api/runs/nope/export?token=tok") == 404
        @test status(s, "GET", "/api/runs/nope/export?token=bad") == 401
    end

    @testset "project routes" begin
        s = teacup()
        @test status(s, "POST", "/api/project/new", Dict("name" => 3)) == 400
        @test status(s, "POST", "/api/project/new", Dict("name" => "not valid")) == 400
        @test status(s, "POST", "/api/project/open", Dict()) == 400
        @test status(s, "POST", "/api/project/open", Dict("path" => "/no/such/folder")) == 404
        st, e = call(s, "POST", "/api/project/open", Dict("path" => mktempdir()))     # a folder without a model
        @test st == 400 && occursin("can't open", e.error)
        s.project["path"] = nothing                                                  # (never write into the fixtures)
        @test status(s, "POST", "/api/project/save", Dict()) == 400                  # no folder yet
        @test status(s, "POST", "/api/project/save", Dict("path" => mktempdir(), "name" => "1x")) == 400
        @test status(s, "POST", "/api/project/import", Dict()) == 400
        st, e = call(s, "POST", "/api/project/import", Dict("path" => joinpath(mktempdir(), "none.mdl")))
        @test st in (400, 404)
        @test status(s, "POST", "/api/project/open", "not json") == 400
        @test status(s, "POST", "/api/project/open", "[1, 2]") == 400               # JSON, but not an object
    end

    @testset "ops, undo, expressions, check, files" begin
        s = teacup()
        @test status(s, "POST", "/api/ops", Dict("ops" => "x")) == 400
        st, e = call(s, "POST", "/api/ops", Dict("ops" => [1]))
        @test st == 400 && occursin("operation 1 is not an object", e.error)
        st, e = call(s, "POST", "/api/ops", Dict("ops" => [Dict("op" => "deleteVariable")]))
        @test st == 400 && occursin("missing field", e.error)
        st, e = call(s, "POST", "/api/ops", Dict("ops" => [Dict("op" => "frobnicate")]))
        @test st == 400
        @test status(s, "POST", "/api/undo") in (200, 400, 409)                     # nothing to undo: refused or a no-op
        @test status(s, "POST", "/api/expr/deps", Dict("expr" => 1)) == 400
        st, r = call(s, "POST", "/api/expr/deps", Dict("expr" => "  "))
        @test st == 200 && r.error == "empty expression"
        st, r = call(s, "POST", "/api/expr/deps", Dict("expr" => "a +", "component" => "cooling"))
        @test st == 200 && !isempty(r.error)
        st, r = call(s, "POST", "/api/check", Dict("units" => false))
        @test st == 200 && haskey(r, :ok)
        @test status(s, "GET", "/api/fs/list?path=/no/such/folder") == 404
        home = mktempdir(homedir(); prefix = ".pysdstudio-test-")
        try
            mkdir(joinpath(home, "sub")); touch(joinpath(home, "a.jl")); touch(joinpath(home, ".hidden"))
            st, r = call(s, "GET", "/api/fs/list?path=" * HTTP.escapeuri(home))
            @test st == 200
            @test sort([(e.name, e.dir) for e in r.entries]) == [("a.jl", false), ("sub", true)]
            if !Sys.iswindows()                                      # a folder you can't read: 403, said so
                chmod(joinpath(home, "sub"), 0o000)
                try
                    if !isreadable(joinpath(home, "sub"))                # (root reads any folder)
                        st, r = call(s, "GET", "/api/fs/list?path=" * HTTP.escapeuri(joinpath(home, "sub")))
                        @test st == 403 && occursin("can't read this folder", r.error)
                    end
                finally
                    chmod(joinpath(home, "sub"), 0o755)
                end
            end
        finally
            rm(home; recursive = true)
        end
    end

    @testset "runs routes" begin
        s = teacup()
        @test status(s, "POST", "/api/runs", Dict("name" => 1)) == 400
        @test status(s, "POST", "/api/runs", Dict("params" => [1])) == 400
        @test status(s, "POST", "/api/runs", Dict("params" => Dict("nope" => 1))) in (400, 404)
        st, e = call(s, "POST", "/api/runs", Dict("inputs" => Dict("scenario" => "x.xlsx")))
        @test st == 400 && occursin("{file, sheet}", e.error)
        st, e = call(s, "POST", "/api/runs", Dict("inputs" => Dict("scenario" => Dict("file" => "missing.xlsx", "sheet" => "S"))))
        @test st == 400 && occursin("no file", e.error)
        @test status(s, "GET", "/api/runs/nope") == 404
        @test status(s, "POST", "/api/runs/nope/series", Dict("ids" => "x")) == 400
        @test status(s, "POST", "/api/runs/nope/series", Dict("ids" => ["x"])) == 404
        @test status(s, "DELETE", "/api/runs/nope") == 404
        st, r = call(s, "GET", "/api/runs")
        @test st == 200 && r == []
    end

    @testset "a failing route answers 400 (bad argument) or 500 (bug), never crashes" begin
        P.route!((req, params, s) -> throw(ArgumentError("bad thing")), "GET", "/api/test/argument-error")
        P.route!((req, params, s) -> error("boom"), "GET", "/api/test/bug")
        s = teacup()
        st, e = call(s, "GET", "/api/test/argument-error")
        @test st == 400 && e.error == "bad thing"
        st, e = (@test_logs (:error, r"request failed") match_mode = :any call(s, "GET", "/api/test/bug"))
        @test st == 500 && occursin("boom", e.error)
        # a route may answer with its own response
        P.route!((req, params, s) -> HTTP.Response(204), "GET", "/api/test/raw")
        @test status(s, "GET", "/api/test/raw") == 204
    end
end

@testset "the UI's files" begin
    s = P.Session()
    dist = mktempdir()                       # a built UI, wherever find_ui found it (test_release.jl: where)
    mkpath(joinpath(dist, "assets"))
    write(joinpath(dist, "index.html"), "<!doctype html><title>PySDStudio</title>")
    write(joinpath(dist, "assets", "app-1.js"), "console.log(1)")
    saved = P._UI[]
    P._UI[] = P.UISource(dist, :env)
    try
        r = P.handle(s, HTTP.Request("GET", "/"))
        @test r.status == 200 && occursin("PySDStudio", bodytext(r))
        @test HTTP.header(r, "Cache-Control") == "no-cache"
        @test HTTP.header(r, "Content-Type") == "text/html; charset=utf-8"
        r = P.handle(s, HTTP.Request("GET", "/some/app/route"))        # the app's own routes get index.html
        @test r.status == 200
        r = P.handle(s, HTTP.Request("GET", "/assets/app-1.js"))
        @test r.status == 200 && occursin("immutable", HTTP.header(r, "Cache-Control"))
        @test P.handle(s, HTTP.Request("GET", "/../Project.toml")).status == 404
        # no UI anywhere: a page that says how to get one
        rm(dist; recursive = true)
        if P.find_ui(; download = false) === nothing
            r = P.handle(s, HTTP.Request("GET", "/"))
            @test r.status == 404 && occursin("web interface is missing", bodytext(r))
        end
    finally
        P._UI[] = saved
    end
end

@testset "events and request bodies" begin
    s = P.Session()
    live, gone = P.subscribe!(s), P.subscribe!(s)
    close(gone)
    P.emit!(s, "ping", Dict("version" => 1))
    @test length(s.clients) == 1                       # a closed client is dropped
    type, json = take!(live)
    @test type == "ping" && JSON3.read(json).version == 1

    @test P.body_string(HTTP.Request("POST", "/", [], "plain")) == "plain"
    data = Vector{UInt8}(JSON3.write(Dict("a" => 1)))
    streamed = HTTP.Request("POST", "/", [], HTTP.FixedLengthBody(IOBuffer(data), length(data)))
    @test P.json_body(streamed) == Dict("a" => 1)
    @test P.json_body(HTTP.Request("POST", "/", [], UInt8[])) == Dict{String,Any}()
end

@testset "the packages models load: a warning with the command" begin
    @test P.missing_model_packages(_ -> "somewhere") == String[]
    @test P.missing_model_packages(_ -> nothing) == ["Unitful", "DimensionalData"]
    @test P.missing_model_packages(p -> p == "Unitful" ? nothing : "x") == ["Unitful"]
    @test_logs (:warn, r"load Unitful and DimensionalData.*Pkg.add\(\[\"Unitful\", \"DimensionalData\"\]\)") @test P._advise_packages(["Unitful", "DimensionalData"])
    @test_logs (:warn, r"Add it to the environment: using Pkg; Pkg.add\(\[\"DimensionalData\"\]\)") P._advise_packages(["DimensionalData"])
    @test_logs @test !P._advise_packages(String[])
    @test P._advise_packages() == !isempty(P.missing_model_packages())
end

@testset "threads: advice once, offloaded work" begin
    @test P.thread_advice(1, 0)[1] === :warn && occursin("julia -t auto", P.thread_advice(1, 0)[2])
    @test P.thread_advice(4, 0)[1] === :info && occursin("-t auto,1", P.thread_advice(4, 0)[2])
    @test P.thread_advice(1, 1) === nothing && P.thread_advice(8, 1) === nothing
    @test P.thread_advice() === P.thread_advice(Threads.nthreads(:default), Threads.nthreads(:interactive))
    old = P._THREADS_ADVISED[]
    try
        P._THREADS_ADVISED[] = false
        @test_logs (:warn, r"one thread") @test P._advise_threads(P.thread_advice(1, 0))
        @test_logs @test !P._advise_threads(P.thread_advice(1, 0))     # once per session
        P._THREADS_ADVISED[] = false
        @test_logs (:info, r"no interactive thread") P._advise_threads(P.thread_advice(2, 0))
        P._THREADS_ADVISED[] = false
        @test !P._advise_threads(nothing) && !P._THREADS_ADVISED[]
    finally
        P._THREADS_ADVISED[] = old
    end
    @test P.offload(() -> 1 + 1) == 2
    e = try P.offload(() -> throw(P.ApiError(418, "teapot"))) catch e; e end
    @test e isa P.ApiError && e.status == 418                     # the error itself, not a TaskFailedException
end

@testset "studio() with a project, stopped twice" begin
    s = P.session()
    server = P.studio(; port = 0, open = false, wait = false, token = "t", info_file = nothing,
                      path = joinpath(DSL, "own_units"))
    try
        @test s.project["name"] == "own_units"
        r = HTTP.get("http://127.0.0.1:$(HTTP.port(server))/api/project", ["Authorization" => "Bearer t"])
        @test JSON3.read(bodytext(r)).name == "own_units"
    finally
        P.stop_studio(s)
    end
    @test P.stop_studio(s) === nothing
end

@testset "operation edge cases" begin
    base = P.read_project(joinpath(DSL, "teacup"))
    s = P.Session(deepcopy(base))
    ops!(ops...) = P.apply_ops!(s, collect(Any, ops); by = "test")
    var(id) = s.project["doc"]["variables"][P._findvar(s.project, id)]
    ops!(Dict("op" => "setDimension", "dimension" => Dict("name" => "region", "elements" => ["north", "south"])))
    ops!(Dict("op" => "addVariable", "variable" => Dict("name" => "share", "kind" => "auxiliary", "dims" => ["region"],
              "parts" => [Dict("selector" => "region = At(:north)", "equation" => "room_temperature * 2"),
                          Dict("selector" => "region = At(:south)", "equation" => "1")])))
    # renaming rewrites partial equations too
    ops!(Dict("op" => "renameVariable", "id" => "room_temperature", "newName" => "ambient"))
    @test var("share")["parts"][1]["equation"] == "ambient * 2"
    @test var("share")["parts"][2]["equation"] == "1"
    # an auxiliary turned into a stock keeps its expression as the rate
    ops!(Dict("op" => "addVariable", "variable" => Dict("name" => "level", "kind" => "auxiliary", "equation" => "ambient / 10")))
    ops!(Dict("op" => "updateVariable", "id" => "level", "set" => Dict("kind" => "stock")))
    @test var("level")["rate"] == "ambient / 10" && !haskey(var("level"), "equation")
    # giving a stock flows drops its rate
    ops!(Dict("op" => "updateVariable", "id" => "level", "set" => Dict("inflows" => ["heat_loss_to_room"])))
    @test !haskey(var("level"), "rate") && var("level")["inflows"] == ["heat_loss_to_room"]
    # bad limits and parts are refused
    e = try ops!(Dict("op" => "updateVariable", "id" => "level", "set" => Dict("limits" => [1]))) catch e; e end
    @test e isa P.ApiError && e.status == 400
    e = try ops!(Dict("op" => "updateVariable", "id" => "share", "set" => Dict("parts" => [Dict("selector" => 1)]))) catch e; e end
    @test e isa P.ApiError && e.status == 400
    # a component can't hand its variables to itself; it can delete them with it
    ops!(Dict("op" => "addComponent", "component" => Dict("id" => "extra", "name" => nothing, "metadata" => Dict())))
    ops!(Dict("op" => "moveToComponent", "ids" => ["share"], "component" => "extra"))
    e = try ops!(Dict("op" => "deleteComponent", "id" => "extra", "moveVariablesTo" => "extra")) catch e; e end
    @test e isa P.ApiError && e.status == 400
    ops!(Dict("op" => "deleteComponent", "id" => "extra"))
    @test P._findvar(s.project, "share") === nothing
end

@testset "code generation corners" begin
    p = P.read_project(joinpath(DSL, "teacup"))
    # time settings from variables, a unit defined from others, a layout with arrays
    p["doc"]["time"]["stop"] = "final_time"
    push!(p["doc"]["variables"], Dict{String,Any}("id" => "final_time", "name" => "final_time", "component" => "cooling",
                                                   "kind" => "parameter", "dims" => Any[], "unit" => "minute", "value" => "30"))
    push!(p["doc"]["units"], Dict{String,Any}("symbol" => "Cup", "name" => "Cup", "definition" => ""))
    push!(p["doc"]["units"], Dict{String,Any}("symbol" => "Mug", "name" => "Mug", "definition" => "2Cup"))
    p["layout"]["flows"]["heat_loss_to_room"] = Dict{String,Any}("points" => Any[Dict("x" => 1, "y" => 2), Dict("x" => 3, "y" => 4)])
    push!(p["layout"]["lenses"], Dict{String,Any}("id" => "l", "name" => "L", "query" => Dict{String,Any}("kind" => "loop", "ids" => Any["a", "b"])))
    files = P.generate_code(p)
    main = files["teacup.jl"]
    @test occursin("final_time", main) && occursin("time = (", main)
    @test occursin("@refunit Cup", files["units.jl"]) && occursin("@unit Mug \"Mug\"", files["units.jl"])
    js = P.layout_json(p["layout"])
    @test occursin("\"ids\": [\"a\", \"b\"]", js)
    @test occursin("\"points\": [\n", js)
    @test JSON3.read(js).flows.heat_loss_to_room.points[2].y == 4
end
