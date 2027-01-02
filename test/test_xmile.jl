# XMILE export (src/xmile.jl): expressions DSL → XMILE (table-driven), what can't be
# exported, the file's structure, the diagram read back by the import's own reader,
# the route; the round trip through Python PySD's XMILE translator when it is there.
using XML: XML

include("xmile_roundtrip.jl")

const XFEAT = joinpath(DSL, "xmile_features")

# XML helpers: elements by tag (namespaces dropped), attributes, text
_xx_tag(n) = (t = XML.tag(n); t === nothing ? "" : last(split(t, ':')))
_xx_kids(n) = [c for c in XML.children(n) if XML.nodetype(c) == XML.Element]
_xx_all(n, tag) = (out = Any[]; _xx_walk!(out, n, tag); out)
function _xx_walk!(out, n, tag)
    for c in _xx_kids(n)
        _xx_tag(c) == tag && push!(out, c)
        _xx_walk!(out, c, tag)
    end
end
_xx_attr(n, k) = (a = XML.attributes(n); a === nothing ? nothing : get(a, k, nothing))
_xx_text(n) = (n === nothing ? nothing :
               replace(P._sketch_xtext(n), "&lt;" => "<", "&gt;" => ">", "&quot;" => "\"", "&amp;" => "&"))
_xx_child(n, tag) = (i = findfirst(c -> _xx_tag(c) == tag, _xx_kids(n)); i === nothing ? nothing : _xx_kids(n)[i])

@testset "XMILE export" begin
    feat = P.read_project(XFEAT)
    st = P._xstate(feat["doc"])
    st.t0, st.dt = "0", "0.25"
    X(s; fixed = Dict{String,String}(), comp = "world") = P.xmile_expr(s, P._xctx(st, comp; var = "v", fixed))

    @testset "expressions: DSL → XMILE" begin
        cases = [
            # arithmetic, precedence, broadcasting dots
            "1 + 2 * 3" => "1 + 2 * 3",
            "(1 + 2) * 3" => "(1 + 2) * 3",
            "income - (total - knowledge)" => "income - (total - knowledge)",
            "income - total - knowledge" => "income - total - knowledge",
            "income / (total * knowledge)" => "income / (total * knowledge)",
            "income .* 2 .+ 1" => "income * 2 + 1",
            "-(knowledge ^ 2)" => "-(knowledge ^ 2)",
            "(-knowledge) ^ 2" => "(-knowledge) ^ 2",
            "knowledge ^ -1" => "knowledge ^ (-1)",
            "income * -total" => "income * -total",
            "+income" => "income",
            "1.5e-7 + 0.1 + 2.0 + 1//2" => "1.5e-7 + 0.1 + 2 + 1 / 2",
            "true + false" => "1 + 0",
            "Inf" => "INF",
            "π / 2" => "3.141592653589793 / 2",
            "ℯ" => "2.718281828459045",
            "begin\n income\nend" => "income",
            # logic and comparisons
            "ifelse(t > 3, 1, 0)" => "IF TIME > 3 THEN 1 ELSE 0",
            "2 * ifelse(t > 3, 1, 0)" => "2 * (IF TIME > 3 THEN 1 ELSE 0)",
            "t > 3 ? 1 : 2" => "IF TIME > 3 THEN 1 ELSE 2",
            "ifelse.(t > 1, ifelse(t > 2, 1, 2), 3)" => "IF TIME > 1 THEN (IF TIME > 2 THEN 1 ELSE 2) ELSE 3",
            "(t > 2 && t < 8) || !(t == 9)" => "(TIME > 2 AND TIME < 8) OR (NOT (TIME = 9))",
            "(t > 2) & (t < 8) | (t > 10)" => "(TIME > 2 AND TIME < 8) OR TIME > 10",
            "t != 2" => "TIME <> 2", "t ≠ 2" => "TIME <> 2", "t ≥ 2" => "TIME >= 2", "t ≤ 2" => "TIME <= 2",
            "t .>= 2" => "TIME >= 2",
            "3 ≤ t < 4" => "3 <= TIME AND TIME < 4",
            "2 * (t ≥ policy_start)" => "2 * (TIME >= policy_start)",
            "(t + 1) > 2 * t" => "TIME + 1 > 2 * TIME",
            # functions
            "min(income, 1005, 1010)" => "MIN(MIN(income, 1005), 1010)",
            "max.(1, 2)" => "MAX(1, 2)",
            "clamp(t - 6, 0, 2)" => "MIN(MAX(TIME - 6, 0), 2)",
            "zidz(1, total)" => "SAFEDIV(1, total)",
            "xidz(1, total, 2)" => "SAFEDIV(1, total, 2)",
            "abs(-2) + sqrt(4) + exp(1) + sin(1) + cos(1) + tan(1)" => "ABS(-2) + SQRT(4) + EXP(1) + SIN(1) + COS(1) + TAN(1)",
            "asin(1) + acos(1) + atan(1) + sinh(1) + cosh(1) + tanh(1)" => "ARCSIN(1) + ARCCOS(1) + ARCTAN(1) + SINH(1) + COSH(1) + TANH(1)",
            "trunc(2.7)" => "INT(2.7)",
            "log(2)" => "LN(2)",
            "log(10, 100)" => "LN(100) / LN(10)",
            "1 / log10(100)" => "1 / (LN(100) / LN(10))",
            "log2(8)" => "LN(8) / LN(2)",
            "rem(7, 3)" => "(7 mod 3)",
            "rem(income + 1, 3)" => "((income + 1) mod 3)",
            # memory
            "smooth(income, 3)" => "SMTH1(income, 3)",
            "smooth(income, 2; order = 3, init = 900)" => "SMTH3(income, 2, 900)",
            "smooth(income, 2; order = 5)" => "SMTHN(income, 2, 5)",
            "delay(income, 2)" => "DELAY1(income, 2)",
            "delay(income, 4; order = 3)" => "DELAY3(income, 4)",
            "delay(income, 3; order = 5, init = 1000)" => "DELAYN(income, 3, 5, 1000)",
            "trend(income, 4; init = 0.01)" => "TREND(income, 4, 0.01)",
            "trend(income, 4)" => "TREND(income, 4)",
            "income(t - 2; init = 1000)" => "DELAY(income, 2, 1000)",
            "income(t - 2)" => "DELAY(income, 2)",
            "total(t₀)" => "INIT(total)",
            "t₀ + Δt" => "0 + 0.25",
            # arrays
            "sum_over(population, region)" => "SUM(Population[region!])",
            "sum_over(sum_over(cost, tech), region)" => "SUM(cost[region!, tech!])",
            "sum_over(cost, (region, tech))" => "SUM(cost[region!, tech!])",
            "sum_over(cost, tech)" => "SUM(cost[region, tech!])",
            "maximum_over(population, region) + minimum_over(population, region) + prod_over(population, region)" =>
                "VMAX(Population[region!]) + VMIN(Population[region!]) + PROD(Population[region!])",
            "sum(population) + maximum(cost)" => "SUM(Population[region!]) + VMAX(cost[region!, tech!])",
            "population" => "Population[region]",
            "population[region = At(:north)]" => "Population[north]",
            "cost[region = At(:south), tech = At(:wind_power)]" => "cost[south, wind_power]",
            "cost[tech = At(:solar)]" => "cost[region, solar]",
            "cost[At(:north), :]" => "cost[north, tech]",
            "population[region = At([:north, :east])]" => "Population[coast]",
            "population[region = At(coast_elements)]" => "Population[coast]",
            "population[region = At([:north, :south, :east])]" => "Population[region]",
            "set(population[region = At(coast_elements)], :region => :coast)" => "Population[coast]",
            "life_expectancy(income / 1000)" => "life_expectancy(income / 1000)",
            "life_expectancy.(income)" => "life_expectancy(income)",
            "length(region) + length(tech)" => "3 + 2",
            "shop.revenue" => "shop_revenue",
        ]
        for (dsl, xmile) in cases
            @test X(dsl) == xmile
        end
        # an element's equation: arrays at that element
        @test X("population"; fixed = Dict("region" => "south")) == "Population[south]"
        @test X("2 * birth_rate .* population[region = Not(At(:north))]"; fixed = Dict("region" => "east")) ==
              "2 * birth_rate * Population[east]"
        @test X("cost"; fixed = Dict("region" => "east")) == "cost[east, tech]"
        @test X("set(population[region = At(coast_elements)], :region => :coast)"; fixed = Dict("coast" => "east")) == "Population[east]"
        @test X("sum_over(cost, tech)"; fixed = Dict("region" => "north")) == "SUM(cost[north, tech!])"
        # in a named component: its own names first
        @test X("revenue + price"; comp = "shop") == "shop_revenue + shop_price"
        # names and elements that need writing differently
        @test P.xmile_ident("Teacup Temperature") == "Teacup_Temperature"
        @test P.xmile_ident("Expert-Hours on Task") == "\"Expert-Hours on Task\""
        @test P.xmile_ident("a \"b\"") == "\"a \\\"b\\\"\""
        @test P._xsubref("wind_power") == "wind_power" && P._xsubref("a-b") == "\"a-b\""
    end

    @testset "what XMILE can't say" begin
        bad = [
            "foo(1)" => "the function `foo`",
            "sample_if_true(t > 1, income; init = 0)" => "the function `sample_if_true`",
            "random_uniform(0, 1; seed = 2)" => "the function `random_uniform`",
            "unknown_name + 1" => "`unknown_name` is not a variable",
            "NaN" => "`NaN` is not a variable",
            "population[region = Not(At(:north))]" => "no dimension has just them",
            "smooth(income, 3; foo = 1)" => "smooth(…; foo = …)",
            "trend(income, 3; order = 2)" => "trend(…; order = …)",
            "income(t - 2; foo = 1)" => "x(t - τ)(…; foo = …)",
            "\"a\"" => "a text value",
            "5u\"yr\"" => "the macro",
            "cost[1, 2, 3]" => "too many indices",
            "population[sector = At(:a)]" => "has no dimension `sector`",
            "previous(population, region)" => "the function `previous`",
            "income(t, 2)" => "called with 2 arguments",
            "life_expectancy(1; k = 2)" => "`life_expectancy(…; k)`",
            "income(5)" => "called as a function",
            "set(population, :region => :tech)" => "other elements than `tech`'s",
            "set(population, :region => :nowhere)" => "set(…, :region => :nowhere)",
            "set(cost, :region => :coast)" => "other elements than `coast`'s",
            "set(population, 2)" => "set(…, 2)",
            "set(population)" => "the function `set` with 1 argument",
            "sum_over(population, foo)" => "sum_over over `foo`",
            "sum(income)" => "(no dimensions)",
            ":north" => "outside a selector",
            "income[region = At(:north)]" => "has no dimension `region`",
            "population[region = At(:north) + 1]" => "the selector",
            "cost.x" => "is not a variable",
            "f(x)[1]" => "indexing",
            "x -> x" => "->",
            "min(income)" => "the function `min` with 1 argument",
            "smooth(income, 2; order)" => "keyword argument",
            "income(t₀; init = 1)" => "`income(…; init)`",
        ]
        for (dsl, msg) in bad
            e = try
                X(dsl); nothing
            catch err
                err
            end
            @test e isa P.XmileUnsupported
            e isa P.XmileUnsupported && @test occursin(msg, e.msg)
        end
        @test_throws P.XmileUnsupported X("1 +")
        @test sprint(showerror, P.XmileUnsupported("x")) == "XmileUnsupported: x"
        # mod: written, with a warning (readers differ for negative values)
        st2 = P._xstate(feat["doc"])
        @test P.xmile_expr("mod(7, 3)", P._xctx(st2, "world"; var = "v")) == "(7 mod 3)"
        @test only(st2.notes)["severity"] == "warning" && occursin("rem(x, m)", only(st2.notes)["message"])
        @test P.xmile_expr("delay(income, 2; order = 3, lagged_times = true)", P._xctx(st2, "world"; var = "v")) == "DELAY3(income, 2)"
        @test occursin("lagged_times", st2.notes[end]["message"])
    end

    @testset "the file: settings, dimensions, variables, groups" begin
        x = P.export_xmile(feat)
        @test x isa P.XmileExport
        doc = parse(XML.Node, x.xml)
        root = only(_xx_kids(doc))
        @test _xx_tag(root) == "xmile" && _xx_attr(root, "version") == "1.0"
        @test _xx_attr(root, "xmlns") == P.XMILE_NS
        @test _xx_text(only(_xx_all(root, "vendor"))) == "PySDStudio"
        @test _xx_attr(only(_xx_all(root, "uses_arrays")), "maximum_dimensions") == "2"
        sim = only(_xx_all(root, "sim_specs"))
        @test _xx_attr(sim, "time_units") == "Years" && _xx_attr(sim, "studio:saveat") == "0.25"
        @test [_xx_text(_xx_child(sim, t)) for t in ("start", "stop", "dt")] == ["0", "12", "0.25"]
        dims = Dict(_xx_attr(d, "name") => [_xx_attr(e, "name") for e in _xx_all(d, "elem")]
                    for d in _xx_all(_xx_child(root, "dimensions"), "dim"))
        @test dims == Dict("region" => ["north", "south", "east"], "coast" => ["north", "east"], "tech" => ["solar", "wind power"])
        # a stock: title as its name, its flows, non-negative, units, doc
        pop = only(v for v in _xx_all(root, "stock") if _xx_attr(v, "name") == "Population")
        @test _xx_text(_xx_child(pop, "eqn")) == "initial_population[region]"
        @test _xx_text.(_xx_all(pop, "inflow")) == ["births"] && _xx_text.(_xx_all(pop, "outflow")) == ["deaths"]
        @test _xx_child(pop, "non_negative") !== nothing
        @test [_xx_attr(d, "name") for d in _xx_all(_xx_child(pop, "dimensions"), "dim")] == ["region"]
        # by element: a flow's parts, a parameter's literal, a stock's initial values in an auxiliary
        births = only(v for v in _xx_all(root, "flow") if _xx_attr(v, "name") == "births")
        els = [(_xx_attr(e, "subscript"), _xx_text(_xx_child(e, "eqn"))) for e in _xx_all(births, "element")]
        @test els == [("north", "birth_rate * Population[north]"), ("south", "2 * birth_rate * Population[south]"),
                      ("east", "2 * birth_rate * Population[east]")]
        cost = only(v for v in _xx_all(root, "aux") if _xx_attr(v, "name") == "cost")
        @test [(_xx_attr(e, "subscript"), _xx_text(_xx_child(e, "eqn"))) for e in _xx_all(cost, "element")] ==
              [("north,solar", "1"), ("north,wind power", "2"), ("south,solar", "3"), ("south,wind power", "4"),
               ("east,solar", "5"), ("east,wind power", "6")]
        capital = only(v for v in _xx_all(root, "stock") if _xx_attr(v, "name") == "capital")
        @test _xx_text(_xx_child(capital, "eqn")) == "capital_initial"
        ci = only(v for v in _xx_all(root, "aux") if _xx_attr(v, "name") == "capital_initial")
        @test _xx_attr(ci, "studio:of") == "capital"
        @test [(_xx_attr(e, "subscript"), _xx_text(_xx_child(e, "eqn"))) for e in _xx_all(ci, "element")][[1, 3]] ==
              [("north,solar", "10"), ("south,solar", "5")]
        # a stock whose rate isn't a sum of flows: a flow of its own
        kn = only(v for v in _xx_all(root, "stock") if _xx_attr(v, "name") == "knowledge")
        @test _xx_text.(_xx_all(kn, "inflow")) == ["knowledge_net_flow"]
        knf = only(v for v in _xx_all(root, "flow") if _xx_attr(v, "name") == "knowledge_net_flow")
        @test _xx_text(_xx_child(knf, "eqn")) == "0.05 * knowledge + (IF TIME > 3 THEN 1 ELSE 0)"
        # an initial variable: INIT(…)
        it = only(v for v in _xx_all(root, "aux") if _xx_attr(v, "name") == "initial_total")
        @test _xx_text(_xx_child(it, "eqn")) == "INIT(total)"
        # lookups: uneven points as xpts, even ones as xscale; units, a range
        le = only(v for v in _xx_all(root, "gf") if _xx_attr(v, "name") == "life_expectancy")
        @test _xx_text(_xx_child(le, "xpts")) == "0,0.5,1,2,4" && _xx_child(le, "xscale") === nothing
        @test _xx_text(_xx_child(le, "ypts")) == "40,60,72,80,84" && _xx_text(_xx_child(le, "units")) == "yr"
        ef = only(v for v in _xx_all(root, "gf") if _xx_attr(v, "name") == "effect")
        @test _xx_attr(_xx_child(ef, "xscale"), "min") == "0" && _xx_attr(_xx_child(ef, "xscale"), "max") == "2"
        @test _xx_child(ef, "xpts") === nothing
        br = only(v for v in _xx_all(root, "aux") if _xx_attr(v, "name") == "birth_rate")
        @test _xx_attr(_xx_child(br, "range"), "min") == "0" && _xx_attr(_xx_child(br, "range"), "max") == "0.1"
        ip = only(v for v in _xx_all(root, "aux") if _xx_attr(v, "name") == "initial_population")
        @test _xx_text(_xx_child(ip, "doc")) == "People at the start."
        # components: groups, the named one flattened
        groups = Dict(_xx_attr(g, "name") => g for g in _xx_all(_xx_child(root, "model"), "group") if _xx_child(g, "entity") !== nothing)
        @test sort(collect(keys(groups))) == ["Shop", "World"]
        @test [_xx_attr(e, "name") for e in _xx_all(groups["Shop"], "entity")] == ["shop_price", "shop_revenue"]
        @test _xx_attr(groups["Shop"], "studio:namespace") == "shop"
        @test x.names["shop.revenue"] == "shop_revenue" && x.names["population"] == "Population"
        # notes: nothing lost; how things were written
        @test count(n -> n["severity"] == "warning", x.notes) == 0
        msgs = join((n["message"] for n in x.notes), "\n")
        for m in ("Δt (the time step) is written as its value, 0.25", "XMILE has no subranges", "Named components are flattened",
                  "SUM(x[d!])", "no place on the map", "a flow of its own, `knowledge_net_flow`", "auxiliary `capital_initial`")
            @test occursin(m, msgs)
        end
        # the same project gives the same bytes
        @test P.export_xmile(feat).xml == x.xml
    end

    @testset "placeholders: a comment, 0, a warning" begin
        p = JSON3.read(read(joinpath(FIXTURES, "features.project.json"), String), Dict{String,Any})
        x = P.export_xmile(p)
        warn = Dict(n["variable"] => n["message"] for n in x.notes if n["severity"] == "warning" && haskey(n, "variable"))
        @test sort(collect(keys(warn))) == ["broken", "capacity", "customer_orders", "demand_history", "efficiency",
                                            "income_2020", "production", "world_price"]
        @test occursin("written as 0", lowercase(warn["production"]))
        @test occursin("flat lookup", warn["efficiency"])
        @test occursin("<!-- PySDStudio: the equation of `income_2020` not exported (the function `sample_if_true` with 2 arguments): sample_if_true(t == 20, average_income; init = 0) -->", x.xml)
        doc = parse(XML.Node, x.xml)
        inc = only(v for v in _xx_all(doc, "aux") if _xx_attr(v, "name") == "income_2020")
        @test _xx_text(_xx_child(inc, "eqn")) == "0"
        # the stop time from a parameter; the input default of a component input; the save interval
        msgs = join((n["message"] for n in x.notes), "\n")
        @test occursin("The stop time is the parameter `final_time`: its value, 50", msgs)
        @test occursin("XMILE has no save interval", msgs)
        @test occursin("Excel input sheets", msgs) && occursin("Julia code blocks", msgs)
        ro = only(v for v in _xx_all(doc, "aux") if _xx_attr(v, "name") == "retailer_incoming_orders")
        @test _xx_text(_xx_child(ro, "eqn")) == "4" && _xx_attr(ro, "studio:input") == "true"
        @test only(v for v in _xx_all(doc, "flow") if _xx_attr(v, "name") == "retailer_shipments") |> (v -> _xx_attr(v, "studio:output")) == "true"
        # the reserved name final_time is renamed, its title kept
        ft = only(v for v in _xx_all(doc, "aux") if _xx_attr(v, "studio:title") == "FINAL TIME")
        @test _xx_attr(ft, "name") == "final_time_2"
        # a stop time that isn't a number; a lookup of one point; comments can't hold --
        q = deepcopy(p)
        q["doc"]["time"]["stop"] = "nowhere"
        i = findfirst(v -> v["id"] == "life_expectancy", q["doc"]["variables"])
        q["doc"]["variables"][i]["value"] = "piecewise_linear(1 => 2)"
        j = findfirst(v -> v["id"] == "broken", q["doc"]["variables"])
        q["doc"]["variables"][j]["equation"] = "a -- b"
        y = P.export_xmile(q)
        @test occursin("<stop>0</stop>", y.xml) && any(n -> occursin("isn't a number", n["message"]), y.notes)
        @test occursin("<xscale min=\"1\" max=\"2\"/>", y.xml) && occursin("<ypts>2,2</ypts>", y.xml)
        @test !occursin("a -- b", y.xml) && occursin("a - - b", y.xml)
        # a Python model is refused
        @test_throws ArgumentError P.export_xmile(merge(p, Dict("backend" => "python")))
    end

    @testset "elements: parts, the rest by the main equation, literals that don't fit" begin
        doc = Dict{String,Any}("time" => Dict("start" => 0, "stop" => 1, "dt" => 1, "saveat" => 1, "unit" => ""),
            "numerics" => "julia", "dimensions" => Any[Dict("name" => "r", "elements" => ["a", "b", "c"])], "units" => Any[],
            "inputs" => Any[], "code" => Any[], "components" => Any[Dict("id" => "m", "name" => nothing, "metadata" => Dict())],
            "variables" => Any[
                Dict("id" => "x", "name" => "x", "component" => "m", "kind" => "auxiliary", "dims" => ["r"], "unit" => "",
                     "equation" => "1", "parts" => Any[Dict("selector" => "r = At(:a)", "equation" => "2")]),
                Dict("id" => "y", "name" => "y", "component" => "m", "kind" => "auxiliary", "dims" => ["r"], "unit" => "",
                     "parts" => Any[Dict("selector" => "r = At(:a)", "equation" => "2")]),
                Dict("id" => "z", "name" => "z", "component" => "m", "kind" => "parameter", "dims" => ["r"], "unit" => "",
                     "value" => "[1, 2]"),
                Dict("id" => "w", "name" => "w", "component" => "m", "kind" => "parameter", "dims" => ["r"], "unit" => "u",
                     "value" => "[1 2 3]"),
                Dict("id" => "s", "name" => "s", "component" => "m", "kind" => "stock", "dims" => ["r"], "unit" => "u",
                     "initialValue" => "0", "parts" => Any[Dict("selector" => "r = Not(At(:a))", "equation" => "x"),
                                                           Dict("selector" => "r = At(:a)", "equation" => "foo(1)")]),
                Dict("id" => "q", "name" => "q", "component" => "m", "kind" => "stock", "dims" => String[], "unit" => "",
                     "initialValue" => "bar()", "rate" => "1"),
                Dict("id" => "e", "name" => "e", "component" => "m", "kind" => "auxiliary", "dims" => ["r"], "unit" => "",
                     "equation" => "1", "parts" => Any[Dict("selector" => "q = At(:a)", "equation" => "2")]),
                Dict("id" => "n", "name" => "n", "component" => "m", "kind" => "initial", "dims" => String[], "unit" => "",
                     "equation" => "5"),
                Dict("id" => "k", "name" => "k", "component" => "m", "kind" => "auxiliary", "dims" => String[], "unit" => "",
                     "equation" => ""),
                Dict("id" => "lk", "name" => "lk", "component" => "m", "kind" => "lookup", "dims" => String[], "unit" => "",
                     "value" => "piecewise_linear(2 => 1, 1 => 0)")])
        p = Dict{String,Any}("name" => "m", "path" => nothing, "doc" => doc,
                             "layout" => P.empty_layout(), "version" => 0, "dirty" => false)
        x = P.export_xmile(p)
        d = parse(XML.Node, x.xml)
        sub(v) = [(_xx_attr(e, "subscript"), _xx_text(_xx_child(e, "eqn"))) for e in _xx_all(v, "element")]
        var(n) = only(v for t in ("aux", "stock", "flow", "gf") for v in _xx_all(d, t) if _xx_attr(v, "name") == n)
        @test sub(var("x")) == [("a", "2"), ("b", "1"), ("c", "1")]
        @test _xx_text(_xx_child(var("y"), "eqn")) == "0"                       # b and c have no equation
        @test _xx_text(_xx_child(var("z"), "eqn")) == "0"                       # two values for three elements
        @test sub(var("w")) == [("a", "1"), ("b", "2"), ("c", "3")]              # a row for one dimension
        @test _xx_text(_xx_child(var("s"), "eqn")) == "0"
        @test _xx_text(_xx_child(var("s_net_flow"), "eqn")) == "0"                # foo(1): the whole rate is a placeholder
        @test _xx_text(_xx_child(var("s_net_flow"), "units")) == "u"
        @test _xx_text(_xx_child(var("q"), "eqn")) == "0" && _xx_text(_xx_child(var("q_net_flow"), "eqn")) == "1"
        @test _xx_text(_xx_child(var("e"), "eqn")) == "0"                       # a selector of another dimension
        @test _xx_text(_xx_child(var("n"), "eqn")) == "5"
        @test _xx_text(_xx_child(var("k"), "eqn")) == "0"
        @test _xx_text(_xx_child(var("lk"), "xpts")) == "2,1"                  # not sorted: as given
        warned = Set(n["variable"] for n in x.notes if n["severity"] == "warning")
        @test warned == Set(["y", "z", "s", "q", "e", "k"])
        @test !occursin("<views>", x.xml)
        @test P._xarray_literal(:(f(x)), P._xstate(doc), ["r"]) === nothing
        @test P._xarray_literal(:([1; 2; 3]), P._xstate(doc), ["r"]) !== nothing
        @test P._xinit_wrap("INIT(a) + INIT(b)") == "INIT(INIT(a) + INIT(b))"
        @test P._xinit_wrap("-1.5") == "-1.5"
    end

    @testset "the diagram: an XMILE view the import reads back" begin
        p = JSON3.read(read(joinpath(FIXTURES, "teacup.project.json"), String), Dict{String,Any})
        p["layout"]["links"]["characteristic_time->heat_loss_to_room"] = Dict("bend" => 0.4)
        x = P.export_xmile(p)
        views = P.parse_xmile_views(x.xml)
        @test length(views) == 1
        v = only(views)
        lay = p["layout"]
        ids = Dict(String(n.name) => n for n in v.nodes)
        @test Set(keys(ids)) == Set(x.names[k] for k in keys(lay["nodes"]))
        # positions: shifted as a whole, the same relative places
        a, b = "teacup_temperature", "room_temperature"
        na, nb = ids[x.names[a]], ids[x.names[b]]
        @test (na.x - nb.x, na.y - nb.y) == (lay["nodes"][a]["x"] - lay["nodes"][b]["x"], lay["nodes"][a]["y"] - lay["nodes"][b]["y"])
        @test na.w == lay["nodes"][a]["w"] && na.h == lay["nodes"][a]["h"]
        @test minimum(n.x - something(n.w, 0) / 2 for n in v.nodes) >= 39
        # the pipe, from the stock to the cloud; connectors with their bends
        f = only(v.flows)
        @test length(f.ends) == 2
        @test f.ends[1].pt[1] - na.x ≈ lay["flows"]["heat_loss_to_room"]["points"][1]["x"] - lay["nodes"][a]["x"]
        bends = Dict((P.normalize_name(l[1]), P.normalize_name(l[2])) => l[3] for l in v.links)
        bend(a, b) = bends[(P.normalize_name(x.names[a]), P.normalize_name(x.names[b]))]
        @test bend("characteristic_time", "heat_loss_to_room") ≈ 0.4 atol = 1e-3
        @test bend("room_temperature", "heat_loss_to_room") ≈ 0 atol = 1e-3
        # read back into the project: the same layout up to the shift
        l2, rep = P.layout_from_views(views, p)
        @test rep.unmatched == String[]
        @test Set(keys(l2["nodes"])) == Set(keys(lay["nodes"]))
        @test l2["links"]["characteristic_time->heat_loss_to_room"]["bend"] ≈ 0.4 atol = 1e-3
        # a link through a point of its own: exported as the arc through it (its middle point, when
        # several); off the chord's middle by a tenth of it, that is the arc of bend 0.2 (sagitta /
        # half the chord)
        @test P._xtakeoff((0, 0), (100, 0), 0.4, nothing) ≈ 2 * atand(0.4)
        @test P._xtakeoff((0, 0), (100, 0), 0.0, Any[Dict("t" => 0.5, "n" => 0.1)]) ≈ 2 * atand(0.2) atol = 1e-9
        @test P._xtakeoff((0, 0), (100, 0), 0.0, Any[Dict("t" => 0.2, "n" => 0.0), Dict("t" => 0.5, "n" => -0.1), Dict("t" => 0.8, "n" => 0.0)]) ≈ -2 * atand(0.2) atol = 1e-9
        @test P._xtakeoff((0, 0), (100, 0), 0.0, Any[Dict("t" => 0.5, "n" => 0.0)]) == 0
        p["layout"]["links"]["characteristic_time->heat_loss_to_room"] = Dict("bend" => 0.0, "via" => Any[Dict("t" => 0.5, "n" => 0.1)])
        vb = only(P.parse_xmile_views(P.export_xmile(p).xml))
        bends2 = Dict((P.normalize_name(l[1]), P.normalize_name(l[2])) => l[3] for l in vb.links)
        @test bends2[(P.normalize_name(x.names["characteristic_time"]), P.normalize_name(x.names["heat_loss_to_room"]))] ≈ 0.2 atol = 1e-3
        # regions are groups in the view; a flow without points gets a pipe from its stock
        delete!(p["layout"]["flows"], "heat_loss_to_room")
        p["layout"]["regions"]["teacup_view"] = Dict("x" => 0, "y" => 0, "w" => 400, "h" => 300, "title" => "Teacup")
        y = P.export_xmile(p)
        d = parse(XML.Node, y.xml)
        g = only(v for v in _xx_all(d, "group") if _xx_attr(v, "studio:region") !== nothing)
        @test _xx_attr(g, "name") == "Teacup" && _xx_attr(g, "width") == "400"
        fl = only(v for v in _xx_all(_xx_child(_xx_child(d |> only ∘ _xx_kids, "model"), "views"), "flow"))
        @test length(_xx_all(fl, "pt")) == 2
        # an unplaced flow without stocks: a short pipe around its valve
        q = deepcopy(p)
        i = findfirst(v -> v["id"] == "teacup_temperature", q["doc"]["variables"])
        q["doc"]["variables"][i]["outflows"] = Any[]
        pts = P._xflow_points(P._xstate(q["doc"]), only(v for v in q["doc"]["variables"] if v["id"] == "heat_loss_to_room"),
                              Dict("x" => 100, "y" => 50), Dict(), Dict(), q["layout"]["nodes"])
        @test pts == [(40.0, 50.0), (160.0, 50.0)]
        q["layout"]["clouds"]["heat_loss_to_room:sink"] = Dict("x" => 300, "y" => 50)
        pts = P._xflow_points(P._xstate(q["doc"]), only(v for v in q["doc"]["variables"] if v["id"] == "heat_loss_to_room"),
                              Dict("x" => 100, "y" => 50), Dict(), q["layout"]["clouds"], q["layout"]["nodes"])
        @test pts[2] == (300.0, 50.0)
        # deps computed when the document has none
        r = deepcopy(p)
        foreach(v -> delete!(v, "deps"), r["doc"]["variables"])
        @test count("<connector", P.export_xmile(r).xml) == count("<connector", y.xml)
    end

    @testset "write_xmile and the route" begin
        dir = mktempdir()
        p = P.read_project(joinpath(DSL, "teacup"))
        p["path"] = nothing
        @test_throws ArgumentError P.write_xmile(p)
        f, x = P.write_xmile(p, dir)
        @test f == joinpath(dir, "teacup.xmile") && read(f, String) == x.xml
        f2, _ = P.write_xmile(p, joinpath(dir, "sub", "t.xmile"))
        @test isfile(f2)
        p["path"] = dir
        f3, _ = P.write_xmile(p)
        @test f3 == joinpath(dir, "teacup.xmile")

        s = P.Session(p)
        call(body) = P.handle(s, HTTP.Request("POST", "/api/project/xmile", ["Content-Type" => "application/json"], JSON3.write(body)))
        ans(r) = JSON3.read(String(r.body))
        r = call(Dict())
        @test r.status == 200
        a = ans(r)
        @test a.name == "teacup.xmile" && startswith(a.xmile, "<?xml") && a.warnings == 0 && !haskey(a, :file)
        rm(joinpath(dir, "teacup.xmile"))
        a = ans(call(Dict("save" => true)))
        @test a.file == joinpath(dir, "teacup.xmile") && isfile(a.file) && !haskey(a, :xmile)
        a = ans(call(Dict("path" => joinpath(dir, "other.xmile"))))
        @test a.file == joinpath(dir, "other.xmile")
        @test ans(call(Dict("path" => ""))).name == "teacup.xmile"
        @test call(Dict("path" => 3)).status == 400
        s.project["path"] = nothing
        r = call(Dict("save" => true))
        @test r.status == 409 && occursin("isn't saved yet", ans(r).error)
        s.project["backend"] = "python"
        @test call(Dict()).status == 409
    end

    # the round trip through Python PySD's XMILE translator (skipped without it)
    if haskey(ENV, "PYSDSTUDIO_PYTHON")
        @testset "round trip through Python PySD" begin
            for (name, p) in [("teacup", P.read_project(joinpath(DSL, "teacup"))),
                              ("xmile_features", feat),
                              ("regions", P.read_project(joinpath(DSL, "regions"))),
                              ("supply_chain", P.read_project(joinpath(DSL, "supply_chain"))),
                              ("arrays2d", P.read_project(joinpath(@__DIR__, "models", "dsl", "arrays2d")))]
                r = xmile_roundtrip(p)
                @test r.imported
                @test r.runs
                @test r.worst <= XMILE_RTOL
                @test isempty(r.missing)
                r.worst <= XMILE_RTOL || @info "XMILE round trip: $name" r.worst r.at r.notes
            end
            # the diagram survives the import
            p = JSON3.read(read(joinpath(FIXTURES, "workforce-import.project.json"), String), Dict{String,Any})
            r = xmile_roundtrip(p)
            @test r.imported && r.worst <= XMILE_RTOL
            l2 = r.imported_project["layout"]
            @test length(l2["nodes"]) == length(p["layout"]["nodes"])
        end
    else
        @info "XMILE round trip skipped: set PYSDSTUDIO_PYTHON to a Python with PySD ≥ 3.15"
    end
end
