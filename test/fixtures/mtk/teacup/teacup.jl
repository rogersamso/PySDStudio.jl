# Model teacup
# Translated using PySD version 3.15.0

using ModelingToolkit, OrdinaryDiffEq, OrdinaryDiffEqLowOrderRK, PySD, NCDatasets

check_compat(v"0.14.0")

@independent_variables t
D = Differential(t)

# State and auxiliary variables
@variables teacup_temperature(t) [irreducible = true]
@variables characteristic_time(t)
@variables heat_loss_to_room(t)
@variables room_temperature(t)

# Simulation control
initial_time = 0.0
final_time   = 30.0
time_step    = 0.125
saveper      = time_step
tspan = (initial_time, final_time)

eqs = Equation[
    # units: Minutes | How long will it take the teacup to cool 1/e of the way to equilibrium?,
    characteristic_time ~ 10.0  #= limits: [0.0, Inf] =#,
    # units: Degrees Fahrenheit/Minute | This is the rate at which heat flows from the cup into the room. We can ignore it at this point.,
    heat_loss_to_room ~ ((teacup_temperature - room_temperature) / characteristic_time),
    # units: Degrees Fahrenheit | Put in a check to ensure the room temperature is not driven below absolute zero.,
    room_temperature ~ 70.0  #= limits: [-459.67, Inf] =#,
    # units: Degrees Fahrenheit | The model is only valid for the liquid phase of tea. While the tea could theoretically freeze or boil off, we would want an error to be thrown in these cases so that the modeler can identify the issue and decide whether to expand the model. Of course, this refers to standard sea-level conditions...,
    D(teacup_temperature) ~ (-heat_loss_to_room),
]

u0 = [
    teacup_temperature => 180.0,
]

@named sys = System(eqs, t)
sys = mtkcompile(sys)

u0_map = Dict(Symbolics.unwrap(k) => v for (k, v) in u0)
u0_full = isempty(unknowns(sys)) ? u0 :
    [x => get(u0_map, x, 0.0) for x in unknowns(sys)]
prob = ODEProblem(sys, u0_full, tspan; build_initializeprob = false)

function run_model(; u0=nothing, tspan=tspan, dt=0.125, solver=Euler())
    # the model's initial values unless others are given (evaluating their
    # formulas again compiles functions: hours in a large model)
    prob_local = u0 === nothing ? remake(prob; tspan=tspan) : remake(prob; u0=u0, tspan=tspan)
    solve(prob_local, solver; dt=dt, saveat=tspan[1]:dt:tspan[2], adaptive=false)
end
const _dim_labels = Dict{String,Vector{String}}()
if abspath(PROGRAM_FILE) == @__FILE__
    println("Running model…")
    sol = run_model()
    println("Saving results to teacup_results.nc…")
    save_results(sol, sys, _dim_labels, joinpath(@__DIR__, "teacup_results.nc"))
    println("Done.")
end
