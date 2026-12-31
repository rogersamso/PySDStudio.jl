# Models of PySD's ModelingToolkit backend (.jl that builds a System)
# (src/mtkmodel.jl; their edits: test_mtkedit.jl). Reading needs nothing but Julia. Runs need ModelingToolkit and
# the packages the model loads: without them the run is tested with a stand-in
# module for the model, and the real run is skipped; "Convert to PySD.jl" needs
# PySD's Julia translator (helpers of test_pymodel.jl).

import ZipArchives

const MTKFIX = joinpath(@__DIR__, "fixtures", "mtk")

# a copy of a fixture folder in a fresh one
function mtkfixture(name)
    dir = mktempdir()
    cp(joinpath(MTKFIX, name), joinpath(dir, name))
    joinpath(dir, name)
end

have_mtk() = all(p -> Base.find_package(p) !== nothing,
                 ("ModelingToolkit", "OrdinaryDiffEq", "OrdinaryDiffEqLowOrderRK", "NCDatasets"))

# A stand-in for a loaded model: its variables are symbols, its solution a Dict
module FakeMtk
    struct Sol
        t::Vector{Float64}
        values::Dict{Any,Vector{Float64}}
    end
    Base.getindex(s::Sol, x) = s.values[x]
    struct Prob
        p::Any
    end
    remake(prob; p) = Prob(p)
    prob = Prob(nothing)
    const total = :total
    const building = :building
    const current = [:current_A, :current_B]
    const hist = [1.0 10.0; 2.0 20.0; 3.0 30.0; 4.0 40.0]
    calls = Any[]
    function run_model(; kw...)
        push!(calls, (prob.p, Dict(kw)))
        g = prob.p === nothing ? 2.0 : last(only(prob.p))
        t = collect(0.0:1.0:2.0)
        Sol(t, Dict(:total => g .* t, :building => fill(g, 3), :current_A => fill(1.0, 3), :current_B => fill(10.0, 3)))
    end
end

@testset "ModelingToolkit models" begin
    @testset "which files are models of the MTK backend" begin
        @test P.is_mtk_file(joinpath(MTKFIX, "teacup", "teacup.jl"))
        @test P.is_mtk_file(joinpath(MTKFIX, "split", "split.jl"))
        @test !P.is_mtk_file(joinpath(MTKFIX, "split", "modules_split", "view_2.jl"))   # a view file
        @test !P.is_mtk_file(joinpath(DSL, "teacup", "teacup.jl"))                   # PySD.jl's DSL
        @test !P.is_mtk_file(joinpath(MTKFIX, "teacup", "teacup.mdl"))
        @test !P.is_mtk_file(joinpath(MTKFIX, "nothing.jl"))
        @test P.open_project(joinpath(MTKFIX, "teacup", "teacup.jl"))["backend"] == "mtk"
        @test_throws ArgumentError P.read_mtk_project(joinpath(MTKFIX, "nothing.jl"))
        @test_throws ArgumentError P.read_mtk_project(joinpath(DSL, "teacup", "teacup.jl"))
    end

    @testset "read teacup.jl" begin
        p = P.read_mtk_project(joinpath(MTKFIX, "teacup", "teacup.jl"))
        @test P.is_mtk(p) && !P.is_readonly(p) && P.is_translated(p) && !P.is_python(p) && !P.is_readonly(P.empty_project("m"))
        @test p["name"] == "teacup" && p["mtk"]["files"] == ["teacup.jl"]
        @test p["mtk"]["source"] == joinpath(MTKFIX, "teacup", "teacup.mdl")
        @test "ModelingToolkit" in p["mtk"]["packages"] && "PySD" in p["mtk"]["packages"]
        v = byid(p)
        @test v["teacup_temperature"]["kind"] == "stock" && v["teacup_temperature"]["initialValue"] == "180.0"
        @test v["teacup_temperature"]["outflows"] == ["heat_loss_to_room"] && isempty(v["teacup_temperature"]["inflows"])
        @test v["heat_loss_to_room"]["kind"] == "flow"
        @test v["heat_loss_to_room"]["equation"] == "(teacup_temperature - room_temperature) / characteristic_time"
        @test Set(v["heat_loss_to_room"]["deps"]) == Set(["teacup_temperature", "room_temperature", "characteristic_time"])
        @test v["teacup_temperature"]["unit"] == "Degrees Fahrenheit"
        @test p["doc"]["time"]["stop"] == 30.0 && p["doc"]["time"]["dt"] == 0.125
        # the layout from the .mdl's sketch next to it
        @test Set(keys(p["layout"]["nodes"])) == Set(keys(v))
    end

    @testset "subscripts, data, limits, descriptions" begin
        p = P.read_mtk_project(joinpath(MTKFIX, "regions", "regions.jl"))
        @test p["mtk"]["source"] === nothing && isempty(p["layout"]["nodes"])
        dims = Dict(d["name"] => d["elements"] for d in p["doc"]["dimensions"])
        @test dims["sector"] == ["A", "B"] && dims["year"] == ["y1", "y2", "y3", "y4"]
        v = byid(p)
        @test v["current"]["dims"] == ["sector"] && v["current"]["kind"] == "auxiliary"
        @test occursin("pysd_ifelse", v["current"]["equation"]) && "scaled" in v["current"]["deps"]
        @test v["scaled"]["dims"] == ["year", "sector"]
        @test v["hist"]["kind"] == "parameter" && v["hist"]["extra"]["mtk"]["constant"] === true
        @test !occursin("#=", v["hist"]["value"])                      # no file:line of the parser
        @test v["hist"]["unit"] == "MW" && v["hist"]["description"] == "Historic capacity of each sector, by year."
        @test v["growth"]["limits"] == [0.0, 5.0] && v["growth"]["description"] == "How much more capacity."
        @test v["total"]["inflows"] == ["building"] && v["total"]["outflows"] == ["retiring"]
        @test v["building"]["kind"] == "flow" && v["retiring"]["kind"] == "flow"
        @test v["total"]["description"] == "Capacity built."
        @test p["doc"]["time"] == Dict("start" => 2000.0, "stop" => 2005.0, "dt" => 0.5, "saveat" => 0.5, "unit" => "")
        @test !haskey(v, "_ticks") && !haskey(v, "N_SECTOR") && !haskey(v, "initial_time")
    end

    @testset "views: one component each, grouped by folder" begin
        p = P.read_mtk_project(joinpath(MTKFIX, "split", "split.jl"))
        @test length(p["mtk"]["files"]) == 4 && p["mtk"]["files"][1] == "split.jl"
        comps = Dict(c["id"] => c for c in p["doc"]["components"])
        @test comps["view_1_submodule_1_view"]["group"] == "View 1"
        @test comps["view_1_submodule_1_view"]["title"] == "Submodule 1"
        @test !haskey(comps["view_2_view"], "group")
        v = byid(p)
        @test v["stock"]["component"] == "view_1_submodule_1_view"
        @test v["other_stock"]["component"] == "view_2_view"
        @test length(P.mtk_code(p)) == 4 && occursin("Equation[", P.mtk_code(p)["modules_split/view_2.jl"])
    end

    @testset "a session: edited in its code" begin
        dir = mtkfixture("teacup")
        s = P.Session()
        ch = P.subscribe!(s)
        p = pycall(s, "POST", "/api/project/open", Dict("path" => joinpath(dir, "teacup.jl")))
        @test p["backend"] == "mtk" && s.project === p && !P.is_readonly(p) && P.is_translated(p)
        P.apply_ops!(s, Any[Dict("op" => "updateVariable", "id" => "room_temperature", "set" => Dict("equation" => "60.0"))])
        e = try P.apply_ops!(s, Any[Dict("op" => "setDimension", "dimension" => Dict("name" => "d", "elements" => ["a"]))]) catch e; e end
        @test e isa P.ApiError && e.status == 409 && occursin("setDimension", e.msg) && occursin("ModelingToolkit", e.msg)
        r = P.apply_ops!(s, Any[Dict("op" => "layout", "set" => Dict("nodes" => Dict("room_temperature" => Dict("x" => 10, "y" => 20))))])
        @test s.project["dirty"]
        e = try pycall(s, "POST", "/api/fragment", Dict("ids" => ["room_temperature"])) catch e; e end
        @test e isa P.ApiError && e.status == 409 && occursin("ModelingToolkit", e.msg)
        # the code view: the files with the unsaved change
        code = pycall(s, "GET", "/api/project/code")
        @test collect(keys(code["files"])) == ["teacup.jl"] && occursin("room_temperature ~ 60.0", code["files"]["teacup.jl"])
        c = pycall(s, "POST", "/api/check", Dict())
        @test c["ok"] && isempty(c["diagnostics"])
        # saving writes the change into the .jl, and the layout next to it; opening it again reads both
        before = read(joinpath(dir, "teacup.jl"), String)
        r = pycall(s, "POST", "/api/project/save", Dict())
        @test sort(r["files"]) == ["teacup.jl", "teacup.studio.json"] && !s.project["dirty"]
        after = read(joinpath(dir, "teacup.jl"), String)
        @test after == replace(before, "room_temperature ~ 70.0" => "room_temperature ~ 60.0")
        q = P.open_project(joinpath(dir, "teacup.jl"))
        @test q["layout"]["nodes"]["room_temperature"] == Dict("x" => 10, "y" => 20)
        @test only(v for v in q["doc"]["variables"] if v["id"] == "room_temperature")["equation"] == "60.0"
        # under another name: refused (the files keep theirs); into another folder: a copy, then the project there
        e = try pycall(s, "POST", "/api/project/save", Dict("name" => "other")) catch e; e end
        @test e isa P.ApiError && e.status == 409 && occursin("another folder", e.msg)
        to = mktempdir()
        r = pycall(s, "POST", "/api/project/save", Dict("path" => to))
        @test isfile(joinpath(to, "teacup.jl")) && isfile(joinpath(to, "teacup.mdl")) && isfile(joinpath(to, "teacup.studio.json"))
        @test s.project["path"] == to && s.project["mtk"]["file"] == joinpath(to, "teacup.jl")
        @test pycall(s, "POST", "/api/project/save", Dict("path" => to))["path"] == to   # its own folder again: a save
        e = try pycall(s, "POST", "/api/project/save", Dict("path" => dir)) catch e; e end
        @test e isa P.ApiError && e.status == 409 && occursin("already in", e.msg)
        # the model as a .zip: its file, its source and the layout
        names = ZipArchives.zip_names(ZipArchives.ZipReader(P.project_zip(s.project)))
        @test "teacup/teacup.jl" in names && "teacup/teacup.mdl" in names && "teacup/teacup.studio.json" in names
        # no XMILE, no Excel inputs
        @test_throws ArgumentError P.export_xmile(s.project)
        e = try P.submit_run(s; inputs = Dict("x" => Dict("file" => "a", "sheet" => "b"))) catch e; e end
        @test e isa P.ApiError && e.status == 400 && occursin("ModelingToolkit", e.msg)
        close(ch)
    end

    @testset "convert needs the original model" begin
        dir = mtkfixture("regions")
        s = P.Session()
        P.set_project!(s, P.read_mtk_project(joinpath(dir, "regions.jl")))
        e = try P.convert_python!(s) catch e; e end
        @test e isa P.ApiError && e.status == 409 && occursin("regions.jl", e.msg) && occursin(".mdl", e.msg)
    end

    have_py_translator() && @testset "convert to PySD.jl from the .mdl next to it" begin
        dir = mtkfixture("teacup")
        s = P.Session()
        P.set_project!(s, P.read_mtk_project(joinpath(dir, "teacup.jl")))
        c = pycall(s, "POST", "/api/project/convert")
        @test !P.is_readonly(c) && c["conversion"]["from"] == "source"
        @test c["conversion"]["file"] == joinpath(dir, "teacup.mdl")
    end

    @testset "runs: the model's run_model, values by variable" begin
        p = P.read_mtk_project(joinpath(MTKFIX, "regions", "regions.jl"))
        file = p["mtk"]["file"]
        P._MTK_LOADED[file] = (P._mtk_stamp(p), FakeMtk)
        try
            empty!(FakeMtk.calls)
            r = P.run_mtk(p)
            @test r.time == [0.0, 1.0, 2.0]
            @test r.values["total"] == [[0.0, 2.0, 4.0]] && r.elements["total"] == [""]
            @test r.elements["current"] == ["A", "B"] && r.values["current"][2] == fill(10.0, 3)
            # a constant of the code: its values, the same at every time
            @test r.dims["hist"] == String[] && r.elements["hist"][2] == "2,1" && r.values["hist"][2] == fill(2.0, 3)
            @test !("_ticks" in r.ids)
            # a variable the module doesn't have: no values, not an error
            @test !haskey(r.values, "scaled")
            # time settings → run_model's keywords; parameters → the problem's
            P.run_mtk(p, Dict{String,Any}(), Dict{String,Any}("stop" => 2003.0, "dt" => 0.25))
            @test FakeMtk.calls[end][2] == Dict(:tspan => (2000.0, 2003.0), :dt => 0.25)
            P.run_mtk(p, Dict{String,Any}("building" => 3.0))
            @test FakeMtk.calls[end][1] == [:building => 3.0] && FakeMtk.prob.p === nothing   # put back
            e = try P.run_mtk(p, Dict{String,Any}("hist" => 1.0)) catch e; e end
            @test e isa P.MtkModelError && occursin("constant", e.msg)
            e = try P.run_mtk(p, Dict{String,Any}(), Dict{String,Any}("stop" => "final_time")) catch e; e end
            @test e isa P.MtkModelError
            # through the runs queue: named and marked as MTK runs
            s = P.Session(p)
            ch = P.subscribe!(s)
            id = P.submit_run(s)
            run = pywait(ch, id)
            @test run.status == "done" && run.backend == "mtk" && endswith(run.name, "(MTK)")
            @test pycall(s, "POST", "/api/runs/$id/series", Dict("ids" => ["total"]))["series"]["total"][""] == [0.0, 2.0, 4.0]
            close(ch)
        finally
            delete!(P._MTK_LOADED, file)
        end
        # missing packages: named, with how to add them
        q = deepcopy(p)
        q["mtk"]["packages"] = Any["PySD", "NoSuchPackageAnywhere"]
        e = try P.run_mtk(q) catch e; e end
        @test e isa P.MtkModelError && occursin("NoSuchPackageAnywhere", e.msg) && occursin("pkg> add", e.msg)
        # a model whose code fails when it's loaded
        dir = mtkfixture("split")
        write(joinpath(dir, "split.jl"), replace(read(joinpath(dir, "split.jl"), String),
              r"^using .*$"m => "using PySD\nerror(\"broken model\")"))
        b = P.read_mtk_project(joinpath(dir, "split.jl"))
        e = try P.run_mtk(b) catch e; e end
        @test e isa P.MtkModelError && occursin("couldn't be loaded", e.msg) && occursin("broken model", e.msg)
    end

    have_mtk() && @testset "a real run with ModelingToolkit" begin
        p = P.read_mtk_project(joinpath(MTKFIX, "teacup", "teacup.jl"))
        r = P.run_mtk(p)
        @test r.time[1] == 0.0 && r.time[end] == 30.0
        @test isapprox(r.values["teacup_temperature"][1][end], 75.0; atol = 5)
        @test all(==(70.0), r.values["room_temperature"][1])
        r2 = P.run_mtk(p, Dict{String,Any}(), Dict{String,Any}("stop" => 10.0))
        @test r2.time[end] == 10.0
        # loaded once: the same module the second time
        @test P._mtk_module(p) === P._mtk_module(p)
        # an unsaved change of an equation: the changed code is run
        s = P.Session(P.read_mtk_project(joinpath(mtkfixture("teacup"), "teacup.jl")))
        P.apply_ops!(s, Any[Dict("op" => "updateVariable", "id" => "room_temperature", "set" => Dict("equation" => "20.0"))])
        r3 = P.run_mtk(s.project)
        @test all(==(20.0), r3.values["room_temperature"][1]) && r3.values["teacup_temperature"][1][end] < 30
    end
end
