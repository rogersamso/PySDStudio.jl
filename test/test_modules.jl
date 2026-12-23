# The module hierarchy (design §3.4): Component.group, folders per module, grouping by title prefix.

const MODULES_MODEL = """
using PySD, DimensionalData

carbon = @equations title = "Carbon cycle" group = "Climate" begin
    @parameters begin
        emissions = 10, [unit = NoUnits]
    end
    @variables begin
        carbon_stock(t), [unit = NoUnits]
    end
    ∂t(carbon_stock) ~ emissions
    carbon_stock(t₀) ~ 100
end

coal = @equations title = "Coal" group = "Energy/Availability" sector = "mining" begin
    @variables begin
        coal_use(t), [unit = NoUnits]
    end
    coal_use ~ 2 * carbon_stock
end

top = @equations begin
    @variables begin
        total(t), [unit = NoUnits]
    end
    total ~ coal_use + carbon_stock
end

modules = Model(carbon, coal, top; time = 0:1:10, time_unit = u"yr")
"""

comp(p, id) = only(c for c in p["doc"]["components"] if c["id"] == id)

@testset "modules" begin
    src = mktempdir()
    write(joinpath(src, "modules.jl"), MODULES_MODEL)
    p1 = P.read_project(src)

    @testset "reading group" begin
        c = comp(p1, "carbon")
        @test c["group"] == "Climate" && c["title"] == "Carbon cycle" && !haskey(c["metadata"], "group")
        @test c["file"] == "climate/carbon_cycle.jl"
        k = comp(p1, "coal")
        @test k["group"] == "Energy/Availability" && k["metadata"] == Dict("sector" => "mining")
        @test k["file"] == "energy/availability/coal.jl"
        @test !haskey(comp(p1, "top"), "group") && !haskey(comp(p1, "top"), "file")
    end

    @testset "folders and round trip" begin
        files = P.generate_code(p1)
        @test haskey(files, "climate/carbon_cycle.jl") && haskey(files, "energy/availability/coal.jl") && haskey(files, "top.jl")
        @test occursin("carbon = @equations title = \"Carbon cycle\" group = \"Climate\" begin", files["climate/carbon_cycle.jl"])
        @test occursin("coal = @equations title = \"Coal\" group = \"Energy/Availability\" sector = \"mining\" begin",
                       files["energy/availability/coal.jl"])
        main = files["modules.jl"]
        @test occursin("include(\"climate/carbon_cycle.jl\")\ninclude(\"energy/availability/coal.jl\")\ninclude(\"top.jl\")", main)
        # module regions and nested parents are layout data like any other
        p1["layout"]["regions"]["group:Energy"] = Dict("x" => 0, "y" => 0, "w" => 100, "h" => 100, "title" => "Energy")
        p1["layout"]["regions"]["group:Energy/Availability"] =
            Dict("x" => 1, "y" => 1, "w" => 50, "h" => 50, "title" => "Availability", "parent" => "group:Energy")
        p1["layout"]["regions"]["coal"] = Dict("x" => 2, "y" => 2, "w" => 10, "h" => 10, "title" => "Coal",
                                               "parent" => "group:Energy/Availability")
        out = mktempdir()
        written = P.write_project(p1, out)
        @test isfile(joinpath(out, "energy", "availability", "coal.jl"))
        p2 = P.read_project(out)
        @test p2["doc"] == p1["doc"]
        @test p2["layout"]["regions"] == p1["layout"]["regions"]
        bytes = Dict(f => read(f) for f in written)
        P.write_project(p2, out)
        @test all(read(f) == b for (f, b) in bytes)          # byte-stable
        m1, m2 = P._build(joinpath(src, "modules.jl")), P.build_model(p2)
        r1, r2 = run_model(m1), run_model(m2)
        @test r1[:total] ≈ r2[:total]
    end

    @testset "updateComponent: group" begin
        s = P.Session(deepcopy(p1))
        P.apply_ops!(s, [Dict("op" => "updateComponent", "id" => "top", "set" => Dict("group" => "Economy/Totals", "title" => "Totals"))])
        @test comp(s.project, "top")["group"] == "Economy/Totals"
        @test comp(s.project, "top")["file"] == "economy/totals/totals.jl"
        r = P.apply_ops!(s, [Dict("op" => "updateComponent", "id" => "carbon", "set" => Dict("group" => nothing))])
        @test !haskey(comp(s.project, "carbon"), "group") && !haskey(comp(s.project, "carbon"), "file")
        @test !haskey(r["patch"]["components"]["carbon"], "group")
        @test haskey(P.generate_code(s.project), "carbon.jl")
        @test_throws P.ApiError P.apply_ops!(s, [Dict("op" => "updateComponent", "id" => "top", "set" => Dict("group" => "A//B"))])
        # an explicit file stays
        P.apply_ops!(s, [Dict("op" => "updateComponent", "id" => "coal", "set" => Dict("file" => "mine.jl")),
                         Dict("op" => "updateComponent", "id" => "coal", "set" => Dict("group" => "Energy"))])
        @test comp(s.project, "coal")["file"] == "mine.jl"
        # layout keys of module regions survive other operations
        P.apply_ops!(s, [Dict("op" => "layout", "set" => Dict("regions" => Dict("group:Energy" => Dict("x" => 0, "y" => 0, "w" => 9, "h" => 9, "title" => "Energy"))))])
        P.apply_ops!(s, [Dict("op" => "deleteComponent", "id" => "coal", "moveVariablesTo" => "top")])
        @test haskey(s.project["layout"]["regions"], "group:Energy")
    end

    function titled(titles)
        p = P.empty_project("big")
        p["doc"]["components"] = Any[Dict{String,Any}("id" => "v$k", "name" => nothing, "title" => t, "metadata" => Dict{String,Any}())
                                     for (k, t) in enumerate(titles)]
        return p
    end

    @testset "group by title prefix" begin
        p = titled(["CLIMATE-Carbon cycle", "ECONOMY-Sectors", "Energy: availability", "Main", "climate - Oceans"])
        patch = P.group_by_title_prefix!(p)
        c = p["doc"]["components"]
        @test [get(x, "group", nothing) for x in c] == ["Climate", "Economy", "Energy", nothing, "Climate"]
        @test [x["title"] for x in c] == ["Carbon cycle", "Sectors", "availability", "Main", "Oceans"]
        @test c[1]["file"] == "climate/carbon_cycle.jl"
        @test Set(keys(patch["components"])) == Set(["v1", "v2", "v3", "v5"])
        @test isempty(P.group_by_title_prefix!(p))           # again: nothing left to group
        # a minority with separators: nothing changes
        q = titled(["Population", "Food", "Cost-benefit"])
        @test isempty(P.group_by_title_prefix!(q)) && !haskey(q["doc"]["components"][3], "group")
        # components that have a group are left alone
        r = titled(["A-b", "C-d"])
        r["doc"]["components"][1]["group"] = "Kept"
        P.group_by_title_prefix!(r)
        @test r["doc"]["components"][1]["group"] == "Kept" && r["doc"]["components"][1]["title"] == "A-b"
        @test r["doc"]["components"][2]["group"] == "C"
        # custom separators
        u = titled(["Energy > Coal", "Energy > Gas"])
        P.group_by_title_prefix!(u; seps = ['>'])
        @test u["doc"]["components"][2]["group"] == "Energy" && u["doc"]["components"][2]["title"] == "Gas"
    end

    @testset "op groupByTitlePrefix" begin
        s = P.Session(titled(["CLIMATE-Carbon cycle", "ECONOMY-Sectors"]))
        r = P.apply_ops!(s, [Dict("op" => "groupByTitlePrefix")])
        @test r["patch"]["components"]["v1"]["group"] == "Climate"
        P.undo!(s)
        @test !haskey(s.project["doc"]["components"][1], "group")
        P.apply_ops!(s, [Dict("op" => "groupByTitlePrefix", "seps" => [":"])])
        @test !haskey(s.project["doc"]["components"][1], "group")
        @test_throws P.ApiError P.apply_ops!(s, [Dict("op" => "groupByTitlePrefix", "seps" => ["ab"])])
    end
end
