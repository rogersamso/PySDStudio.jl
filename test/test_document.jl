# Reading projects, generating DSL, and the round trip on the corpus:
# open → save → open gives the same document, and the saved model runs to the same results.

const PYTHON = "/home/roger/venvs/pysd/bin/python"
const PYSD_PY = "/home/roger/Development/pysd-all"
const MODELS = joinpath(@__DIR__, "models")

# translate a corpus model to the DSL into a temporary folder: its _dsl folder, or nothing
function translate(src)
    (isfile(PYTHON) && isdir(PYSD_PY)) || return nothing
    dir = mktempdir()
    for f in readdir(dirname(src))
        cp(joinpath(dirname(src), f), joinpath(dir, f); force = true)
    end
    file = joinpath(dir, basename(src))
    cmd = addenv(`$PYTHON -c "import pysd,sys; print(pysd.translate_to_julia(sys.argv[1], backend='dsl'))" $file`,
                 "PYTHONPATH" => PYSD_PY)
    out = try
        readchomp(pipeline(cmd; stderr = devnull))
    catch
        return nothing
    end
    main = strip(last(split(out, '\n')))
    return isfile(main) ? dirname(main) : nothing
end

function corpus_files()
    fs = String[]
    for sub in ("mdl",)
        d = joinpath(MODELS, sub)
        isdir(d) && append!(fs, joinpath.(d, filter(f -> endswith(f, ".mdl"), readdir(d))))
    end
    fd = joinpath(MODELS, "features")
    for d in readdir(fd; join = true)
        isdir(d) || continue
        append!(fs, joinpath.(d, filter(f -> endswith(f, ".mdl"), readdir(d))))
    end
    return fs
end

# results of two runs: the same names, the same values
function same_results(r1, r2)
    r1.time ≈ r2.time || return false
    for n in keys(r1.index)
        a, b = r1[n], r2[n]
        all(map((x, y) -> isapprox(x, y; nans = true), a, b)) || return false
    end
    return true
end

@testset "documents" begin
    @testset "teacup (one file)" begin
        p = P.read_project(joinpath(DSL, "teacup"))
        @test p["name"] == "teacup" && p["format"] == "pysdstudio/1" && p["version"] == 0 && !p["dirty"]
        d = p["doc"]
        byid = Dict(v["id"] => v for v in d["variables"])
        @test byid["teacup_temperature"]["kind"] == "stock"
        @test byid["teacup_temperature"]["outflows"] == ["heat_loss_to_room"]
        @test byid["teacup_temperature"]["initialValue"] == "180"
        @test byid["heat_loss_to_room"]["kind"] == "flow"
        @test byid["cooling_effect"]["kind"] == "lookup"
        @test byid["initial_loss"]["kind"] == "initial"
        @test byid["initial_loss"]["extra"]["operators"] == ["initial"]
        @test byid["smoothed_loss"]["extra"]["operators"] == ["smooth"]
        @test byid["room_temperature"]["limits"] == [-459.67, nothing]
        @test byid["room_temperature"]["unit"] == "°F" && byid["cooling_effect"]["unit"] == ""
        @test d["components"] == [Dict("id" => "cooling", "name" => nothing, "title" => "Teacup", "metadata" => Dict())]
        @test d["time"] == Dict("start" => 0, "stop" => 30, "dt" => 0.125, "saveat" => 0.125, "unit" => "minute")
        @test p["layout"]["format"] == "pysdstudio-layout/1" && isempty(p["layout"]["nodes"])
        # the main .jl is a path too
        @test P.read_project(joinpath(DSL, "teacup", "teacup.jl"))["doc"] == d
    end

    @testset "arrays, parts, code blocks, subranges" begin
        d = P.read_project(joinpath(DSL, "regions"))["doc"]
        byid = Dict(v["id"] => v for v in d["variables"])
        @test d["dimensions"][1] == Dict("name" => "region", "elements" => ["north", "south", "east"])
        @test d["dimensions"][2]["subrangeOf"] == "region"
        @test byid["births"]["parts"][1] == Dict("selector" => "region = At(:north)",
                                                 "equation" => "growth * population[region = At(:north)]")
        @test byid["births"]["kind"] == "flow"        # a flow with partial equations
        @test byid["population"]["inflows"] == ["births"] && byid["population"]["outflows"] == ["deaths"]
        @test byid["lagged_total"]["extra"]["operators"] == ["fixed_delay"]
        @test byid["population"]["dims"] == ["region"]
        @test [c["source"] for c in d["code"]] == ["growth_rate(x) = 0.02 * x        # a helper the equations use"]
    end

    @testset "components written as functions" begin
        d = P.read_project(joinpath(DSL, "supply_chain"))["doc"]
        @test [c["id"] for c in d["components"]] == ["retailer", "wholesaler", "connections"]
        byid = Dict(v["id"] => v for v in d["variables"])
        @test byid["retailer.target_inventory"]["value"] == "12"
        @test byid["wholesaler.target_inventory"]["value"] == "20"
        @test byid["retailer.incoming_orders"]["inputDefault"] == "4"
        @test byid["retailer.incoming_orders"]["equation"] == "customer_orders"
        @test byid["wholesaler.incoming_orders"]["deps"] == ["retailer.orders_placed"]
        @test byid["retailer.inventory"]["nonnegative"] == true
        @test isempty(d["code"])                     # the function and the assignment make the sets
    end

    @testset "diagnostics: ∂t of any variable, a connected input's default" begin
        dir = mktempdir()
        write(joinpath(dir, "linked.jl"), """
        using PySD
        source = @equations :source begin
            @variables begin
                level(t), [unit = NoUnits, output = true]
            end
            ∂t(level) ~ 1
            level(t₀) ~ 1
        end
        sink = @equations :sink begin
            @parameters begin
                base = 3, [unit = NoUnits]
            end
            @variables begin
                inflow(t) = 2 * base, [unit = NoUnits, input = true]
                growth(t), [unit = u"1/yr"]
            end
            growth ~ ∂t(inflow) / inflow
        end
        connections = @equations begin
            sink.inflow ~ source.level
        end
        linked = Model(source, sink, connections; time = 0:1:2, time_unit = u"yr")
        """)
        d = P.read_project(dir)["doc"]
        byid = Dict(v["id"] => v for v in d["variables"])
        # ∂t is the DSL's own: not an unknown name
        @test !haskey(byid["sink.growth"], "diagnostics")
        @test byid["sink.growth"]["deps"] == ["sink.inflow"]
        # the connection read with the connections' names, the default with its component's
        @test !haskey(byid["sink.inflow"], "diagnostics")
        @test byid["sink.inflow"]["deps"] == ["sink.base", "source.level"]
    end

    @testset "new project" begin
        p = P.empty_project("mymodel")
        files = P.generate_code(p)
        @test sort(collect(keys(files))) == ["equations.jl", "mymodel.jl"]
        dir = mktempdir()
        P.write_project(p, dir)
        q = P.read_project(dir)
        @test q["doc"] == p["doc"] && q["name"] == "mymodel"
        @test_throws ArgumentError P.empty_project("not valid")
        # a code block with nothing in it (just added) writes no file and no include
        p["doc"]["code"] = Any[Dict{String,Any}("id" => "code1", "file" => "code.jl", "source" => "  \n")]
        files = P.generate_code(p)
        @test sort(collect(keys(files))) == ["equations.jl", "mymodel.jl"]
        @test !occursin("code.jl", files["mymodel.jl"])
    end

    @testset "the main file says which PySD.jl it was saved with" begin
        p = P.empty_project("mymodel")
        main = P.generate_code(p)["mymodel.jl"]
        @test occursin("\ncheck_compat(v\"$(pkgversion(PySD))\")\n", main)
        # an older stamp (or `PySD.check_compat`) is read as no code, and saved anew
        dir = mktempdir()
        P.write_project(p, dir)
        f = joinpath(dir, "mymodel.jl")
        old = replace(read(f, String), r"check_compat\(v\"[^\"]*\"\)" => "check_compat(v\"0.14.0\")\nPySD.check_compat(v\"0.14.0\")")
        write(f, old)
        q = P.read_project(dir)
        @test isempty(q["doc"]["code"])
        @test P.generate_code(q)["mymodel.jl"] == main
    end

    @testset "layout file and deterministic output" begin
        p = P.read_project(joinpath(DSL, "teacup"))
        p["layout"]["nodes"]["teacup_temperature"] = Dict("x" => 1, "y" => 2)
        dir = mktempdir()
        files = P.write_project(p, dir)
        @test joinpath(dir, "teacup.studio.json") in files
        q = P.read_project(dir)
        @test q["layout"]["nodes"]["teacup_temperature"] == Dict("x" => 1, "y" => 2)
        bytes = Dict(f => read(f) for f in files)
        P.write_project(q, dir)
        @test all(read(f) == b for (f, b) in bytes)  # saving an unchanged model writes the same bytes
    end

    @testset "round trip: hand-written models" begin
        for name in ("teacup", "regions", "supply_chain")
            p1 = P.read_project(joinpath(DSL, name))
            dir = mktempdir()
            P.write_project(p1, dir)
            p2 = P.read_project(dir)
            @test p1["doc"] == p2["doc"]
            # the saved model runs to the same results as the original
            m1 = P._build(P.find_main(joinpath(DSL, name)))
            m2 = P.build_model(p2)
            @test same_results(run_model(m1), run_model(m2))
        end
    end

    @testset "a written project loads in a bare module" begin
        # outside the engine: a module that only does what the files do
        p = P.read_project(joinpath(DSL, "own_units"))
        @test any(b -> endswith(b["source"], "\nimport Unitful") && b["file"] == "units.jl", p["doc"]["code"])
        out = mktempdir()
        P.write_project(p, out)
        @test occursin(r"import Unitful\s+module ModelUnits", read(joinpath(out, "units.jl"), String))
        mod = Module()
        Core.eval(mod, :(include(f) = Base.include($mod, f)))
        m = Base.include(mod, joinpath(out, "own_units.jl"))
        @test m isa PySD.Model
        @test run_model(m)[:widgets][end] ≈ 30
        @test P.read_project(out)["doc"] == p["doc"]
    end

    @testset "round trip: translated corpus" begin
        n, ran = 0, 0
        for src in corpus_files()
            dir = translate(src)
            dir === nothing && continue
            n += 1
            p1 = P.read_project(dir)
            out = mktempdir()
            P.write_project(p1, out)
            p2 = P.read_project(out)
            @test p1["doc"] == p2["doc"]
            # results, on a few
            if isfile(joinpath(dir, "units.jl")) ||
               any(k -> occursin(k, src), ("teacup", "subscripted_delays", "delay_fixed", "smooth", "subscript_subrange", "trend"))
                m1 = P._build(P.find_main(dir))
                m2 = P.build_model(p2)
                @test same_results(run_model(m1), run_model(m2))
                ran += 1
            end
        end
        @info "corpus round trip: $n models translated, $ran run and compared"
        isfile(PYTHON) && @test n >= 15
    end
end
