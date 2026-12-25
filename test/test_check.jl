@testset "check" begin
    s = P.Session(P.read_project(joinpath(DSL, "teacup")))
    r = P.check_project(s.project; session = s)
    @test r["ok"] && isempty(r["global"])
    @test P.build_model(s.project; session = s) isa PySD.Model
    @test length(filter(k -> startswith(k, "build:"), collect(keys(s.cache)))) == 1
    P.build_model(s.project; session = s)                       # cached
    @test length(filter(k -> startswith(k, "build:"), collect(keys(s.cache)))) == 1

    # a unit that doesn't add up
    P.apply_ops!(s, [Dict("op" => "updateVariable", "id" => "heat_loss_to_room",
                          "set" => Dict("equation" => "teacup_temperature - room_temperature"))])
    r = P.check_project(s.project; session = s)
    @test haskey(r["diagnostics"], "heat_loss_to_room") || haskey(r["diagnostics"], "teacup_temperature")
    @test all(d -> d["source"] in ("units", "parse"), vcat(values(r["diagnostics"])...))

    # a build error, mapped to the variable
    P.apply_ops!(s, [Dict("op" => "updateVariable", "id" => "smoothed_loss", "set" => Dict("equation" => "nothere + 1"))])
    r = P.check_project(s.project; session = s)
    @test !r["ok"]
    @test any(d -> d["source"] == "build", get(r["diagnostics"], "smoothed_loss", Any[]))

    # an unknown unit: said in plain words, on the variables that use it
    s = P.Session(P.read_project(joinpath(DSL, "teacup")))
    P.apply_ops!(s, [Dict("op" => "updateVariable", "id" => "room_temperature", "set" => Dict("unit" => "person"))])
    r = P.check_project(s.project; session = s)
    d = only(r["diagnostics"]["room_temperature"])
    @test startswith(d["message"], "unknown unit `person` (the unit of `room_temperature`): neither Unitful nor PySD.jl")
    @test occursin("Units tab", d["message"])
    @test P._unit_hint("Symbol zz could not be found in unit modules Module[Unitful]", Dict("variables" => Any[])) ==
          "unknown unit `zz`: neither Unitful nor PySD.jl defines it. Use a unit they know, such as people, dollar, month or 1/yr, or define it in the Units tab."
    @test P._unit_hint("other", Dict("variables" => Any[])) == "other"
end
