# A cup of tea cooling down: one file, as in PySD.jl's docs.
using PySD, Unitful

cooling = @equations title = "Teacup" begin
    @parameters begin
        room_temperature = 70, [unit = u"°F", description = "Room temperature", limits = (-459.67, Inf)]
        characteristic_time = 10, [unit = u"minute", limits = (0, Inf)]
        cooling_effect = piecewise_linear(0 => 1.0, 50 => 0.8, 100 => 0.5), [unit = NoUnits]
    end
    @variables begin
        teacup_temperature(t), [unit = u"°F", title = "Teacup Temperature"]
        heat_loss_to_room(t), [unit = u"°F/minute"]
        smoothed_loss(t), [unit = u"°F/minute"]
        initial_loss, [unit = u"°F/minute"]
    end

    ∂t(teacup_temperature) ~ -heat_loss_to_room          # Newton's law of cooling
    teacup_temperature(t₀) ~ 180
    heat_loss_to_room ~ (teacup_temperature - room_temperature) / characteristic_time
    smoothed_loss ~ smooth(heat_loss_to_room, 2) * cooling_effect(t)
    initial_loss ~ heat_loss_to_room(t₀)
end

teacup = Model(cooling; time = 0:0.125:30, time_unit = u"minute")
