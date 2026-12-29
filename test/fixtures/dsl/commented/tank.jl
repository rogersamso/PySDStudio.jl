# The tank: its water, by half, and what flows in and out.

# a tank fed by a tap
tank = @equations :tank begin
    @parameters begin
        # how fast the water drains
        drain_time = 4, [unit = u"d"]

        # the halves' starting levels
        start_level[half] = [10.0, 20.0], [unit = NoUnits]
    end
    @variables begin
        inflow(t) = 1.0, [unit = u"1/d", input = true]
        # the water in each half
        water(t)[half], [unit = NoUnits, output = true]
        outflow(t)[half], [unit = u"1/d"]
        total(t), [unit = NoUnits, output = true]
    end

    # the water: what comes in, less what drains
    ∂t(water) ~ inflow / 2 .-
                outflow
    outflow ~ water ./ drain_time      # drains in proportion

    total ~ sum_over(water, half)

    # starting levels, at the end as in many hand-written models
    water(t₀) ~ start_level
end

tap = @equations :tap begin
    @variables begin
        opening(t), [unit = u"1/d", output = true]
    end
    opening ~ FULL * ramp(t, 2, 3)
end
