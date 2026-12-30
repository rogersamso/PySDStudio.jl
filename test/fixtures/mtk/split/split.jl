# Model split
# Translated using PySD version 3.15.0

using ModelingToolkit, OrdinaryDiffEq, OrdinaryDiffEqLowOrderRK, PySD, NCDatasets

check_compat(v"0.14.0")

@independent_variables t
D = Differential(t)

# State and auxiliary variables
@variables other_stock(t) [irreducible = true]
@variables stock(t) [irreducible = true]
@variables another_var(t)
@variables rate_1(t)
@variables var_n(t)
@variables variable_x(t)

# Simulation control
initial_time = 0.0
final_time   = 100.0
time_step    = 1.0
saveper      = time_step
tspan = (initial_time, final_time)


# Module includes
include("modules_split/view_1/submodule_1.jl")
include("modules_split/view_1/submodule_2.jl")
include("modules_split/view_2.jl")

eqs = [view_1_submodule_1_eqs...; view_1_submodule_2_eqs...; view_2_eqs...]

u0 = [
    other_stock => 5.0,
    stock => 1.0,
]

@named sys = System(eqs, t)
sys = mtkcompile(sys)

u0_map = Dict(Symbolics.unwrap(k) => v for (k, v) in u0)
u0_full = isempty(unknowns(sys)) ? u0 :
    [x => get(u0_map, x, 0.0) for x in unknowns(sys)]
prob = ODEProblem(sys, u0_full, tspan; build_initializeprob = false)

function run_model(; u0=nothing, tspan=tspan, dt=1.0, solver=Euler())
    # the model's initial values unless others are given (evaluating their
    # formulas again compiles functions: hours in a large model)
    prob_local = u0 === nothing ? remake(prob; tspan=tspan) : remake(prob; u0=u0, tspan=tspan)
    solve(prob_local, solver; dt=dt, saveat=tspan[1]:dt:tspan[2], adaptive=false)
end
const _dim_labels = Dict{String,Vector{String}}()
if abspath(PROGRAM_FILE) == @__FILE__
    println("Running model…")
    sol = run_model()
    println("Saving results to split_results.nc…")
    save_results(sol, sys, _dim_labels, joinpath(@__DIR__, "split_results.nc"))
    println("Done.")
end
