# Export → ModelingToolkit (src/mtkexport.jl): the project written as ModelingToolkit code by
# PySD.jl's write_mtk (unsaved edits included), read back as a ModelingToolkit model, the route's
# answers and refusals; with ModelingToolkit in the environment, the written model runs as the DSL one.

_mx_var(p, id) = only(v for v in p["doc"]["variables"] if v["id"] == id)

@testset "Export → ModelingToolkit" begin
    p = P.read_project(joinpath(DSL, "teacup"))

    @testset "names and folders" begin
        @test P.mtk_export_name(p) == "teacup"
        @test P.mtk_export_name(merge(p, Dict("name" => "not a name"))) == "model"
        @test P.mtk_export_folder(p) == joinpath(p["path"], "teacup_mtk")
        @test P.mtk_export_folder(p, "~/x") == abspath(expanduser("~/x"))
        e = try P.mtk_export_folder(merge(p, Dict("path" => nothing))) catch e; e end
        @test e isa P.ApiError && e.status == 409
    end

    @testset "written, and read back as a ModelingToolkit model" begin
        dir = mktempdir()
        s = P.Session(deepcopy(p))
        setvalue!(x) = P.apply_ops!(s, Any[Dict("op" => "updateVariable", "id" => "characteristic_time",
                                                 "set" => Dict("value" => x))])
        setvalue!("12.5")                                              # an unsaved edit: written
        f = P.write_mtk_project(s.project, dir)
        @test f == joinpath(dir, "teacup.jl")
        code = read(f, String)
        @test occursin("@named sys = System(eqs, t)", code) && occursin("@parameters characteristic_time = 12.5", code)
        b = P.read_mtk_project(f)
        @test P.is_mtk(b)
        @test Set(v["id"] for v in b["doc"]["variables"]) ⊇ Set(["teacup_temperature", "heat_loss_to_room", "room_temperature"])
        # written again on each export
        setvalue!("9.0")
        P.write_mtk_project(s.project, dir)
        @test occursin("@parameters characteristic_time = 9.0", read(f, String))
    end

    @testset "what can't be written, a model that doesn't build" begin
        q = deepcopy(p)
        _mx_var(q, "heat_loss_to_room")["equation"] = "random_uniform(0, 1; seed = 7)"
        e = try P.write_mtk_project(q, mktempdir()) catch e; e end
        @test e isa P.ApiError && e.status == 409 && occursin("random draws", e.msg) && !occursin("write_mtk:", e.msg)
        _mx_var(q, "heat_loss_to_room")["equation"] = "no_such_name + 1"
        e = try P.write_mtk_project(q, mktempdir()) catch e; e end
        @test e isa P.ApiError && e.status == 422 && occursin("doesn't build", e.msg)
    end

    @testset "the route" begin
        dir = mktempdir()
        q = deepcopy(p)
        q["path"] = dir
        s = P.Session(q)
        call(body) = P.handle(s, HTTP.Request("POST", "/api/project/mtk", ["Content-Type" => "application/json"], JSON3.write(body)))
        ans(r) = JSON3.read(String(r.body))
        r = call(Dict())
        @test r.status == 200
        a = ans(r)
        @test a.name == "teacup.jl" && occursin("# Model teacup", a.code) && !haskey(a, :file)
        @test !isdir(joinpath(dir, "teacup_mtk"))
        a = ans(call(Dict("save" => true)))
        @test a.file == joinpath(dir, "teacup_mtk", "teacup.jl") && isfile(a.file) && !haskey(a, :code)
        a = ans(call(Dict("path" => joinpath(dir, "elsewhere"))))
        @test a.file == joinpath(dir, "elsewhere", "teacup.jl")
        @test haskey(ans(call(Dict("path" => ""))), :code)
        @test call(Dict("path" => 3)).status == 400
        s.project["path"] = nothing
        r = call(Dict("save" => true))
        @test r.status == 409 && occursin("isn't saved yet", ans(r).error)
        s.project["backend"] = "mtk"
        r = call(Dict())
        @test r.status == 409 && occursin("ModelingToolkit model already", ans(r).error)
        s.project["backend"] = "python"
        r = call(Dict())
        @test r.status == 409 && occursin("convert it to PySD.jl first", ans(r).error)
    end

    have_mtk() && @testset "the written model runs as the DSL model" begin
        f = P.write_mtk_project(p, mktempdir())
        r = P.run_mtk(P.read_mtk_project(f))
        d = Base.invokelatest(PySD.run_model, P.build_model(p))
        @test r.time ≈ collect(d.time)
        @test r.values["teacup_temperature"][1] ≈ collect(d[:teacup_temperature]) rtol = 1e-12
    end
end
