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

# a CSV's rows as fields ("…" quotes, "" inside them)
function parse_csv(text)
    rows = Vector{String}[]
    for line in split(text, '\n'; keepempty = false)
        fields, buf, quoted = String[], IOBuffer(), false
        chars = collect(line)
        i = 1
        while i <= length(chars)
            c = chars[i]
            if quoted
                if c == '"'
                    (i < length(chars) && chars[i+1] == '"') ? (print(buf, '"'); i += 1) : (quoted = false)
                else
                    print(buf, c)
                end
            elseif c == '"'
                quoted = true
            elseif c == ','
                push!(fields, String(take!(buf)))
            else
                print(buf, c)
            end
            i += 1
        end
        push!(fields, String(take!(buf)))
        push!(rows, fields)
    end
    rows
end

@testset "runs" begin
    s = S.Session(S.read_project(ARRAYS2D))
    ch = S.subscribe!(s)

    @testset "a run: events, record, variables" begin
        id = call(s, "POST", "/api/runs", Dict("name" => "base"))["id"]
        seen, rec = wait_run(ch, id)
        @test seen == ["queued", "running", "done"]
        @test rec.name == "base" && rec.seconds >= 0
        @test rec.times == 5 && rec.elements == S.result_elements(S._runs_get_results(s, id)[2]) > 6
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
        e = try call(s, "GET", "/api/runs/$id/export?format=csv&layout=diagonal") catch e; e end
        @test e isa S.ApiError && e.status == 400
    end

    @testset "export: long CSV parsed back equals the run" begin
        id = first(r["id"] for r in call(s, "GET", "/api/runs") if r["name"] == "base")
        resp = call(s, "GET", "/api/runs/$id/export?format=csv&layout=long")
        @test HTTP.header(resp, "Content-Type") == "text/csv; charset=utf-8"
        @test occursin("filename=\"base.csv\"", HTTP.header(resp, "Content-Disposition"))
        rows = parse_csv(String(copy(resp.body)))
        header = popfirst!(rows)
        @test header == ["variable", "element", "region", "sector", "time", "value"]
        @test all(r -> length(r) == 6, rows)
        # every name with values, every element, every saved time: the same numbers as the series
        r = S._runs_get_results(s, id)[2]
        names = [v["id"] for v in S.run_variables(Dict("doc" => Dict("variables" => [])), r)]
        sr = S.run_series(r, names)
        expected = Dict((v, el, t) => y for (v, els) in sr["series"] for (el, ys) in els for (t, y) in zip(sr["time"], ys))
        got = Dict((row[1], row[2], parse(Float64, row[5])) =>
                   (x = parse(Float64, row[6]); isfinite(x) ? x : nothing) for row in rows)
        @test length(rows) == length(expected) == length(got) == S.result_elements(r) * length(r.time)
        @test got == expected
        @test Set(row[1] for row in rows) == Set(names)
        # dimension columns: the element of each dimension; empty when the name doesn't have it
        st = only(row for row in rows if row[1] == "stock" && row[2] == "south,b" && row[5] == "0.0")
        @test st[3:4] == ["south", "b"]
        tot = first(row for row in rows if row[1] == "total")
        @test tot[2:4] == ["", "", ""]
        @test any(row -> row[1] == "broken" && row[6] == "NaN", rows)
        @test S.splitelement("") == [] && S.splitelement("a,b") == ["a", "b"]
    end

    @testset "series read the arrays a run saved as they are: the values of r[name]" begin
        id = first(r["id"] for r in call(s, "GET", "/api/runs") if r["name"] == "base")
        r = S._runs_get_results(s, id)[2]
        n = 0
        for v in r.model.vars
            v.kind in (:stock, :aux) || continue
            es, x = S._runs_element_series(r, v), r[v.name]          # r[name]: a DimArray per saved time
            expected = isempty(v.dims) ? [x] :
                [(I = CartesianIndex(reverse(Tuple(J))); [parent(y)[I] for y in x])
                 for J in CartesianIndices(reverse(map(length, v.dims)))]
            @test isequal(last.(es), expected)
            @test vec(first.(es)) == S._runs_labels(v)
            n += !isempty(v.dims)
        end
        @test n > 0                                                  # arrays among them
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

    @testset "another model clears the runs; the same one opened again keeps them" begin
        n = length(call(s, "GET", "/api/runs"))
        S.set_project!(s, S.read_project(ARRAYS2D))                    # the same project again
        @test length(call(s, "GET", "/api/runs")) == n
        while isready(ch); take!(ch); end
        S.set_project!(s, S.empty_project("other"))
        @test isempty(call(s, "GET", "/api/runs")) && isempty(S.runstore(s).results)
        deleted = 0
        while isready(ch)
            type, json = take!(ch)
            type == "run" && JSON3.read(json).run.status == "deleted" && (deleted += 1)
        end
        @test deleted == n
        id = call(s, "POST", "/api/runs")["id"]
        @test startswith(id, "r1-") && call(s, "GET", "/api/runs")[1]["name"] == "Run 1"
        wait_run(ch, id)
        S.clear_runs!(S.Session(S.empty_project("fresh")))              # a session without runs: nothing to do
    end

    @testset "the precompile workload (as Julia runs it while it precompiles the package)" begin
        @test S._workload() === nothing
        @test Base.invokelatest(getglobal, S.WorkloadModel, :include) isa Function
    end

    @testset "warm-up: a tiny model builds, checks, runs and reads back, outside the session" begin
        before = deepcopy(s.project)
        @test S.warmup() === nothing
        @test s.project == before
    end
end
