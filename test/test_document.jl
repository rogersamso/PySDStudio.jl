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

    @testset "subranges: numbered sets, the editor's choice" begin
        dims(xs...) = Any[Dict{String,Any}("name" => n, "elements" => Any[e...]) for (n, e) in xs]
        # numbered index sets that start alike are no subranges; named ones are
        ds = P.infer_subranges!(dims("lt" => string.(0:8), "ly" => string.(0:100),
                                     "region" => ["north", "south", "east"], "coast" => ["north", "east"],
                                     "regionsub" => ["south", "east"]))
        @test !any(d -> haskey(d, "subrangeOf"), ds[1:3])
        @test ds[4]["subrangeOf"] == "region" && ds[5]["subrangeOf"] == "region"
        # the parent named in the dimension's name, then the smallest
        ds = P.infer_subranges!(dims("ab" => ["a", "b", "c", "d"], "abc" => ["a", "b", "c"], "x" => ["a"], "abx" => ["a", "b"]))
        @test ds[3]["subrangeOf"] == "abx" && ds[4]["subrangeOf"] == "ab"
        # choices: only what the elements wouldn't give, and back
        ds[3]["subrangeOf"] = "ab"; delete!(ds[4], "subrangeOf")
        ch = P.subrange_choices(ds)
        @test ch == Dict("x" => "ab", "abx" => nothing)
        again = P.infer_subranges!(dims("ab" => ["a", "b", "c", "d"], "abc" => ["a", "b", "c"], "x" => ["a"], "abx" => ["a", "b"]))
        P.apply_subrange_choices!(again, merge(ch, Dict("gone" => "ab", "abc" => "nosuch", "ab" => "ab")))
        @test again == ds
        @test P.apply_subrange_choices!(again, nothing) === again
        # saved in the layout file and read back with the project
        dir = mktempdir()
        cp(joinpath(DSL, "regions"), dir; force = true)
        p = P.read_project(dir)
        sub = findfirst(d -> haskey(d, "subrangeOf"), p["doc"]["dimensions"])
        delete!(p["doc"]["dimensions"][sub], "subrangeOf")
        P.write_project(p, dir)
        @test occursin("\"subranges\"", read(joinpath(dir, p["name"] * ".studio.json"), String))
        q = P.read_project(dir)
        @test !any(d -> haskey(d, "subrangeOf"), q["doc"]["dimensions"]) && !haskey(q["layout"], "subranges")
        P.write_project(P.read_project(joinpath(DSL, "regions")), dir)      # as the code says: no choice kept
        @test !occursin("\"subranges\"", read(joinpath(dir, p["name"] * ".studio.json"), String))
        @test haskey(P.read_project(dir)["doc"]["dimensions"][sub], "subrangeOf")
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

    @testset "comments, order and text as written" begin
        src = joinpath(DSL, "commented")
        p = P.read_project(src)
        d = p["doc"]
        byid = Dict(v["id"] => v for v in d["variables"])
        comps = Dict(c["id"] => c for c in d["components"])
        # the comments: the files' headers, and above components, dimensions, declarations,
        # equations (each its own), connections and the Model call
        @test d["mainHeader"] == "# A model with comments everywhere, written by hand: saving it unchanged\n# writes the same files."
        @test d["modelComment"] == "# the tank and its tap, a day at a time"
        @test d["headers"] == Dict("tank.jl" => "# The tank: its water, by half, and what flows in and out.",
                                   "dims.jl" => "# The model's dimensions, by hand.",
                                   "helpers.jl" => "# Helpers the equations use.",
                                   "connections.jl" => "")         # ("": none, not the editor's own)
        @test comps["tank"]["comment"] == "# a tank fed by a tap" && !haskey(comps["tap"], "comment")
        @test only(d["dimensions"])["comment"] == "# the two halves of the tank"
        @test byid["tank.drain_time"]["comment"] == "# how fast the water drains"
        # (a blank line above: an empty line)
        @test byid["tank.start_level"]["comment"] == "\n# the halves' starting levels"
        @test byid["tank.water"]["comment"] == "# the water in each half"
        @test byid["tank.water"]["equationComments"] ==
              Dict("water" => "\n# the water: what comes in, less what drains",
                   "water(t₀)" => "\n# starting levels, at the end as in many hand-written models")
        @test byid["tank.inflow"]["equationComments"] == Dict("tank.inflow" => "# the tap fills the tank")
        # blank lines alone (the editor writes one above a set's first equation, none elsewhere)
        @test !haskey(byid["tank.total"], "comment") && byid["tank.total"]["equationComments"] == Dict("total" => "\n")
        @test byid["tap.opening"]["equationComments"] == Dict("opening" => "")
        @test !haskey(byid["tank.outflow"], "equationComments")
        # the order: the declarations', the equations' (by key), the includes'
        @test [v["name"] for v in d["variables"] if v["component"] == "tank"] ==
              ["drain_time", "start_level", "inflow", "water", "outflow", "total"]
        @test comps["tank"]["equationOrder"] == ["water", "outflow", "total", "water(t₀)"]
        @test !haskey(comps["tap"], "equationOrder")              # (the editor's own order)
        @test d["includeOrder"] == ["helpers.jl", "dims.jl", "tank.jl", "connections.jl"]
        # code as written: comments, a comment at the end of a line, blank lines
        @test only(b["source"] for b in d["code"] if b["file"] == "helpers.jl") ==
              "# a smooth step (the tap opens gradually)\nramp(t, start, length) = clamp((t - start) / length, 0, 1)\n\n" *
              "# its full opening\nconst FULL = 2.0     # litres a day"
        # the text as written where it isn't the editor's: a rate on two lines, a comment at an end
        @test byid["tank.water"]["source"]["text"]["equations"]["water"] == "∂t(water) ~ inflow / 2 .-\n            outflow"
        @test byid["tank.outflow"]["source"]["text"]["equations"]["outflow"] == "outflow ~ water ./ drain_time      # drains in proportion"
        @test !haskey(byid["tank.total"], "source")                 # written as the editor writes it

        # saved unchanged: the same files, but for the PySD.jl version line
        out = mktempdir()
        P.write_project(p, out)
        # (the editor writes \n: a Windows checkout of the fixture has \r\n)
        lf(f) = replace(read(f, String), "\r\n" => "\n")
        for f in ("dims.jl", "helpers.jl", "tank.jl", "connections.jl")
            @test read(joinpath(out, f), String) == lf(joinpath(src, f))
        end
        @test replace(read(joinpath(out, "commented.jl"), String), r"check_compat\(.*\)\n" => "") ==
              lf(joinpath(src, "commented.jl"))
        @test P.read_project(out)["doc"] == d
        m = P._build(P.find_main(out))
        @test run_model(m)[Symbol("tank.total")][end] ≈ run_model(P._build(P.find_main(src)))[Symbol("tank.total")][end]

        # an equation edited: written as the editor writes it, its comment kept, the rest as written
        q, _ = P.apply_ops(p, [Dict("op" => "updateVariable", "id" => "tank.outflow",
                                    "set" => Dict("equation" => "water ./ (2 * drain_time)"))])
        out2 = mktempdir()
        P.write_project(q, out2)
        t = read(joinpath(out2, "tank.jl"), String)
        @test occursin("\n    outflow ~ water ./ (2drain_time)\n", t) || occursin("\n    outflow ~ water ./ (2 * drain_time)\n", t)
        @test !occursin("drains in proportion", t)
        @test occursin("    # the water: what comes in, less what drains\n    ∂t(water) ~ inflow / 2 .-\n                outflow\n", t)
        @test occursin("        # how fast the water drains\n        drain_time = 4, [unit = u\"d\"]\n", t)

        # a variable renamed: its comments and its place kept
        r, _ = P.apply_ops(p, [Dict("op" => "renameVariable", "id" => "tank.water", "newName" => "level")])
        rc = only(c for c in r["doc"]["components"] if c["id"] == "tank")
        @test rc["equationOrder"] == ["level", "outflow", "total", "level(t₀)"]
        @test only(v for v in r["doc"]["variables"] if v["id"] == "tank.level")["equationComments"] ==
              Dict("level" => "\n# the water: what comes in, less what drains",
                   "level(t₀)" => "\n# starting levels, at the end as in many hand-written models")
        out3 = mktempdir()
        P.write_project(r, out3)
        t3 = read(joinpath(out3, "tank.jl"), String)
        @test occursin("        # the water in each half\n        level(t)[half]", t3)
        @test findfirst("∂t(level)", t3).start < findfirst("outflow ~", t3).start
        @test occursin("    # starting levels, at the end as in many hand-written models\n    level(t₀) ~ start_level\nend", t3)
        @test occursin("    # the tap fills the tank\n    tank.inflow ~ tap.opening", read(joinpath(out3, "connections.jl"), String))

        # comments edited in the editor (the inspector's "Comments in the code"): written above
        # their item; a comment that isn't one refused; none: removed
        c, _ = P.apply_ops(p, [Dict("op" => "updateVariable", "id" => "tank.total",
                                    "set" => Dict("comment" => "# the two halves together",
                                                  "equationComments" => Dict("total" => "\n# summed over the halves")))])
        out4 = mktempdir()
        P.write_project(c, out4)
        t4 = read(joinpath(out4, "tank.jl"), String)
        @test occursin("        # the two halves together\n        total(t), [unit = NoUnits, output = true]\n", t4)
        @test occursin("\n\n    # summed over the halves\n    total ~ sum_over(water, half)\n", t4)
        @test only(v for v in P.read_project(out4)["doc"]["variables"] if v["id"] == "tank.total")["comment"] ==
              "# the two halves together"
        for bad in (Dict("comment" => "total = 3"), Dict("equationComments" => Dict("total" => "# ok\nx ~ 1")),
                    Dict("equationComments" => "# not an object"), Dict("comment" => 3))
            e = try P.apply_ops(p, [Dict("op" => "updateVariable", "id" => "tank.total", "set" => bad)]); nothing catch e; e end
            @test e isa P.ApiError && e.status == 400
        end
        u, _ = P.apply_ops(p, [Dict("op" => "updateVariable", "id" => "tank.drain_time", "set" => Dict("comment" => nothing))])
        @test !haskey(only(v for v in u["doc"]["variables"] if v["id"] == "tank.drain_time"), "comment")

        # a model the editor wrote keeps none of this: it is the editor's own
        e = P.empty_project("plain")
        dir = mktempdir()
        P.write_project(e, dir)
        pe = P.read_project(dir)["doc"]
        @test !any(k -> haskey(pe, k), ("headers", "mainHeader", "modelComment", "includeOrder", "modelSource"))
        @test !any(c -> haskey(c, "equationOrder") || haskey(c, "comment"), pe["components"])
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
        # (the import and the module after it: one block, as written)
        @test any(b -> occursin("\nimport Unitful\nmodule ModelUnits\n", b["source"]) && b["file"] == "units.jl", p["doc"]["code"])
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
