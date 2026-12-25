# What the XMILE export writes, in one model (test/test_xmile.jl round trip):
# arrays (apply-to-all, by element, a subrange, sums), memory operators, lookups,
# logic, time functions written as expressions, a stock with a rate, a stock
# whose initial values differ by element, a named component.
using PySD, DimensionalData, Unitful

const region = Dim{:region}([:north, :south, :east])
const coast_elements = [:north, :east]
const coast = Dim{:coast}(coast_elements)
const tech = Dim{:tech}([:solar, :wind_power])

world = @equations title = "World" begin
    @parameters begin
        initial_population[region] = [100, 200, 150], [unit = NoUnits, description = "People at the start."]
        birth_rate = 0.03, [unit = u"1/yr", limits = (0, 0.1)]
        cost[region, tech] = [1 2; 3 4; 5 6], [unit = NoUnits]
        coastal_bonus[coast] = [1.5, 2], [unit = NoUnits]
        life_expectancy = piecewise_linear(0 => 40, 0.5 => 60, 1 => 72, 2 => 80, 4 => 84), [unit = u"yr"]
        effect = piecewise_linear(0 => 1, 1 => 0.5, 2 => 0.25), [unit = NoUnits]
        policy_start = 5, [unit = u"yr"]
    end
    @variables begin
        population(t)[region], [unit = NoUnits, nonnegative = true, title = "Population"]
        births(t)[region], [unit = u"1/yr"]
        deaths(t)[region], [unit = u"1/yr"]
        capital(t)[region, tech], [unit = NoUnits]
        investment(t)[region, tech], [unit = u"1/yr"]
        knowledge(t), [unit = NoUnits]
        total(t), [unit = NoUnits]
        total_capital(t), [unit = NoUnits]
        biggest(t), [unit = NoUnits]
        coastal(t)[coast], [unit = NoUnits]
        income(t), [unit = NoUnits]
        smoothed(t), [unit = NoUnits]
        smoothed3(t), [unit = NoUnits]
        delayed(t), [unit = NoUnits]
        delayed3(t), [unit = NoUnits]
        delayed_n(t), [unit = NoUnits]
        growth_trend(t), [unit = u"1/yr"]
        lagged(t), [unit = NoUnits]
        initial_total, [unit = NoUnits]
        policy(t), [unit = NoUnits]
        logic(t), [unit = NoUnits]
        maths(t), [unit = NoUnits]
    end
    ∂t(population) ~ births - deaths
    population(t₀) ~ initial_population
    births[region = At(:north)] ~ birth_rate * population[region = At(:north)]
    births[region = Not(At(:north))] ~ 2 * birth_rate .* population[region = Not(At(:north))]
    deaths ~ population ./ life_expectancy.(income / 1000)
    ∂t(capital) ~ investment
    capital[region = At(:north)](t₀) ~ 10
    capital[region = Not(At(:north))](t₀) ~ 5
    investment ~ 0.1 .* cost .* effect(t / 20)
    ∂t(knowledge) ~ 0.05 * knowledge + ifelse(t > 3, 1, 0)
    knowledge(t₀) ~ 1
    total ~ sum_over(population, region)
    total_capital ~ sum_over(sum_over(capital, tech), region)
    biggest ~ maximum_over(population, region)
    coastal ~ coastal_bonus .* set(population[region = At(coast_elements)], :region => :coast)
    income ~ 1000 + 10 * total / 450
    smoothed ~ smooth(income, 3)
    smoothed3 ~ smooth(income, 2; order = 3, init = 900)
    delayed ~ delay(income, 2)
    delayed3 ~ delay(income, 4; order = 3)
    delayed_n ~ delay(income, 3; order = 5, init = 1000)
    growth_trend ~ trend(income, 4; init = 0.01)
    lagged ~ income(t - 2; init = 1000)
    initial_total ~ total(t₀)
    policy ~ 2 * (t ≥ policy_start) + (3 ≤ t < 4) + 0.5 * clamp(t - 6, 0, 2) + Δt
    logic ~ ifelse((t > 2 && t < 8) || !(t == 9), min(income, 1005, 1010), max(zidz(1, 0), xidz(1, 0, 2)))
    maths ~ -(knowledge ^ 2) / 100 + abs(-2) + sqrt(4) + exp(0.1) + log(2) + log10(100) + rem(7, 3) + trunc(2.7) + sin(π / 2)
end

shop = @equations :shop title = "Shop" begin
    @parameters begin
        price = 2.0, [unit = NoUnits]
    end
    @variables begin
        revenue(t), [unit = NoUnits]
    end
    revenue ~ price * 3
end

xmile_features = Model(world, shop; time = 0:0.25:12, saveat = 0.25, time_unit = u"yr")
