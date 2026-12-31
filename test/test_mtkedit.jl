# ModelingToolkit models edited in their own code (src/mtksource.jl): the
# document's changes written into the files as text, the rest of each file
# byte for byte; reading the files again gives the edited model. Needs only
# Julia (runs use test_mtkmodel.jl's stand-in module).

# an MTK model in a fresh folder, open in a session
function mtksession(name, file = "$name.jl")
    dir = mtkfixture(name)
    s = P.Session(P.read_mtk_project(joinpath(dir, file)))
    s, dir
end
mtkops!(s, ops...) = P.apply_ops!(s, Any[ops...])
upd(id, set) = Dict("op" => "updateVariable", "id" => id, "set" => Dict{String,Any}(set))
addvar(v) = Dict("op" => "addVariable", "variable" => Dict{String,Any}(v))
mtkvar(p, id) = only(v for v in p["doc"]["variables"] if v["id"] == id)
# a file's text with its line ends as \n (the fixtures have \r\n on Windows: the edits keep them)
rd(f) = replace(read(f, String), "\r\n" => "\n")
# the lines of `new` that aren't in `old`, and the reverse (as a diff of the lines, in order)
function linediff(old, new)
    a, b = split(replace(old, "\r\n" => "\n"), '\n'), split(replace(new, "\r\n" => "\n"), '\n')
    [l for l in b if !(l in a)], [l for l in a if !(l in b)]
end

@testset "ModelingToolkit models: edits in their code" begin
    @testset "equations, values, units, limits, initial values" begin
        s, dir = mtksession("teacup")
        f = joinpath(dir, "teacup.jl")
        old = rd(f)
        mtkops!(s, upd("room_temperature", Dict("equation" => "72.0", "unit" => "Degrees F")),
                   upd("characteristic_time", Dict("limits" => Any[1.0, 50.0], "description" => "")),
                   upd("teacup_temperature", Dict("initialValue" => "185.0")),
                   upd("heat_loss_to_room", Dict("equation" => "(teacup_temperature - room_temperature) / characteristic_time / 2")))
        texts, edits = P.mtk_texts(s.project)
        new = texts[f]
        plus, minus = linediff(old, new)
        @test "    room_temperature ~ 72.0  #= limits: [-459.67, Inf] =#," in plus
        @test any(l -> startswith(l, "    # units: Degrees F | Put in a check"), plus)
        @test "    characteristic_time ~ 10.0  #= limits: [1.0, 50.0] =#," in plus
        @test "    # units: Minutes" in plus                      # the description gone, the unit kept
        @test "    teacup_temperature => 185.0," in plus
        @test "    heat_loss_to_room ~ ((teacup_temperature - room_temperature) / characteristic_time / 2)," in plus
        @test length(plus) == length(minus) == 6                # nothing else changed
        # read again: the model as edited
        P.save_project!(s)
        @test rd(f) == replace(new, "\r\n" => "\n")
        raw = read(f, String)
        @test !(occursin("\r\n", raw) && occursin(r"(?<!\r)\n", raw))       # its line ends, not a mix
        q = P.read_mtk_project(f)
        @test mtkvar(q, "room_temperature")["equation"] == "72.0" && mtkvar(q, "room_temperature")["unit"] == "Degrees F"
        @test mtkvar(q, "characteristic_time")["limits"] == [1.0, 50.0] && !haskey(mtkvar(q, "characteristic_time"), "description")
        @test mtkvar(q, "teacup_temperature")["initialValue"] == "185.0"
        # nothing more to write: a second save changes no file
        @test isempty(first(P.mtk_texts(s.project)))
    end

    @testset "new and deleted variables, renames, flows" begin
        s, dir = mtksession("teacup")
        f = joinpath(dir, "teacup.jl")
        main = s.project["doc"]["components"][1]["id"]
        mtkops!(s, addvar(Dict("id" => "sugar", "name" => "sugar", "component" => main, "kind" => "parameter",
                               "dims" => Any[], "value" => "3.0", "unit" => "g")),
                   addvar(Dict("id" => "sweetness", "name" => "sweetness", "component" => main, "kind" => "stock",
                               "dims" => Any[], "initialValue" => "1.0", "inflows" => Any[], "outflows" => Any[],
                               "description" => "how sweet")),
                   addvar(Dict("id" => "dissolving", "name" => "dissolving", "component" => main, "kind" => "flow",
                               "dims" => Any[], "equation" => "sugar * 0.1")),
                   Dict("op" => "connectFlow", "stock" => "sweetness", "flow" => "dissolving", "direction" => "in"),
                   Dict("op" => "renameVariable", "id" => "characteristic_time", "newName" => "tau"))
        P.save_project!(s)
        text = rd(f)
        @test occursin("@variables tau(t)\n", text) && !occursin("characteristic_time", text)
        @test occursin("heat_loss_to_room ~ ((teacup_temperature - room_temperature) / tau),", text)   # its text kept
        @test occursin("# units: g\n@parameters sugar = 3.0\n", text)
        @test occursin("@variables sweetness(t) [irreducible = true]\n", text)
        @test occursin("    # units: | how sweet\n    D(sweetness) ~ dissolving,\n", text)
        @test occursin("    sweetness => 1.0,\n", text)
        q = P.read_mtk_project(f)
        @test mtkvar(q, "sugar")["kind"] == "parameter" && mtkvar(q, "sugar")["value"] == "3.0"
        @test mtkvar(q, "sweetness")["inflows"] == ["dissolving"] && mtkvar(q, "dissolving")["kind"] == "flow"
        @test mtkvar(q, "sweetness")["description"] == "how sweet"
        @test mtkvar(q, "tau")["equation"] == "10.0"
        # after the save the variables are those of the files: deleting one removes all its lines
        mtkops!(s, Dict("op" => "deleteVariable", "id" => "sweetness"), Dict("op" => "deleteVariable", "id" => "dissolving"),
                   Dict("op" => "deleteVariable", "id" => "sugar"))
        P.save_project!(s)
        @test !occursin("sweetness", rd(f)) && !occursin("sugar", rd(f))
        @test !occursin("dissolving", rd(f))
        # undo past the save: the deleted ones written back
        P.undo!(s)
        P.save_project!(s)
        @test occursin("D(sweetness) ~ dissolving", rd(f)) && occursin("@parameters sugar = 3.0", rd(f))
    end

    @testset "arrays, and a model in view files" begin
        s, dir = mtksession("regions")
        f = joinpath(dir, "regions.jl")
        old = rd(f)
        mtkops!(s, upd("scaled", Dict("equation" => "hist[_i0, _i1] * growth * 2")),
                   addvar(Dict("id" => "double", "name" => "double", "component" => s.project["doc"]["components"][1]["id"],
                               "kind" => "auxiliary", "dims" => Any["sector"], "equation" => "2 * current[_i0]")))
        P.save_project!(s)
        plus, _ = linediff(old, rd(f))
        @test "    [scaled[_i0, _i1] ~ (hist[_i0, _i1] * growth * 2) for _i0 in 1:N_YEAR, _i1 in 1:N_SECTOR]...," in plus
        @test "@variables double(t)[1:N_SECTOR]" in plus
        @test "    [double[_i0] ~ 2 * current[_i0] for _i0 in 1:N_SECTOR]...," in plus
        q = P.read_mtk_project(f)
        @test mtkvar(q, "double")["dims"] == ["sector"] && mtkvar(q, "double")["equation"] == "2 * current[_i0]"
        @test isempty(P.mtk_check(s.project)["diagnostics"])

        s, dir = mtksession("split")
        view = joinpath(dir, "modules_split", "view_2.jl")
        comp = mtkvar(s.project, "other_stock")["component"]
        mtkops!(s, upd("variable_x", Dict("equation" => "7.0 * another_var")),
                   addvar(Dict("id" => "leak", "name" => "leak", "component" => comp, "kind" => "flow", "dims" => Any[],
                               "equation" => "0.5")),
                   Dict("op" => "connectFlow", "stock" => "other_stock", "flow" => "leak", "direction" => "out"))
        P.save_project!(s)
        v = rd(view)
        @test occursin("D(other_stock) ~ variable_x - leak,", v) && occursin("variable_x ~ (7.0 * another_var),", v)
        @test occursin("leak ~ 0.5,", v)
        @test occursin("@variables leak(t)", rd(joinpath(dir, "split.jl")))     # declared in the main file
        q = P.read_mtk_project(joinpath(dir, "split.jl"))
        @test mtkvar(q, "leak")["component"] == comp && mtkvar(q, "other_stock")["outflows"] == ["leak"]
    end

    @testset "time settings; a variable of several equations; comments added" begin
        dir = mtkfixture("regions")
        f = joinpath(dir, "regions.jl")
        # an array written element by element, and a parameter without a units comment
        write(f, replace(rd(f),
            "@variables growth(t)" => "@variables growth(t)\n@variables pair(t)[1:N_SECTOR]\n@parameters rate = 0.5",
            "    growth ~ 2.0  #= limits: [0.0, 5.0] =#," => "    growth ~ 2.0  #= limits: [0.0, 5.0] =#,\n    pair[1] ~ 1.0,\n    pair[2] ~ 2.0,"))
        s = P.Session(P.read_mtk_project(f))
        @test mtkvar(s.project, "pair")["equation"] == "pair[1] ~ 1.0\npair[2] ~ 2.0"
        old = rd(f)
        mtkops!(s, Dict("op" => "setTime", "time" => Dict("stop" => 2010, "dt" => 0.25)),
                   upd("pair", Dict("equation" => "pair[1] ~ 1.5\npair[2] ~ 2.0")),
                   upd("rate", Dict("unit" => "1/Year", "limits" => Any[0.0, 1.0])))
        P.save_project!(s)
        plus, minus = linediff(old, rd(f))
        @test "    pair[1] ~ 1.5," in plus && !("    pair[2] ~ 2.0," in minus)
        @test "# units: 1/Year" in plus && "@parameters rate = 0.5  #= limits: [0.0, 1.0] =#" in plus
        @test any(l -> occursin("final_time", l) && occursin("2010", l), plus)
        @test any(l -> occursin("time_step", l) && occursin("0.25", l), plus)
        q = P.read_mtk_project(f)
        @test q["doc"]["time"]["stop"] == 2010 && q["doc"]["time"]["dt"] == 0.25
        @test mtkvar(q, "rate")["unit"] == "1/Year" && mtkvar(q, "rate")["limits"] == [0.0, 1.0]
        # a part removed, one added
        mtkops!(s, upd("pair", Dict("equation" => "pair[1] ~ 1.5")))
        P.save_project!(s)
        @test !occursin("pair[2] ~", rd(f))
        mtkops!(s, upd("pair", Dict("equation" => "pair[1] ~ 1.5\npair[2] ~ 3.0")))
        P.save_project!(s)
        @test occursin("pair[2] ~ 3.0,", rd(f))
        @test mtkvar(P.read_mtk_project(f), "pair")["equation"] == "pair[1] ~ 1.5\npair[2] ~ 3.0"
        # parts that aren't `lhs ~ rhs` lines: said so
        mtkops!(s, upd("pair", Dict("equation" => "pair[1] ~ 1.5\n2.0")))
        e = try P.save_project!(s) catch e; e end
        @test e isa P.ApiError && e.status == 409 && occursin("a line each", e.msg)
    end

    @testset "what the code can't take: refused, said so" begin
        s, _ = mtksession("regions")
        no(ops...) = (e = try mtkops!(s, ops...); nothing catch e; e end; e isa P.ApiError && e.status == 409 ? e.msg : e)
        @test occursin("a change of kind", no(upd("growth", Dict("kind" => "stock"))))
        @test occursin("a change of dimensions", no(upd("growth", Dict("dims" => Any["sector"]))))
        @test occursin("a new lookup", no(addvar(Dict("id" => "lk", "name" => "lk", "component" => s.project["doc"]["components"][1]["id"],
                                                      "kind" => "lookup", "dims" => Any[], "value" => ""))))
        @test occursin("setUnit", no(Dict("op" => "setUnit", "unit" => Dict("symbol" => "MW"))))
        @test occursin("the time unit", no(Dict("op" => "setTime", "time" => Dict("unit" => "Month"))))
        # an auxiliary into a flow and back is fine (no change to the code)
        mtkops!(s, upd("building", Dict("kind" => "auxiliary")))
        @test isempty(first(P.mtk_texts(s.project)))
        # code that doesn't parse: the save says so, and writes nothing
        f = s.project["mtk"]["file"]
        old = rd(f)
        mtkops!(s, upd("growth", Dict("equation" => "2.0 +")))
        @test !P.mtk_check(s.project)["ok"]
        @test any(d -> d["source"] == "syntax", P.mtk_check(s.project)["diagnostics"]["growth"])
        e = try P.save_project!(s) catch e; e end
        @test e isa P.ApiError && e.status == 400 && occursin("doesn't parse", e.msg) && rd(f) == old
    end

    @testset "checks: names of the model, its code, Julia and PySD.jl" begin
        s, _ = mtksession("regions")
        mtkops!(s, upd("growth", Dict("equation" => "2.0 * no_such_thing + sqrt(N_YEAR) + pysd_tick_time(_ticks, t)")))
        r = P.mtk_check(s.project)
        @test !r["ok"] && [d["message"] for d in r["diagnostics"]["growth"]] == ["unknown name `no_such_thing`"]
    end

    @testset "runs: unsaved changes" begin
        # a model with a parameter: `building` declared with `@parameters`
        dir = mtkfixture("regions")
        f = joinpath(dir, "regions.jl")
        write(f, replace(rd(f), "@variables building(t)" => "@parameters building = 1.0",
                         "    building ~ (current[1] + current[2]),\n" => ""))
        s = P.Session(P.read_mtk_project(f))
        @test mtkvar(s.project, "building")["kind"] == "parameter"
        P._MTK_LOADED[f] = (P._mtk_stamp(s.project), FakeMtk)
        try
            empty!(FakeMtk.calls)
            P.run_mtk(s.project)                            # no changes: the model as loaded
            @test FakeMtk.calls[end][1] === nothing
            # only the values of parameters: the same model, those values for the run
            mtkops!(s, upd("building", Dict("value" => "3.0")))
            P.run_mtk(s.project)
            @test FakeMtk.calls[end][1] == [:building => 3.0]
            # anything else: the changed code is loaded (here: a model that can't load, said so)
            mtkops!(s, upd("growth", Dict("equation" => "2.0 * no_such_function_anywhere(1)")))
            e = try P.run_mtk(s.project) catch e; e end
            @test e isa P.MtkModelError          # (without ModelingToolkit here: the packages it needs, named)
            @test P._MTK_LOADED[f][2] === FakeMtk          # the saved model's module stays
        finally
            delete!(P._MTK_LOADED, f)
        end
    end
end
