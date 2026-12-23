using PySD, DimensionalData

const region = Dim{:region}([:north, :south, :east])
const coast = Dim{:coast}([:north, :east])

growth_rate(x) = 0.02 * x        # a helper the equations use

regions = @equations begin
    @parameters begin
        initial_population[region] = [10.0, 20.0, 5.0], [unit = NoUnits]
        growth = 0.02, [unit = u"1/yr"]
    end
    @variables begin
        population(t)[region], [unit = NoUnits]
        births(t)[region], [unit = u"1/yr"]
        deaths(t)[region], [unit = u"1/yr"]
        total(t), [unit = NoUnits]
        lagged_total(t), [unit = NoUnits]
    end
    ∂t(population) ~ births - deaths
    population(t₀) ~ initial_population
    births[region = At(:north)] ~ growth * population[region = At(:north)]
    births[region = Not(At(:north))] ~ 2 * growth .* population[region = Not(At(:north))]
    deaths ~ 0.01 * population
    total ~ sum_over(population, region)
    lagged_total ~ total(t - 2; init = 0)
end

m = Model(regions; time = 0:1:10, time_unit = u"yr")
