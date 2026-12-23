# Layout from the source diagram: MDL sketches and XMILE views (src/sketch.jl).
# `S` is the module under test (PySDStudio, or the stand-in of run_import_tests.jl).

const MODELS = joinpath(@__DIR__, "models")
# the folder of the .mdl corpus models (test/models/mdl; found by its teacup.mdl
# while the folder is being renamed)
if !@isdefined(MDL_DIR)
    const MDL_DIR = let root = joinpath(@__DIR__, "models")
        d = joinpath(root, "mdl")
        isfile(joinpath(d, "teacup.mdl")) ? d :
            only(p for p in readdir(root; join = true) if isfile(joinpath(p, "teacup.mdl")))
    end
end

# a Project with only what the layout needs: ids, names, titles, kinds, flows
function fake_project(vars; comps = [Dict{String,Any}("id" => "equations_view", "name" => nothing, "metadata" => Dict())])
    vs = Any[]
    for v in vars
        d = Dict{String,Any}("id" => v[1], "name" => last(split(v[1], '.')), "kind" => v[2],
                             "component" => comps[1]["id"], "dims" => String[], "unit" => "")
        length(v) >= 3 && v[3] !== nothing && (d["title"] = v[3])
        length(v) >= 4 && (d["inflows"] = v[4]; d["outflows"] = v[5])
        push!(vs, d)
    end
    Dict{String,Any}("format" => "pysdstudio/1", "name" => "m", "path" => nothing,
        "doc" => Dict{String,Any}("variables" => vs, "components" => Any[comps...]),
        "layout" => S.empty_layout(), "version" => 0, "dirty" => false)
end

centre_in(n, r) = r["x"] <= n["x"] <= r["x"] + r["w"] && r["y"] <= n["y"] <= r["y"] + r["h"]

@testset "sketch" begin
    @testset "split fields" begin
        @test S.split_sketch_fields("10,30,\"Rookie-Hours, per Week\",756,418") ==
              ["10", "30", "Rookie-Hours, per Week", "756", "418"]
        @test S.normalize_name("\"Expert-Hours\\nWorked  per_Week\"") == "expert-hours worked per week"
    end

    @testset "teacup: parse" begin
        views = S.parse_mdl_sketch(read(joinpath(MDL_DIR, "teacup.mdl"), String))
        @test length(views) == 1
        v = views[1]
        @test v.name == "View 1"
        @test Set(n.name for n in v.nodes) ==
              Set(["Teacup Temperature", "Heat Loss to Room", "Room Temperature", "Characteristic Time"])
        stock = only(n for n in v.nodes if n.name == "Teacup Temperature")
        @test (stock.x, stock.y, stock.w, stock.h) == (307, 235, 80, 40)
        flow = only(n for n in v.nodes if n.name == "Heat Loss to Room")
        @test (flow.x, flow.y, flow.labelPos) == (408, 235, "bottom")    # on the valve, name below
        f = only(v.flows)
        @test f.name == "Heat Loss to Room" && f.valve == (408.0, 235.0)
        @test Set(e.kind for e in f.ends) == Set([:stock, :cloud])
        @test only(e for e in f.ends if e.kind == :cloud).head == true     # the sink
        @test length(v.links) == 3
    end

    @testset "teacup: layout" begin
        p = fake_project([("teacup_temperature", "stock", "Teacup Temperature", String[], ["heat_loss_to_room"]),
                          ("heat_loss_to_room", "flow", "Heat Loss to Room"),
                          ("room_temperature", "parameter", "Room Temperature"),
                          ("characteristic_time", "parameter", "Characteristic Time")])
        layout, rep = S.layout_and_report(joinpath(MDL_DIR, "teacup.mdl"), p)
        @test layout["format"] == "pysdstudio-layout/1"
        @test Set(keys(layout["nodes"])) == Set(["teacup_temperature", "heat_loss_to_room", "room_temperature", "characteristic_time"])
        @test isempty(rep.unmatched)
        @test keys(layout["regions"]) == Set(["equations_view"])      # one view, one component
        r = layout["regions"]["equations_view"]
        @test r["title"] == "View 1" && (r["x"], r["y"]) == (0, 0)
        @test all(n -> n["region"] == "equations_view" && centre_in(n, r), values(layout["nodes"]))
        st, fl = layout["nodes"]["teacup_temperature"], layout["nodes"]["heat_loss_to_room"]
        @test (st["w"], st["h"]) == (80, 40)
        @test fl["x"] - st["x"] == 408 - 307 && fl["y"] == st["y"]      # relative positions kept
        pts = layout["flows"]["heat_loss_to_room"]["points"]
        @test length(pts) == 2
        @test pts[1]["x"] ≈ st["x"] + 40 && pts[1]["y"] ≈ st["y"]       # leaves the stock at its right side
        sink = layout["clouds"]["heat_loss_to_room:sink"]
        @test (pts[end]["x"], pts[end]["y"]) == (sink["x"], sink["y"])
        @test !haskey(layout["clouds"], "heat_loss_to_room:source")
        # Teacup Temperature → Heat Loss to Room curves (point (340,296), below the chord)
        @test haskey(layout["links"], "teacup_temperature->heat_loss_to_room")
        @test all(l -> -1 <= l["bend"] <= 1, values(layout["links"]))
    end

    @testset "SIR: stock to stock pipes" begin
        p = fake_project([("susceptible", "stock", "Susceptible", String[], ["succumbing"]),
                          ("infectious", "stock", "Infectious", ["succumbing"], ["recovering"]),
                          ("recovered", "stock", "Recovered", ["recovering"], String[]),
                          ("succumbing", "flow", "Succumbing"), ("recovering", "flow", "Recovering"),
                          ("contact_infectivity", "parameter", "Contact Infectivity"),
                          ("total_population", "parameter", "Total Population"),
                          ("duration", "parameter", "Duration")])
        layout, rep = S.layout_and_report(joinpath(MDL_DIR, "SIR.mdl"), p)
        @test length(layout["nodes"]) == 8 && isempty(rep.unmatched)
        @test isempty(layout["clouds"])
        s, i = layout["nodes"]["susceptible"], layout["nodes"]["infectious"]
        pts = layout["flows"]["succumbing"]["points"]
        @test pts[1]["x"] ≈ s["x"] + 40 && pts[end]["x"] ≈ i["x"] - 40   # source → sink
        # links into a valve are links into its flow
        @test any(k -> endswith(k, "->succumbing"), keys(layout["links"]))
    end

    @testset "workforce: clouds, quoted names, orientation from the document" begin
        names = ["Rookies", "Experts", "Task Backlog", "Maturation", "Hiring", "Departure", "Task Arrival",
                 "Task Completion", "Rookie-Hours on Task per Week", "Expert-Hours Worked per Week"]
        ids = [lowercase(replace(n, r"[^A-Za-z]+" => "_")) for n in names]
        p = fake_project([(ids[1], "stock", names[1], ["hiring"], ["maturation"]),
                          (ids[2], "stock", names[2], ["maturation"], ["departure"]),
                          (ids[3], "stock", names[3], ["task_arrival"], ["task_completion"]),
                          [(ids[k], "flow", names[k]) for k in 4:8]...,
                          (ids[9], "auxiliary", nothing), (ids[10], "auxiliary", names[10])])
        layout, rep = S.layout_and_report(joinpath(MDL_DIR, "workforce.mdl"), p)
        # no title: found by PySD's name rule
        @test haskey(layout["nodes"], "rookie_hours_on_task_per_week")
        @test haskey(layout["nodes"], "expert_hours_worked_per_week")
        @test Set(keys(layout["clouds"])) == Set(["hiring:source", "departure:sink", "task_arrival:source", "task_completion:sink"])
        h = layout["flows"]["hiring"]["points"]
        @test h[1]["x"] < h[end]["x"]           # cloud (left) → Rookies
        @test "Hours of Supervision Required per Rookie Per Week" in rep.unmatched
    end

    @testset "views become regions in a grid; shadows dropped" begin
        mdl = """
        {UTF-8}
        a = 1 ~ ~ |
        \\\\\\---/// Sketch information - do not modify anything except names
        V300  Do not put anything below this section - it will be ignored
        *First view
        \$192-192-192,0,Times New Roman|12||0-0-0|0-0-0|0-0-255|-1--1--1|-1--1--1|72,72,100,0
        10,1,Stock A,100,100,40,20,3,3,0,0,0,0,0,0
        10,2,Rate B,300,100,30,8,8,3,0,0,0,0,0,0
        10,3,Time,300,200,26,11,8,2,0,3,-1,0,0,0,128-128-128,0-0-0,|12||128-128-128
        1,4,2,1,1,0,0,0,0,64,0,-1--1--1,,1|(200,60)|
        *Second view
        \$192-192-192,0,Times New Roman|12||0-0-0|0-0-0|0-0-255|-1--1--1|-1--1--1|72,72,100,0
        10,1,Rate B,500,500,30,8,8,2,0,3,-1,0,0,0,128-128-128,0-0-0,|12||128-128-128
        10,2,Aux C,700,500,30,8,8,3,0,0,0,0,0,0
        10,3,Aux D,700,900,30,8,8,3,0,0,0,0,0,0
        1,4,1,2,0,0,0,0,0,64,0,-1--1--1,,1|(600,500)|
        *Empty view
        \$192-192-192,0,Times New Roman|12||0-0-0|0-0-0|0-0-255|-1--1--1|-1--1--1|72,72,100,0
        12,1,0,100,100,50,20,8,7,0,0,-1,0,0,0
        ///---\\\\\\
        :L<%^E!@
        """
        path = joinpath(mktempdir(), "views.mdl")
        write(path, mdl)
        comps = [Dict{String,Any}("id" => "first_view_view", "name" => nothing, "title" => "First view", "metadata" => Dict()),
                 Dict{String,Any}("id" => "second_view_view", "name" => nothing, "title" => "Second view", "metadata" => Dict())]
        p = fake_project([("stock_a", "stock", "Stock A", String[], String[]), ("rate_b", "auxiliary", "Rate B"),
                          ("aux_c", "auxiliary", "Aux C"), ("aux_d", "auxiliary", "Aux D")]; comps)
        layout, rep = S.layout_and_report(path, p)
        @test rep.views == 2 && rep.grid == (1, 2)
        @test Set(keys(layout["regions"])) == Set(["first_view_view", "second_view_view"])
        r1, r2 = layout["regions"]["first_view_view"], layout["regions"]["second_view_view"]
        @test r1["title"] == "First view" && r2["title"] == "Second view"
        @test r2["x"] >= r1["x"] + r1["w"] && r2["y"] == r1["y"]       # left to right
        @test layout["nodes"]["rate_b"]["region"] == "first_view_view"   # its ghost in view 2 is dropped
        @test layout["nodes"]["aux_c"]["region"] == "second_view_view"
        @test centre_in(layout["nodes"]["aux_d"], r2) && centre_in(layout["nodes"]["stock_a"], r1)
        @test !haskey(layout["nodes"], "time") && "Time" ∉ rep.unmatched  # a shadow, dropped before matching
        @test haskey(layout["links"], "rate_b->stock_a")
        @test !haskey(layout["links"], "rate_b->aux_c")                   # straight: no entry
        # without matching components: "view:<name>"
        p2 = fake_project([("stock_a", "stock", "Stock A", String[], String[]), ("aux_c", "auxiliary", "Aux C")];
                          comps = [comps[1], Dict{String,Any}("id" => "x", "name" => nothing, "metadata" => Dict())])
        l2, _ = S.layout_and_report(path, p2)
        @test Set(keys(l2["regions"])) == Set(["first_view_view", "view:Second view"])
    end

    @testset "XMILE: SIR" begin
        for file in ("SIR.xmile", "SIR.stmx")
            views = S.read_source_views(joinpath(MODELS, "xmile", file))
            @test length(views) == 1
            p = fake_project([("susceptible", "stock", "Susceptible", String[], ["succumbing"]),
                              ("infectious", "stock", "Infectious", ["succumbing"], ["recovering"]),
                              ("recovered", "stock", "Recovered", ["recovering"], String[]),
                              ("succumbing", "flow", "Succumbing"), ("recovering", "flow", "Recovering"),
                              ("contact_infectivity", "parameter", "Contact Infectivity"),
                              ("total_population", "parameter", "Total Population"),
                              ("duration", "parameter", "Duration")])
            layout, rep = S.layout_and_report(joinpath(MODELS, "xmile", file), p)
            @test length(layout["nodes"]) == 8
            @test isempty(layout["clouds"])
            pts = layout["flows"]["succumbing"]["points"]
            @test length(pts) == 2 && pts[1]["x"] < pts[2]["x"]
            @test all(l -> -1 <= l["bend"] <= 1, values(layout["links"]))
        end
    end

    @testset "XMILE: modules, names with \\n" begin
        views = S.read_source_views(joinpath(MODELS, "xmile", "hares_and_lynxes_modules", "model.xmile"))
        @test [v.name for v in views] == ["main", "hares", "lynxes"]
        @test any(n -> n.name == "size_of_one\\ntime_lynx_harvest", views[1].nodes)
        lynx = views[3]
        harvest = only(f for f in lynx.flows if f.name == "harvest")
        @test harvest.ends[1].pt == (198.0, 117.0) && harvest.ends[2].pt == (198.0, 232.0)
        p = fake_project([("size_of_one_time_lynx_harvest", "parameter", nothing), ("area", "parameter", nothing),
                          ("harvest", "flow", nothing), ("lynxes", "stock", nothing, String[], ["harvest"])])
        layout, rep = S.layout_and_report(joinpath(MODELS, "xmile", "hares_and_lynxes_modules", "model.xmile"), p)
        @test haskey(layout["nodes"], "size_of_one_time_lynx_harvest")
        @test layout["nodes"]["lynxes"]["region"] == "view:hares"      # first view that draws it
        @test haskey(layout["clouds"], "harvest:sink") && !haskey(layout["clouds"], "harvest:source")
    end
end

# ---------------------------------------------------------------------------
# Modules: nested regions

const MODULE_VIEWS = ["CLIMATE-Carbon cycle", "CLIMATE-Temperature", "ENERGY-SUPPLY-Coal",
                      "ENERGY-SUPPLY-Gas", "ENERGY-Demand", "Intro"]

"""An .mdl model with one stock per view, views named as `MODULE_VIEWS`."""
function modules_mdl(dir)
    io = IOBuffer()
    println(io, "{UTF-8}")
    for k in eachindex(MODULE_VIEWS)
        println(io, "Stock $k = INTEG(Rate $k, 1)\n\t~\tunit\n\t~\t\t|\n")
        println(io, "Rate $k = $(k / 10)\n\t~\tunit/Month\n\t~\t\t|\n")
    end
    println(io, "********************************************************\n\t.Control\n********************************************************~\n\t\tSimulation Control Parameters\n\t|\n")
    for (n, v) in (("FINAL TIME", 10), ("INITIAL TIME", 0), ("SAVEPER", 1), ("TIME STEP", 1))
        println(io, "$n = $v\n\t~\tMonth\n\t~\t\t|\n")
    end
    println(io, "\\\\\\---/// Sketch information - do not modify anything except names\nV300  Do not put anything below this section - it will be ignored")
    for (k, v) in enumerate(MODULE_VIEWS)
        println(io, "*", v)
        println(io, "\$192-192-192,0,Times New Roman|12||0-0-0|0-0-0|0-0-255|-1--1--1|-1--1--1|72,72,100,0")
        println(io, "10,1,Stock $k,$(100k),$(50k),40,20,3,3,0,0,0,0,0,0")
        println(io, "10,2,Rate $k,$(100k + 300),$(50k + 200 * k),30,8,8,3,0,0,0,0,0,0")
        println(io, "1,3,2,1,1,0,0,0,0,64,0,-1--1--1,,1|($(100k + 150),$(50k + 40))|")
    end
    println(io, "///---\\\\\\\n:L<%^E!@\n9:Current\n15:0,0,0,0,0,0\n19:100,0\n")
    path = joinpath(dir, "modules.mdl")
    write(path, String(take!(io)))
    path
end

inside(a, b) = b["x"] <= a["x"] && a["x"] + a["w"] <= b["x"] + b["w"] && b["y"] <= a["y"] && a["y"] + a["h"] <= b["y"] + b["h"]
overlap(a, b) = a["x"] < b["x"] + b["w"] && b["x"] < a["x"] + a["w"] && a["y"] < b["y"] + b["h"] && b["y"] < a["y"] + a["h"]

"""The hierarchy's rules: children inside parents, siblings apart, nodes inside their regions."""
function check_hierarchy(layout)
    regs = layout["regions"]
    for (k, r) in regs
        p = get(r, "parent", nothing)
        p === nothing && continue
        @test haskey(regs, p) && startswith(p, "group:")
        @test inside(r, regs[p])
    end
    keys_ = collect(keys(regs))
    for i in eachindex(keys_), j in i+1:length(keys_)
        a, b = regs[keys_[i]], regs[keys_[j]]
        get(a, "parent", nothing) == get(b, "parent", nothing) && @test !overlap(a, b)
    end
    for n in values(layout["nodes"])
        @test centre_in(n, regs[n["region"]])
        @test !startswith(n["region"], "group:")
    end
end

@testset "modules: nested regions" begin
    path = modules_mdl(mktempdir())
    comps = Any[]
    vars = []
    for (k, v) in enumerate(MODULE_VIEWS)
        parts = split(v, '-')
        c = Dict{String,Any}("id" => "v$(k)_view", "name" => nothing, "title" => String(parts[end]), "metadata" => Dict())
        length(parts) > 1 && (c["group"] = join(uppercasefirst.(lowercase.(parts[1:end-1])), '/'))
        push!(comps, c)
        push!(vars, ("stock_$k", "stock", "Stock $k", String[], String[]), ("rate_$k", "auxiliary", "Rate $k"))
    end
    p = fake_project(vars; comps)
    for v in p["doc"]["variables"]   # (fake_project puts every variable in the first component)
        v["component"] = "v$(last(v["id"]))_view"
    end
    layout, rep = S.layout_and_report(path, p)
    regs = layout["regions"]
    @test Set(k for k in keys(regs) if startswith(k, "group:")) ==
          Set(["group:Climate", "group:Energy", "group:Energy/Supply"])
    @test rep.modules == 3 && rep.depth == 3 && rep.top == 3        # Climate, Energy, Intro
    @test !haskey(regs["group:Climate"], "parent")
    @test regs["group:Energy/Supply"]["parent"] == "group:Energy"
    @test regs["group:Energy/Supply"]["title"] == "Supply"
    @test regs["v3_view"]["parent"] == "group:Energy/Supply" && regs["v3_view"]["title"] == "Coal"
    @test regs["v5_view"]["parent"] == "group:Energy"
    @test !haskey(regs["v6_view"], "parent")                          # Intro: top level
    @test layout["nodes"]["stock_3"]["region"] == "v3_view"
    check_hierarchy(layout)
    # relative positions inside a view are kept
    n1, n2 = layout["nodes"]["stock_4"], layout["nodes"]["rate_4"]
    @test (n2["x"] - n1["x"], n2["y"] - n1["y"]) == (300, 800)
end

@testset "modules: the .mdl corpus stays flat" begin
    for f in ("teacup.mdl", "SIR.mdl", "workforce.mdl")
        views = S.read_source_views(joinpath(MDL_DIR, f))
        p = fake_project([(lowercase(replace(n.name, r"[^A-Za-z]+" => "_")), "auxiliary", n.name) for v in views for n in v.nodes])
        layout, rep = S.layout_and_report(joinpath(MDL_DIR, f), p)
        @test rep.modules == 0 && rep.depth == 1 && rep.top == 1
        @test all(r -> !haskey(r, "parent"), values(layout["regions"]))
        check_hierarchy(layout)
    end
end
