# Model regions
# Translated using PySD version 3.15.0

using ModelingToolkit, OrdinaryDiffEq, OrdinaryDiffEqLowOrderRK, PySD, NCDatasets

check_compat(v"0.14.0")

@independent_variables t
D = Differential(t)

# Subscript dimension sizes
const N_SECTOR = 2
const N_YEAR = 4

# State and auxiliary variables
@variables total(t) [irreducible = true]
@variables scaled(t)[1:N_YEAR, 1:N_SECTOR]
@variables growth(t)
@variables current(t)[1:N_SECTOR]
@variables building(t)
@variables retiring(t)
@variables _df_in_delayed(t)
@variables delayed(t)


# External constants
# units: MW | Historic capacity of each sector, by year.
const hist = pysd_safe(pysd_xlsx_read_constant(joinpath(@__DIR__, "hist.csv"), ",", "B2:C5"))
# Simulation control
initial_time = 2000.0
final_time   = 2005.0
time_step    = 0.5
saveper      = time_step
tspan = (initial_time, final_time)

# the records of the fixed delays and samples, at the model's ticks
const _ticks = PySDTicks(initial_time, time_step)

eqs = Equation[
    # units: MW,
    [scaled[_i0, _i1] ~ (hist[_i0, _i1] * growth) for _i0 in 1:N_YEAR, _i1 in 1:N_SECTOR]...,
    # units: Dmnl | How much more capacity.,
    growth ~ 2.0  #= limits: [0.0, 5.0] =#,
    # units: MW,
    [current[_i0] ~ pysd_ifelse((pysd_tick_time(_ticks, t) >= 2003.0), scaled[4, _i0], pysd_ifelse((pysd_tick_time(_ticks, t) >= 2002.0), scaled[3, _i0], pysd_ifelse((pysd_tick_time(_ticks, t) >= 2001.0), scaled[2, _i0], scaled[1, _i0]))) for _i0 in 1:N_SECTOR]...,
    # units: MW/Year,
    building ~ (current[1] + current[2]),
    # units: MW/Year,
    retiring ~ (total / 10.0),
    # units: MW | Capacity built.,
    D(total) ~ (building - retiring),
    # units: MW,
    _df_in_delayed ~ total,
    delayed ~ pysd_fixed_delay(PySDRecord(_ticks, 1, 2), 0.0, pysd_tick_time(_ticks, t)),
]

u0 = [
    total => 0.0,
]

@named sys = System(eqs, t)
sys = mtkcompile(sys)

u0_map = Dict(Symbolics.unwrap(k) => v for (k, v) in u0)
u0_full = isempty(unknowns(sys)) ? u0 :
    [x => get(u0_map, x, 0.0) for x in unknowns(sys)]
prob = ODEProblem(sys, u0_full, tspan; build_initializeprob = false)

# Fixed delays and samples move at the model's ticks, every TIME STEP,
# as MDL: a solver stops at each, where they are recorded from the
# state, and they are held in between.  With Euler steps of TIME STEP
# the values are MDL's; other solvers run the same model.  A step
# that ends at a tick sees the time just before it (pysd_tick_time),
# so a switch on the time at a tick is exact.
const _ticked = ModelingToolkit.SymbolicIndexingInterface.observed(sys, [_df_in_delayed])
function _record_ticks!(u, t, p = prob.p)
    v = _ticked(u, p, t)
    pysd_record!(_ticks, 1, v[1])
    return nothing
end
_ticks_callback(t_final = final_time) =
    pysd_ticks_callback(_ticks, (u, t) -> _record_ticks!(u, t); t_final)
prob = remake(prob; callback = _ticks_callback())

function run_model(; u0=nothing, tspan=tspan, dt=0.5, solver=Euler(), kwargs...)
    # the model's initial values unless others are given (evaluating their
    # formulas again compiles functions: hours in a large model)
    prob_local = u0 === nothing ? remake(prob; tspan=tspan, callback=_ticks_callback(tspan[2])) :
        remake(prob; u0=u0, tspan=tspan, callback=_ticks_callback(tspan[2]))
    sol = solve(prob_local, solver; dt=dt, saveat=tspan[1]:dt:tspan[2], adaptive=false, kwargs...)
    pysd_free_ticks!(_ticks)
    return sol
end
const _dim_labels = Dict(
    "sector" => ["A", "B"],
    "year" => ["y1", "y2", "y3", "y4"],
)
if abspath(PROGRAM_FILE) == @__FILE__
    println("Running model…")
    sol = run_model()
    println("Saving results to regions_results.nc…")
    save_results(sol, sys, _dim_labels, joinpath(@__DIR__, "regions_results.nc"))
    println("Done.")
end
