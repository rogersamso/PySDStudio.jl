@testset "expressions" begin
    @testset "DSL builtins are functions, not unknown names" begin
        for f in (:zidz, :xidz, :sum_over, :At, :piecewise_linear, :exp)
            @test P.is_function_name(f)
        end
        @test !P.is_function_name(:not_a_function_anywhere)
    end
    @testset "printing round trips" begin
        for s in ["delay(input, delay_time; order = 3, init = initial_value)", "4 + 2 * (t ≥ 15)",
                  "piecewise_linear(0 => 1.0, 50 => 0.8)", "x[region = At(:north)]", "x(t - 2; init = 0)",
                  "-(a - b) / c", "2 * growth .* population[region = Not(At(:north))]", "[1 2; 3 4]",
                  "a.b + retailer.orders", "a - (b - c)", "a / (b * c)", "-x^2", "(-x)^2", "sum(x[i] for i in 1:3)",
                  "a ? b : c", "u\"m\"", "0:0.125:30", "(; a = 1)", "a < b <= c", "(a => b) => c", "x .^ 2",
                  "f.(x, y)", "a || b && c", "(a || b) && c", "x(t₀)", "set(x, :d => :e)"]
            e = Meta.parse(s)
            @test Meta.parse(P.expr_string(e)) == e
        end
        @test P.expr_string(:(a + (b + c))) == "a + (b + c)"
        @test P.expr_string(Meta.parse("2*x")) == "2 * x"
        @test P.normalize_expr("a+b*c") == "a + b * c"
        @test P.normalize_expr("a +") == "a +"     # doesn't parse: as written
    end

    doc = P.read_project(joinpath(DSL, "supply_chain"))["doc"]
    @testset "deps" begin
        ctx = P.name_context(doc, "connections")
        @test P.expr_deps("customer_orders + retailer.orders_placed * k", ctx) ==
              (["customer_orders", "retailer.orders_placed"], ["k"])
        @test P.expr_deps("max(0, sum(x for x in 1:3)) + t + Δt", ctx) == (String[], String[])
        @test P.expr_deps("retailer.nothere", ctx) == (String[], ["retailer.nothere"])
        r = P.name_context(doc, "retailer")
        @test P.expr_deps("inventory / adjustment_time", r)[1] == ["retailer.adjustment_time", "retailer.inventory"]
        @test P.expr_deps("customer_orders", r)[2] == ["customer_orders"]     # not seen inside a component
        @test P.expr_deps("smooth(x, 2; order = 3)", ctx)[2] == ["x"]         # keyword names aren't names
        @test P.operators_in(Meta.parse("smooth(a, 1) + b(t₀) + c(t - 1; init = 0) + random_uniform(0, 1)"),
                             P.NameContext(Dict(:b => "b", :c => "c"), Dict(), Set())) ==
              ["fixed_delay", "initial", "random_uniform", "smooth"]
    end
    @testset "rename" begin
        @test P.rename_in("a + b * a(t₀)", "a", "z") == "z + b * z(t₀)"
        @test P.rename_in("x.a + f(a = 1) + :a", "a", "z") == "x.a + f(a = 1) + :a"
        @test P.rename_in("sum(a for a in 1:3) + a", "a", "z") == "sum(a for a in 1:3) + z"
        @test P.rename_in("retailer.inventory + inventory", "retailer.inventory", "retailer.stock") ==
              "retailer.stock + inventory"
        @test P.rename_in("b+c", "a", "z") == "b+c"         # unchanged text when not used
        @test P.rename_in("a +", "a", "z") == "a +"
    end
    @testset "code names" begin
        @test P.code_names("f(x) = 1\nconst k = 2\nstruct S end\nfunction g() end\na, b = 1, 2") == Set([:f, :k, :S, :g, :a, :b])
    end
end
