# Runs: queue, status events, results, series, export (src/runs.jl).
using HTTP, JSON3, XLSX

const ARRAYS2D = joinpath(@__DIR__, "models", "dsl", "arrays2d")

call(s, method, path, body = nothing) = begin
    h, params = S.match_route(method, split(path, '?')[1])
    h === nothing && error("no route $method $path")
    h(HTTP.Request(method, path, [], body === nothing ? "" : JSON3.write(body)), params, s)
end

# the run events of `id` until it is done or failed
function wait_run(ch, id; timeout = 300)
    seen = String[]
    t0 = time()
    while time() - t0 < timeout
        isready(ch) || (sleep(0.05); continue)
        type, json = take!(ch)
        type == "run" || continue
        ev = JSON3.read(json)
        ev.type == "run" || continue
        ev.run.id == id || continue
        push!(seen, ev.run.status)
        ev.run.status in ("done", "error") && return seen, ev.run
    end
    error("run $id didn't finish")
end

@testset "runs" begin
    s = S.Session(S.read_project(ARRAYS2D))
    ch = S.subscribe!(s)

    @testset "a run: events, record, variables" begin
        id = call(s, "POST", "/api/runs", Dict("name" => "base"))["id"]
        seen, rec = wait_run(ch, id)
        @test seen == ["queued", "running", "done"]
        @test rec.name == "base" && rec.seconds >= 0
        r = call(s, "GET", "/api/runs/$id")
        @test r["status"] == "done" && r["params"] == Dict()
        vars = Dict(v["id"] => v for v in r["variables"])
        @test vars["stock"]["dims"] == ["region", "sector"]
        @test vars["stock"]["elements"] == ["north,a", "north,b", "north,c", "south,a", "south,b", "south,c"]
        @test vars["total"]["elements"] == [""] && vars["total"]["dims"] == []
        @test haskey(vars, "shop.revenue") && haskey(vars, "growth")
        list = call(s, "GET", "/api/runs")
        @test length(list) == 1 && list[1]["id"] == id && list[1]["status"] == "done"

        sr = call(s, "POST", "/api/runs/$id/series", Dict("ids" => ["stock", "total", "broken", "growth", "shop.revenue", "nope"]))
        @test sr["time"] == [0.0, 1.0, 2.0, 3.0, 4.0]
        @test !haskey(sr["series"], "nope")
        @test sr["series"]["total"][""][1] == 60.0
        @test sr["series"]["stock"]["south,b"][end] < 10 < sr["series"]["stock"]["north,c"][end]
        @test all(isnothing, sr["series"]["broken"][""])            # NaN → null
        @test occursin("\"broken\":{\"\":[null,null", JSON3.write(sr))
        @test sr["series"]["growth"]["south,b"] == fill(-0.1, 5)      # parameters repeat
        @test sr["series"]["shop.revenue"][""] == fill(6.0, 5)
    end

    @testset "params, time" begin
        id = call(s, "POST", "/api/runs", Dict("params" => Dict("shop.price" => 5, "growth" => [0, 0, 0, 0, 0, 1]),
                                               "time" => Dict("stop" => 2)))["id"]
        _, rec = wait_run(ch, id)
        @test rec.status == "done"
        sr = call(s, "POST", "/api/runs/$id/series", Dict("ids" => ["stock", "shop.revenue"]))
        @test sr["time"] == [0.0, 1.0, 2.0]
        @test sr["series"]["shop.revenue"][""] == fill(15.0, 3)
        @test sr["series"]["stock"]["north,a"] == fill(10.0, 3)
        @test sr["series"]["stock"]["south,c"][end] > 10               # the last element is (south, c)
        @test call(s, "GET", "/api/runs/$id")["params"]["shop.price"] == 5
    end

    @testset "bad requests and failed runs" begin
        for body in (Dict("params" => Dict("nope" => 1)), Dict("params" => Dict("total" => 1)),
                     Dict("params" => Dict("start" => "x")), Dict("time" => Dict("speed" => 2)),
                     Dict("inputs" => Dict("x" => Dict("file" => "missing.xlsx", "sheet" => "S"))))
            e = try call(s, "POST", "/api/runs", body) catch e; e end
            @test e isa S.ApiError && e.status == 400
        end
        id = call(s, "POST", "/api/runs", Dict("params" => Dict("growth" => [1, 2])))["id"]
        seen, rec = wait_run(ch, id)
        @test seen[end] == "error" && occursin("6 numbers", rec.error)
        e = try call(s, "POST", "/api/runs/$id/series", Dict("ids" => ["total"])) catch e; e end
        @test e isa S.ApiError && e.status == 409
        e = try call(s, "GET", "/api/runs/nope") catch e; e end
        @test e isa S.ApiError && e.status == 404
    end

    @testset "export" begin
        id = first(r["id"] for r in call(s, "GET", "/api/runs") if r["name"] == "base")
        resp = call(s, "GET", "/api/runs/$id/export?format=csv")
        @test resp isa HTTP.Response && HTTP.header(resp, "Content-Type") == "text/csv; charset=utf-8"
        lines = split(String(copy(resp.body)), '\n'; keepempty = false)
        @test length(lines) == 6
        header = lines[1]
        @test startswith(header, "time,") && occursin("\"stock[north,a]\"", header) && occursin("shop.revenue", header)
        @test occursin("NaN", lines[2])
        resp = call(s, "GET", "/api/runs/$id/export?format=xlsx")
        f = tempname() * ".xlsx"
        write(f, resp.body)
        xf = XLSX.readxlsx(f)
        sh = xf["results"]
        @test sh["A1"] == "time" && sh["A6"] == 4
        e = try call(s, "GET", "/api/runs/$id/export?format=parquet") catch e; e end
        @test e isa S.ApiError && e.status == 400
    end

    @testset "delete, cap" begin
        id = first(r["id"] for r in call(s, "GET", "/api/runs") if r["name"] == "base")
        while isready(ch); take!(ch); end
        @test call(s, "DELETE", "/api/runs/$id") == Dict("ok" => true)
        type, json = take!(ch)
        @test type == "run" && JSON3.read(json).run.status == "deleted" && JSON3.read(json).run.id == id
        e = try call(s, "GET", "/api/runs/$id") catch e; e end
        @test e isa S.ApiError && e.status == 404
        ids = [call(s, "POST", "/api/runs")["id"] for _ in 1:S.MAX_RUNS+2]
        wait_run(ch, ids[end])
        list = call(s, "GET", "/api/runs")
        @test length(list) == S.MAX_RUNS
        @test list[end]["id"] == ids[end]
        @test length(S.runstore(s).results) <= S.MAX_RUNS
    end
end
