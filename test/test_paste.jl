# Copy and paste: fragments and the `paste` operation (src/paste.jl).

@testset "copy and paste" begin
    teacup = P.read_project(joinpath(DSL, "teacup"))
    teacup["layout"]["nodes"] = Dict{String,Any}(
        "teacup_temperature" => Dict{String,Any}("x" => 100, "y" => 100, "w" => 120, "h" => 60),
        "heat_loss_to_room" => Dict{String,Any}("x" => 300, "y" => 100),
        "room_temperature" => Dict{String,Any}("x" => 300, "y" => 200, "region" => "teacup_view"),
        "characteristic_time" => Dict{String,Any}("x" => 400, "y" => 200))
    teacup["layout"]["flows"] = Dict{String,Any}("heat_loss_to_room" => Dict{String,Any}("points" => Any[
        Dict{String,Any}("x" => 160, "y" => 100), Dict{String,Any}("x" => 480, "y" => 100)]))
    teacup["layout"]["clouds"] = Dict{String,Any}("heat_loss_to_room:sink" => Dict{String,Any}("x" => 500, "y" => 100))
    teacup["layout"]["links"] = Dict{String,Any}("room_temperature->heat_loss_to_room" => Dict{String,Any}("bend" => 0.3),
                                                 "teacup_temperature->heat_loss_to_room" => Dict{String,Any}("bend" => 0.1))
    newsession(p = teacup) = P.Session(deepcopy(p))
    ops!(s, ops...) = P.apply_ops!(s, collect(Any, ops); by = "test")
    var(s, id) = (i = P._findvar(s.project, id); i === nothing ? nothing : s.project["doc"]["variables"][i])
    paste(f; kw...) = Dict{String,Any}("op" => "paste", "fragment" => f, (String(k) => v for (k, v) in kw)...)
    # a fragment as JSON would carry it
    viajson(f) = P.plain(JSON3.read(JSON3.write(f)))

    @testset "free names" begin
        @test P._free_name("population", Set(["x"])) == "population"
        @test P._free_name("population", Set(["population"])) == "population_2"
        @test P._free_name("population", Set(["population", "population_2"])) == "population_3"
        @test P._free_name("population_2", Set(["population_2"])) == "population_3"
        @test P._free_name("stock_10", Set(["stock_10", "stock_11"])) == "stock_12"
        @test P._free_title("Teacup", Set(["Teacup"])) == "Teacup 2"
        @test P._free_title("Teacup 2", Set(["Teacup 2", "Teacup 3"])) == "Teacup 4"
        @test P._free_title("New", Set(["Old"])) == "New"
        @test P._mentions("Widget/Day", "Day") && !P._mentions("Widgets", "Widget") && P._mentions("m^2", "m")
        @test !P._mentions(nothing, "Day")
    end

    @testset "building a fragment" begin
        s = newsession()
        f = P.fragment(s.project, ["heat_loss_to_room", "room_temperature"])
        @test f["format"] == "pysdstudio-fragment/1" && f["model"] == "teacup"
        @test [v["id"] for v in f["variables"]] == ["heat_loss_to_room", "room_temperature"]
        @test all(v -> !haskey(v, "deps") && !haskey(v, "diagnostics"), f["variables"])
        @test isempty(f["components"]) && isempty(f["dimensions"]) && isempty(f["units"])
        L = f["layout"]
        @test sort(collect(keys(L["nodes"]))) == ["heat_loss_to_room", "room_temperature"]
        @test haskey(L["flows"], "heat_loss_to_room")
        # the stock stays behind: a cloud where it was; the sink cloud comes along
        @test L["clouds"]["heat_loss_to_room:source"] == Dict("x" => 100, "y" => 100)
        @test L["clouds"]["heat_loss_to_room:sink"] == Dict("x" => 500, "y" => 100)
        @test collect(keys(L["links"])) == ["room_temperature->heat_loss_to_room"]
        # a stock keeps only the flows copied with it
        g = P.fragment(s.project, ["teacup_temperature"])
        @test g["variables"][1]["outflows"] == []
        h = P.fragment(s.project, ["teacup_temperature", "heat_loss_to_room"])
        @test h["variables"][1]["outflows"] == ["heat_loss_to_room"]
        @test !haskey(h["layout"]["clouds"], "heat_loss_to_room:source")
        # a whole region: its component and every variable in it
        r = P.fragment(s.project, ["region:cooling", "room_temperature"])
        @test [c["id"] for c in r["components"]] == ["cooling"]
        @test length(r["variables"]) == length(s.project["doc"]["variables"])
        # a view region (layout only): its variables
        v = P.fragment(s.project, ["region:teacup_view"])
        @test isempty(v["components"]) && [x["id"] for x in v["variables"]] == ["room_temperature"]
        @test_throws P.ApiError P.fragment(s.project, ["nope"])
        @test_throws P.ApiError P.fragment(s.project, Any[1])
    end

    @testset "paste into the same model: renamed, references rewritten, one undo step" begin
        s = newsession()
        f = viajson(P.fragment(s.project, ["teacup_temperature", "heat_loss_to_room", "characteristic_time"]))
        n0 = length(s.project["doc"]["variables"])
        r = ops!(s, paste(f; at = Dict("x" => 1000, "y" => 1000)))
        res = r["results"][1]
        @test res["ids"] == ["teacup_temperature_2", "heat_loss_to_room_2", "characteristic_time_2"]
        @test res["renamed"]["heat_loss_to_room"] == "heat_loss_to_room_2"
        @test isempty(res["components"])
        @test length(s.project["doc"]["variables"]) == n0 + 3
        @test var(s, "teacup_temperature_2")["outflows"] == ["heat_loss_to_room_2"]
        # inside the fragment: the new names; outside it: the model's (room_temperature exists)
        @test var(s, "heat_loss_to_room_2")["equation"] == "(teacup_temperature_2 - room_temperature) / characteristic_time_2"
        @test var(s, "heat_loss_to_room_2")["deps"] == ["characteristic_time_2", "room_temperature", "teacup_temperature_2"]
        @test isempty(res["notes"])
        # layout: centred on `at`, pipe and links moved along, the old ones untouched
        L = s.project["layout"]
        @test L["nodes"]["teacup_temperature_2"]["x"] == 100 + (1000 - 250) && L["nodes"]["teacup_temperature_2"]["w"] == 120
        @test L["nodes"]["characteristic_time_2"] == Dict("x" => 1150, "y" => 1050)
        @test L["flows"]["heat_loss_to_room_2"]["points"][1] == Dict("x" => 910, "y" => 950)
        @test L["clouds"]["heat_loss_to_room_2:sink"] == Dict("x" => 1250, "y" => 950)
        @test L["links"]["teacup_temperature_2->heat_loss_to_room_2"] == Dict("bend" => 0.1)
        @test L["nodes"]["teacup_temperature"]["x"] == 100
        # pasted again: the next free names
        r2 = ops!(s, paste(f))
        @test r2["results"][1]["ids"] == ["teacup_temperature_3", "heat_loss_to_room_3", "characteristic_time_3"]
        @test s.project["layout"]["nodes"]["characteristic_time_3"] == Dict("x" => 440, "y" => 240)   # no `at`: +40, +40
        # one undo step each
        P.undo!(s)
        @test var(s, "teacup_temperature_3") === nothing && var(s, "teacup_temperature_2") !== nothing
        P.undo!(s)
        @test length(s.project["doc"]["variables"]) == n0 && !haskey(s.project["layout"]["nodes"], "teacup_temperature_2")
    end

    @testset "a flow without its stock: clouds; a region target" begin
        s = newsession()
        f = viajson(P.fragment(s.project, ["heat_loss_to_room"]))
        r = ops!(s, paste(f; at = Dict("x" => 0, "y" => 0), region = "view:Other"))
        id = only(r["results"][1]["ids"])
        @test id == "heat_loss_to_room_2" && var(s, id)["kind"] == "flow"
        @test !any(v -> id in get(v, "inflows", []) || id in get(v, "outflows", []), s.project["doc"]["variables"])
        L = s.project["layout"]
        @test L["nodes"][id] == Dict("x" => 0, "y" => 0, "region" => "view:Other")
        @test L["clouds"]["$id:source"] == Dict("x" => -200, "y" => 0) && L["clouds"]["$id:sink"] == Dict("x" => 200, "y" => 0)
        # the stock it named isn't in the fragment, but it exists here: the equation keeps it
        @test var(s, id)["equation"] == "(teacup_temperature - room_temperature) / characteristic_time"
    end

    @testset "into another model: missing names reported, dimensions and units copied" begin
        src = P.read_project(joinpath(DSL, "regions"))
        s1 = newsession(src)
        f = viajson(P.fragment(s1.project, ["births", "population"]))
        @test [d["name"] for d in f["dimensions"]] == ["region"]
        s = P.Session(P.empty_project("other"))
        r = ops!(s, paste(f; at = Dict("x" => 0, "y" => 0)))
        res = r["results"][1]
        @test res["ids"] == ["births", "population"] && isempty(res["renamed"])
        @test any(d -> d["name"] == "region", s.project["doc"]["dimensions"])
        @test r["patch"]["dimensions"]["region"]["elements"] == ["north", "south", "east"]
        @test var(s, "births")["parts"][1]["selector"] == "region = At(:north)"
        # `growth` and `initial_population` weren't copied and this model hasn't them
        msgs = [n["message"] for n in res["notes"]]
        @test any(m -> occursin("`births`", m) && occursin("`growth`", m), msgs)
        @test any(m -> occursin("`population`", m) && occursin("`initial_population`", m), msgs)
        @test any(d -> occursin("growth", d["message"]), var(s, "births")["diagnostics"])
        # pasted where the dimension differs: kept this model's, with a note
        s2 = P.Session(P.empty_project("other"))
        ops!(s2, Dict("op" => "setDimension", "dimension" => Dict("name" => "region", "elements" => ["a", "b"])))
        r = ops!(s2, paste(f))
        @test any(n -> occursin("dimension `region`", n["message"]), r["results"][1]["notes"])
        @test only(d for d in s2.project["doc"]["dimensions"] if d["name"] == "region")["elements"] == ["a", "b"]
        # a dimension neither in the fragment nor in the model: the paste is refused, nothing changes
        g = deepcopy(f); empty!(g["dimensions"])
        s3 = P.Session(P.empty_project("other"))
        @test_throws P.ApiError ops!(s3, paste(g))
        @test isempty(s3.project["doc"]["variables"])
        # subranges come with their parent, parent first
        s4 = newsession(src)
        ops!(s4, Dict("op" => "setDimension", "dimension" => Dict("name" => "coast", "elements" => ["north", "east"], "subrangeOf" => "region")),
                 Dict("op" => "addVariable", "variable" => Dict("name" => "shore", "kind" => "parameter", "dims" => ["coast"], "value" => "[1, 2]")))
        h = viajson(P.fragment(s4.project, ["shore"]))
        @test [d["name"] for d in h["dimensions"]] == ["region", "coast"]
        s5 = P.Session(P.empty_project("other"))
        ops!(s5, paste(h))
        @test [d["name"] for d in s5.project["doc"]["dimensions"]] == ["region", "coast"]
        # custom units
        su = newsession()
        ops!(su, Dict("op" => "setUnit", "unit" => Dict("symbol" => "Cup", "name" => "Cup", "definition" => "")),
                 Dict("op" => "setUnit", "unit" => Dict("symbol" => "Mug", "name" => "Mug", "definition" => "")),
                 Dict("op" => "updateVariable", "id" => "characteristic_time", "set" => Dict("unit" => "minute/Cup")))
        fu = viajson(P.fragment(su.project, ["characteristic_time"]))
        @test [x["symbol"] for x in fu["units"]] == ["Cup"]
        s6 = P.Session(P.empty_project("other"))
        ops!(s6, paste(fu))
        @test [x["symbol"] for x in s6.project["doc"]["units"]] == ["Cup"]
        # the same unit defined otherwise here: a note
        fu2 = deepcopy(fu); fu2["units"][1]["definition"] = "2 m"
        r = ops!(s6, paste(fu2))
        @test any(n -> occursin("unit `Cup`", n["message"]), r["results"][1]["notes"])
    end

    @testset "whole components: new component, ids, titles, regions" begin
        sc = P.read_project(joinpath(DSL, "supply_chain"))
        comp = only(c for c in sc["doc"]["components"] if c["name"] == "wholesaler")
        sc["layout"]["regions"][comp["id"]] = Dict{String,Any}("x" => 0, "y" => 0, "w" => 300, "h" => 200, "title" => "Wholesaler")
        sc["layout"]["nodes"]["wholesaler.inventory"] = Dict{String,Any}("x" => 50, "y" => 50)
        s = newsession(sc)
        f = viajson(P.fragment(s.project, ["region:$(comp["id"])"]))
        @test length(f["components"]) == 1 && all(v -> v["component"] == comp["id"], f["variables"])
        r = ops!(s, paste(f; at = Dict("x" => 1000, "y" => 1000)))
        res = r["results"][1]
        newc = only(res["components"])
        c = s.project["doc"]["components"][P._findcomp(s.project, newc)]
        @test c["name"] == "wholesaler_2" && newc != comp["id"] && !haskey(c, "file")
        @test "wholesaler_2.inventory" in res["ids"]
        @test var(s, "wholesaler_2.inventory")["outflows"] == ["wholesaler_2.shipments"]
        @test var(s, "wholesaler_2.orders_placed")["equation"] == var(s, "wholesaler.orders_placed")["equation"]
        @test s.project["layout"]["regions"][newc]["x"] == 950
        @test s.project["layout"]["nodes"]["wholesaler_2.inventory"] == Dict("x" => 1000, "y" => 1000)
        # a named component's variables pasted into the unnamed one: plain names, dotted references rewritten
        g = viajson(P.fragment(s.project, ["retailer.orders_placed", "wholesaler.incoming_orders"]))
        conn = only(c for c in s.project["doc"]["components"] if c["name"] === nothing)["id"]
        r = ops!(s, paste(g; component = conn))
        @test r["results"][1]["ids"] == ["orders_placed", "incoming_orders"]
        @test var(s, "incoming_orders")["equation"] == "orders_placed"
        # titles made free
        s2 = newsession()
        f2 = viajson(P.fragment(s2.project, ["region:cooling"]))
        r = ops!(s2, paste(f2))
        c2 = s2.project["doc"]["components"][P._findcomp(s2.project, only(r["results"][1]["components"]))]
        @test c2["id"] == "cooling_2" && c2["title"] == "Teacup 2"
        # an unnamed component shares the names of the model: its variables renamed
        @test "teacup_temperature_2" in r["results"][1]["ids"]
        @test var(s2, "teacup_temperature_2")["component"] == "cooling_2"
    end

    @testset "invalid fragments" begin
        s = newsession()
        good = viajson(P.fragment(s.project, ["room_temperature"]))
        for bad in [Dict("format" => "x"), "text", merge(good, Dict("variables" => [1])),
                    merge(good, Dict("layout" => 1)), merge(good, Dict("layout" => Dict("nodes" => 1))),
                    merge(good, Dict("variables" => [Dict("id" => "x", "name" => "2x")])),
                    merge(good, Dict("variables" => [good["variables"][1], good["variables"][1]]))]
            @test_throws P.ApiError ops!(s, paste(bad))
        end
        @test_throws P.ApiError ops!(s, paste(good; at = Dict("x" => "a")))
        @test_throws P.ApiError ops!(s, paste(good; region = 3))
        @test_throws P.ApiError ops!(s, paste(good; component = "nope"))
        @test isempty(s.undo)
        # a batch without paste answers no results
        @test !haskey(ops!(s, Dict("op" => "setTime", "time" => Dict("stop" => 5))), "results")
    end

    @testset "HTTP: /api/fragment and paste through /api/ops" begin
        s = P.session()
        P.set_project!(s, deepcopy(teacup))
        server = P.studio(; port = 0, open = false, wait = false, token = "tok", info_file = joinpath(mktempdir(), "server.json"))
        try
            url = "http://127.0.0.1:$(HTTP.port(server))"
            h = ["Authorization" => "Bearer tok", "Content-Type" => "application/json"]
            post(path, body) = HTTP.post(url * path, h, JSON3.write(body); status_exception = false)
            res = post("/api/fragment", Dict("ids" => ["room_temperature"]))
            @test res.status == 200
            f = JSON3.read(String(res.body))
            @test f.format == "pysdstudio-fragment/1" && f.variables[1].id == "room_temperature"
            @test post("/api/fragment", Dict()).status == 400
            res = post("/api/ops", Dict("ops" => [Dict("op" => "paste", "fragment" => f)]))
            @test res.status == 200
            @test JSON3.read(String(res.body)).results[1].ids == ["room_temperature_2"]
        finally
            P.stop_studio(s)
        end
    end
end
