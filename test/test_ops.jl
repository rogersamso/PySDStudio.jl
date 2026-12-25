# the next event of a channel, or an error after `timeout` seconds
function take_event(ch; timeout = 10)
    t = @async take!(ch)
    timedwait(() -> istaskdone(t), timeout) === :ok || error("no event in $timeout s")
    return fetch(t)
end

@testset "operations" begin
    base = P.read_project(joinpath(DSL, "teacup"))
    newsession() = P.Session(deepcopy(base))
    ops!(s, ops...) = P.apply_ops!(s, collect(Any, ops); by = "test")
    var(s, id) = (i = P._findvar(s.project, id); i === nothing ? nothing : s.project["doc"]["variables"][i])

    @testset "addVariable, layout, undo, redo" begin
        s = newsession()
        ch = P.subscribe!(s)
        r = ops!(s, Dict("op" => "addVariable", "variable" => Dict("id" => "k", "name" => "k", "component" => "cooling",
                         "kind" => "parameter", "dims" => [], "unit" => "1/minute", "value" => "0.1"),
                         "layout" => Dict("x" => 10, "y" => 20)))
        @test r["version"] == 1 && s.project["dirty"]
        @test r["patch"]["variables"]["k"]["value"] == "0.1"
        @test r["patch"]["layout"]["nodes"]["k"] == Dict("x" => 10, "y" => 20)
        type, json = take_event(ch)
        ev = JSON3.read(json)
        @test type == "ops" && ev.type == "ops" && ev.by == "test" && ev.version == 1
        # an auxiliary using it gets deps
        ops!(s, Dict("op" => "addVariable", "variable" => Dict("name" => "loss2", "kind" => "auxiliary",
                     "equation" => "k * teacup_temperature")))
        @test var(s, "loss2")["deps"] == ["k", "teacup_temperature"]
        @test P.undo!(s)["version"] == 3
        @test var(s, "loss2") === nothing
        take_event(ch); type, json = take_event(ch)
        @test JSON3.read(json).patch.variables.loss2 === nothing
        P.redo!(s)
        @test var(s, "loss2") !== nothing
        P.undo!(s); P.undo!(s)
        @test var(s, "k") === nothing && !haskey(s.project["layout"]["nodes"], "k")
        @test P.undo!(s)["version"] == s.project["version"]        # nothing more to undo
    end

    @testset "validation is atomic" begin
        s = newsession()
        v0 = s.project
        bad = [Dict("op" => "addVariable", "variable" => Dict("name" => "ok1", "kind" => "auxiliary", "equation" => "1")),
               Dict("op" => "addVariable", "variable" => Dict("name" => "2bad", "kind" => "auxiliary"))]
        @test_throws P.ApiError ops!(s, bad...)
        @test s.project === v0 && isempty(s.undo)
        for op in [Dict("op" => "addVariable", "variable" => Dict("name" => "room_temperature", "kind" => "parameter", "value" => "1")),
                   Dict("op" => "addVariable", "variable" => Dict("name" => "x", "kind" => "weird")),
                   Dict("op" => "addVariable", "variable" => Dict("name" => "x", "kind" => "stock", "equation" => "1")),
                   Dict("op" => "addVariable", "variable" => Dict("name" => "x", "kind" => "auxiliary", "dims" => ["nope"])),
                   Dict("op" => "updateVariable", "id" => "nope", "set" => Dict()),
                   Dict("op" => "connectFlow", "stock" => "room_temperature", "flow" => "heat_loss_to_room", "direction" => "in"),
                   Dict("op" => "connectFlow", "stock" => "teacup_temperature", "flow" => "room_temperature", "direction" => "in"),
                   Dict("op" => "nope")]
            @test_throws P.ApiError ops!(s, op)
        end
        e = try ops!(s, Dict("op" => "updateVariable", "id" => "nope", "set" => Dict())) catch e e end
        @test e.status == 404
    end

    @testset "updateVariable, kinds" begin
        s = newsession()
        r = ops!(s, Dict("op" => "updateVariable", "id" => "room_temperature", "set" => Dict("value" => "72", "description" => nothing)))
        @test var(s, "room_temperature")["value"] == "72" && !haskey(var(s, "room_temperature"), "description")
        @test collect(keys(r["patch"]["variables"])) == ["room_temperature"]
        ops!(s, Dict("op" => "updateVariable", "id" => "room_temperature", "set" => Dict("kind" => "auxiliary")))
        v = var(s, "room_temperature")
        @test v["kind"] == "auxiliary" && v["equation"] == "72" && !haskey(v, "value")
        @test_throws P.ApiError ops!(s, Dict("op" => "updateVariable", "id" => "room_temperature", "set" => Dict("name" => "x")))
    end

    @testset "delete and rename" begin
        s = newsession()
        ops!(s, Dict("op" => "layout", "set" => Dict("nodes" => Dict("heat_loss_to_room" => Dict("x" => 1, "y" => 2)),
                                                        "clouds" => Dict("heat_loss_to_room:sink" => Dict("x" => 3, "y" => 4)),
                                                        "links" => Dict("room_temperature->heat_loss_to_room" => Dict("bend" => 0.2)))))
        r = ops!(s, Dict("op" => "renameVariable", "id" => "heat_loss_to_room", "newName" => "loss"))
        @test var(s, "heat_loss_to_room") === nothing
        @test var(s, "teacup_temperature")["outflows"] == ["loss"]
        @test var(s, "smoothed_loss")["equation"] == "smooth(loss, 2) * cooling_effect(t)"
        @test var(s, "initial_loss")["equation"] == "loss(t₀)"
        @test r["patch"]["variables"]["heat_loss_to_room"] === nothing
        @test haskey(r["patch"]["variables"], "smoothed_loss") && haskey(r["patch"]["variables"], "teacup_temperature")
        L = s.project["layout"]
        @test haskey(L["nodes"], "loss") && haskey(L["clouds"], "loss:sink") && haskey(L["links"], "room_temperature->loss")
        @test r["patch"]["layout"]["nodes"]["heat_loss_to_room"] === nothing
        ops!(s, Dict("op" => "renameVariable", "id" => "room_temperature", "newName" => "room"))
        @test var(s, "loss")["equation"] == "(teacup_temperature - room) / characteristic_time"
        r = ops!(s, Dict("op" => "deleteVariable", "id" => "loss"))
        @test var(s, "teacup_temperature")["outflows"] == []
        @test isempty(s.project["layout"]["nodes"]) && isempty(s.project["layout"]["links"])
        @test "loss" in [d["message"] for d in var(s, "smoothed_loss")["diagnostics"]] ||
              any(d -> occursin("loss", d["message"]), var(s, "smoothed_loss")["diagnostics"])
    end

    @testset "flows" begin
        s = newsession()
        ops!(s, Dict("op" => "addVariable", "variable" => Dict("name" => "heating", "kind" => "auxiliary", "equation" => "1", "unit" => "°F/minute")),
                Dict("op" => "connectFlow", "stock" => "teacup_temperature", "flow" => "heating", "direction" => "in"))
        v = var(s, "teacup_temperature")
        @test v["inflows"] == ["heating"] && var(s, "heating")["kind"] == "flow"
        @test "heating" in v["deps"]
        ops!(s, Dict("op" => "connectFlow", "stock" => "teacup_temperature", "flow" => "heating", "direction" => "out"))
        @test var(s, "teacup_temperature")["outflows"] == ["heat_loss_to_room", "heating"]
        @test var(s, "teacup_temperature")["inflows"] == []
        ops!(s, Dict("op" => "disconnectFlow", "stock" => "teacup_temperature", "flow" => "heating"))
        @test var(s, "teacup_temperature")["outflows"] == ["heat_loss_to_room"]
        @test P.stock_rate(var(s, "teacup_temperature")) == "-heat_loss_to_room"
    end

    @testset "components, dimensions, inputs, units, code, settings" begin
        s = newsession()
        ops!(s, Dict("op" => "addComponent", "component" => Dict("id" => "extra_view", "name" => "extra"),
                     "region" => Dict("x" => 0, "y" => 0, "w" => 10, "h" => 10, "title" => "Extra")))
        @test s.project["layout"]["regions"]["extra_view"]["title"] == "Extra"
        r = ops!(s, Dict("op" => "moveToComponent", "ids" => ["cooling_effect"], "component" => "extra_view"))
        @test var(s, "extra.cooling_effect")["component"] == "extra_view"
        @test r["patch"]["variables"]["cooling_effect"] === nothing
        ops!(s, Dict("op" => "updateComponent", "id" => "extra_view", "set" => Dict("name" => "more", "title" => "More")))
        @test var(s, "more.cooling_effect") !== nothing
        ops!(s, Dict("op" => "deleteComponent", "id" => "extra_view", "moveVariablesTo" => "cooling"))
        @test var(s, "cooling_effect")["component"] == "cooling" && length(s.project["doc"]["components"]) == 1
        @test !haskey(s.project["layout"]["regions"], "extra_view")

        ops!(s, Dict("op" => "setDimension", "dimension" => Dict("name" => "cup", "elements" => ["small", "large"])),
                Dict("op" => "setDimension", "dimension" => Dict("name" => "big", "elements" => ["large"], "subrangeOf" => "cup")),
                Dict("op" => "addVariable", "variable" => Dict("name" => "volume", "kind" => "parameter", "dims" => ["cup"], "value" => "[200, 400]")))
        @test_throws P.ApiError ops!(s, Dict("op" => "deleteDimension", "name" => "cup"))
        @test_throws P.ApiError ops!(s, Dict("op" => "setDimension", "dimension" => Dict("name" => "bad", "elements" => ["x"], "subrangeOf" => "cup")))
        ops!(s, Dict("op" => "deleteDimension", "name" => "big"))
        @test [d["name"] for d in s.project["doc"]["dimensions"]] == ["cup"]

        ops!(s, Dict("op" => "setInput", "input" => Dict("name" => "scenario", "file" => "inputs.xlsx", "sheet" => "Base")),
                Dict("op" => "setUnit", "unit" => Dict("symbol" => "cup", "name" => "Cup", "definition" => "")),
                Dict("op" => "setCode", "block" => Dict("id" => "c1", "file" => "code.jl", "source" => "helper(x) = 2x")),
                Dict("op" => "setTime", "time" => Dict("stop" => 60, "unit" => "minute")),
                Dict("op" => "setNumerics", "numerics" => "python"))
        d = s.project["doc"]
        @test d["inputs"][1]["sheet"] == "Base" && d["units"][1]["symbol"] == "cup" && d["code"][1]["id"] == "c1"
        @test d["time"]["stop"] == 60 && d["numerics"] == "python"
        code = P.generate_code(s.project)
        @test occursin("scenario = excel(joinpath(@__DIR__, \"inputs.xlsx\"), \"Base\")", code["inputs.jl"])
        @test occursin("@refunit cup \"cup\" Cup", code["units.jl"])
        @test occursin("helper(x) = 2x", code["code.jl"])
        @test occursin("time = 0:0.125:60", code["teacup.jl"]) && occursin("numerics = :python", code["teacup.jl"])
        r = ops!(s, Dict("op" => "deleteInput", "name" => "scenario"), Dict("op" => "deleteUnit", "symbol" => "cup"),
                    Dict("op" => "deleteCode", "id" => "c1"))
        @test r["patch"]["inputs"]["scenario"] === nothing && r["patch"]["code"]["c1"] === nothing
        @test_throws P.ApiError ops!(s, Dict("op" => "setTime", "time" => Dict("stop" => "1x")))
    end

    @testset "lenses, stories, pure moves undo" begin
        s = newsession()
        r = ops!(s, Dict("op" => "setLenses", "lenses" => [Dict("id" => "l1", "name" => "L", "query" => Dict("kind" => "loop", "ids" => []))]),
                    Dict("op" => "setStories", "stories" => []))
        @test haskey(r["patch"], "lenses") && !haskey(r["patch"], "stories")
        ops!(s, Dict("op" => "layout", "set" => Dict("nodes" => Dict("k" => Dict("x" => 1, "y" => 1)))))
        ops!(s, Dict("op" => "layout", "set" => Dict("nodes" => Dict("k" => nothing))))
        @test !haskey(s.project["layout"]["nodes"], "k")
        P.undo!(s)
        @test s.project["layout"]["nodes"]["k"]["x"] == 1
    end

    @testset "automatic layout: not an edit" begin
        s = newsession()
        @test !s.project["dirty"]
        auto(nodes) = Dict("op" => "layout", "auto" => true, "set" => Dict("nodes" => nodes))
        r = ops!(s, auto(Dict("teacup_temperature" => Dict("x" => 5, "y" => 6))))
        @test r["version"] == 1 && !haskey(r["patch"], "dirty")
        @test !s.project["dirty"] && isempty(s.undo)
        @test s.project["layout"]["nodes"]["teacup_temperature"]["x"] == 5
        @test P.is_automatic(Any[auto(Dict())]) && !P.is_automatic(Any[]) &&
              !P.is_automatic(Any[auto(Dict()), Dict("op" => "setNumerics", "numerics" => "python")]) &&
              !P.is_automatic(Any[Dict("op" => "layout", "set" => Dict())])
        # after an edit: stays dirty, undo still undoes the edit, a redo survives a later placement
        ops!(s, Dict("op" => "setNumerics", "numerics" => "python"))
        ops!(s, auto(Dict("room_temperature" => Dict("x" => 1, "y" => 1))))
        @test s.project["dirty"] && length(s.undo) == 1
        P.undo!(s)
        @test s.project["doc"]["numerics"] == "julia"
        ops!(s, auto(Dict("room_temperature" => Dict("x" => 2, "y" => 2))))
        @test length(s.redo) == 1
        P.redo!(s)
        @test s.project["doc"]["numerics"] == "python"
        # mixed with a real edit: an edit
        s2 = newsession()
        ops!(s2, auto(Dict()), Dict("op" => "setNumerics", "numerics" => "python"))
        @test s2.project["dirty"] && length(s2.undo) == 1
    end

    @testset "undo back to the saved state is clean" begin
        s = newsession()
        num(x) = Dict("op" => "setNumerics", "numerics" => x)
        ch = P.subscribe!(s)
        ops!(s, num("python")); take_event(ch)
        @test s.project["dirty"]
        P.undo!(s)                                               # back as opened
        @test !s.project["dirty"]
        _, json = take_event(ch)
        @test JSON3.read(json).patch.dirty == false
        P.redo!(s)
        @test s.project["dirty"]
        # saved after two edits: undo makes it dirty, redo clean again
        ops!(s, num("julia"))
        mktempdir() do dir
            P.save_project!(s, joinpath(dir, "cup"))
            @test !s.project["dirty"] && s.saved == 2
            P.undo!(s)
            @test s.project["dirty"] && s.project["path"] == joinpath(dir, "cup")
            P.redo!(s)
            @test !s.project["dirty"]
            ops!(s, num("python"))
            P.undo!(s)
            @test !s.project["dirty"]
            # an edit after undoing past the save: the saved state is gone for good
            P.undo!(s)
            ops!(s, num("python"))
            @test s.saved == -1
            P.undo!(s); P.undo!(s)
            @test s.project["dirty"] && isempty(s.undo)
        end
        # an imported (dirty) project never becomes clean by undoing
        imp = deepcopy(base); imp["dirty"] = true
        P.set_project!(s, imp)
        @test s.saved == -1
        ops!(s, num("python")); P.undo!(s)
        @test s.project["dirty"]
        @test P.Session(deepcopy(imp)).saved == -1
        # the 500-step cap shifts the saved depth, and drops it when it falls off
        s = newsession()
        for k in 1:500
            ops!(s, num(isodd(k) ? "python" : "julia"))
        end
        s.saved = 2
        ops!(s, num("python"))
        @test length(s.undo) == 500 && s.saved == 1
        s.saved = 0
        ops!(s, num("julia"))
        @test s.saved == -1
    end

    @testset "renames across components" begin
        s = P.Session(P.read_project(joinpath(DSL, "supply_chain")))
        ops!(s, Dict("op" => "renameVariable", "id" => "retailer.orders_placed", "newName" => "orders"))
        @test var(s, "wholesaler.incoming_orders")["equation"] == "retailer.orders"
        @test var(s, "retailer.inventory")["inflows"] == ["retailer.orders"]
        ops!(s, Dict("op" => "renameVariable", "id" => "customer_orders", "newName" => "demand"))
        @test var(s, "retailer.incoming_orders")["equation"] == "demand"
        @test var(s, "retailer.incoming_orders")["deps"] == ["demand"]
        ops!(s, Dict("op" => "renameVariable", "id" => "retailer.incoming_orders", "newName" => "incoming"))
        @test var(s, "retailer.shipments")["equation"] == "incoming"
        @test var(s, "retailer.incoming")["equation"] == "demand"
        @test occursin("retailer.incoming ~ demand", P.generate_code(s.project)["connections.jl"])
    end
end
