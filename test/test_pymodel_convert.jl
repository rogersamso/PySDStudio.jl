# The converter of Python PySD models to the DSL (src/python/py2dsl.py, through
# python_to_dsl), "Convert to PySD.jl" without the original model, and the placeholders
# it leaves. The converter needs only Python; with Python PySD the units are translated
# and converted models are run against Python PySD's results.
using HTTP, JSON3

const CONVFIX = joinpath(@__DIR__, "fixtures", "python")
conv_python() = get(ENV, "PYSDSTUDIO_PYTHON", "python3")
conv_have_python() = Sys.which(conv_python()) !== nothing || isfile(conv_python())
function conv_have_pysd()
    conv_have_python() || return false
    cmd = `$(conv_python()) -c "import pysd.builders.julia.dsl_builder"`
    pp = get(ENV, "PYSDSTUDIO_PYTHONPATH", "")
    isempty(pp) || (cmd = addenv(cmd, "PYTHONPATH" => pp))
    try success(pipeline(cmd; stdout = devnull, stderr = devnull)) catch; false end
end

# a model file as Python PySD writes it, with the given components and objects
const CONV_HEAD = """
\"\"\"
Python model written for PySDStudio's tests
\"\"\"
from pathlib import Path
import numpy as np
import xarray as xr
from pysd import Component

__pysd_version__ = "3.15.0"
__data = {"scope": None, "time": lambda: 0}
_root = Path(__file__).parent
"""

function conv_comp(id; ret = nothing, body = nothing, subs = String[], type = "Auxiliary", subtype = "Normal",
                   deps = "{}", name = id, units = "Month", limits = nothing, args = "", doc = nothing, other = nothing)
    meta = ["name=$(repr(name))"]
    units === nothing || push!(meta, "units=$(repr(units))")
    limits === nothing || push!(meta, "limits=$limits")
    isempty(subs) || push!(meta, "subscripts=[" * join(repr.(subs), ", ") * "]")
    push!(meta, "comp_type=$(repr(type))", "comp_subtype=$(repr(subtype))", "depends_on=$deps")
    other === nothing || push!(meta, "other_deps=$other")
    code = body === nothing ? "    return $ret" : join(("    " * l for l in split(strip(body), '\n')), '\n')
    "@component.add($(join(meta, ", ")))\ndef $id($args):\n" *
        (doc === nothing ? "" : "    \"\"\"\n    $doc\n    \"\"\"\n") * code * "\n\n"
end

const CONV_CONTROL = """
_control_vars = {
    "initial_time": lambda: 0,
    "final_time": lambda: 10,
    "time_step": lambda: 0.5,
    "saveper": lambda: time_step(),
}
"""

conv_time_comps() = """
@component.add(name="Time")
def time():
    return __data["time"]()

@component.add(name="FINAL TIME", units="Month", comp_type="Constant", comp_subtype="Normal")
def final_time():
    return __data["time"].final_time()

@component.add(name="INITIAL TIME", units="Month", comp_type="Constant", comp_subtype="Normal")
def initial_time():
    return __data["time"].initial_time()

@component.add(name="SAVEPER", units="Month", comp_type="Auxiliary", comp_subtype="Normal", depends_on={"time_step": 1})
def saveper():
    return __data["time"].saveper()

@component.add(name="TIME STEP", units="Month", comp_type="Constant", comp_subtype="Normal")
def time_step():
    return __data["time"].time_step()

"""

function conv_file(parts...; subs = "", control = CONV_CONTROL, name = "m", dir = mktempdir())
    file = joinpath(dir, name * ".py")
    write(file, CONV_HEAD * (isempty(subs) ? "" : "_subscript_dict = $subs\n") * "\ncomponent = Component()\n\n" *
                control * "\n" * conv_time_comps() * join(parts))
    file
end

# convert; the equations' text, the report, the main file
function conv(parts...; kw...)
    file = conv_file(parts...; kw...)
    main, rep = P.python_to_dsl(file, joinpath(dirname(file), "out"))
    text = join((read(joinpath(dirname(main), f), String) for f in readdir(dirname(main))
                 if endswith(f, ".jl") && !(f in ("dims.jl", "inputs.jl", "units.jl", basename(main)))), "\n")
    text, rep, main
end
has(text, line) = occursin(line, text)

# the converted project, its placeholders written as `0`, built: the converter writes PySD.jl
function conv_build(main)
    p = P.read_project(main)
    for v in p["doc"]["variables"], k in ("equation", "value", "rate", "initialValue")
        x = get(v, k, nothing)
        x isa AbstractString && occursin("python\"", x) && (v[k] = "0")
    end
    P.refresh_deps!(p["doc"])
    P.build_model(p; session = P.Session())
end

@testset "Python → DSL converter" begin
    if !conv_have_python()
        @warn "no Python ($(conv_python())): converter tests skipped"
    else
    pysd_units = conv_have_pysd()

    @testset "fixtures: teacup, workforce, smooth, arrays, modules" begin
        out = mktempdir()
        main, rep = P.python_to_dsl(joinpath(CONVFIX, "teacup.py"), out)
        @test rep["variables"] == 4 && rep["converted"] == 4 && isempty(rep["placeholders"])
        @test basename(main) == "teacup.jl" && isfile(joinpath(out, "names.tsv"))
        eqs = read(joinpath(out, "equations.jl"), String)
        @test has(eqs, "heat_loss_to_room ~ (teacup_temperature - room_temperature) / characteristic_time")
        @test has(eqs, "∂t(teacup_temperature) ~ -heat_loss_to_room") && has(eqs, "teacup_temperature(t₀) ~ 180")
        @test has(eqs, "room_temperature = 70,") && has(eqs, "limits = (32, 212)") && has(eqs, "limits = (-459.67, Inf)")
        @test has(eqs, "title = \"Teacup Temperature\"") && has(eqs, "description = \"How long will it take")
        m = read(main, String)
        @test has(m, "time = 0:0.125:30, saveat = 0.125") && has(m, "numerics = :python")
        if pysd_units
            @test has(eqs, "unit = u\"°F/minute\"") && has(m, "time_unit = u\"minute\"") && isempty(rep["notes"])
        else
            @test has(eqs, "unit = NoUnits") && any(n -> occursin("units left out", n), rep["notes"])
        end
        @test has(read(joinpath(out, "names.tsv"), String), "Teacup Temperature\tteacup_temperature")
        p = P.read_project(main)
        @test Set(v["id"] for v in p["doc"]["variables"]) ==
              Set(["teacup_temperature", "heat_loss_to_room", "room_temperature", "characteristic_time"])
        @test only(v for v in p["doc"]["variables"] if v["id"] == "teacup_temperature")["outflows"] == ["heat_loss_to_room"]

        t, rep, _ = (P.python_to_dsl(joinpath(CONVFIX, "workforce.py"), mktempdir()) |> x -> (read(joinpath(dirname(x[1]), "equations.jl"), String), x[2], x[1]))
        @test isempty(rep["placeholders"])
        @test has(t, "effect_of_pressure_on_hiring = piecewise_linear(-1 => 0, -0.25 => 0,")
        @test has(t, "hiring ~ effect_of_pressure_on_hiring(pressure_to_hire)")

        main, rep = P.python_to_dsl(joinpath(CONVFIX, "test_smooth.py"), mktempdir())
        t = read(joinpath(dirname(main), "equations.jl"), String)
        @test has(t, "smooth_output ~ smooth(input_1, adjustment_time)") && has(t, "smooth3(") == false
        @test has(t, "variable_order ~ 2 + 1 * (t ≥ 10)") && has(t, "; order = variable_order")

        main, rep = P.python_to_dsl(joinpath(CONVFIX, "test_subscript_2d_arrays.py"), mktempdir())
        d = read(joinpath(dirname(main), "dims.jl"), String)
        @test has(d, "const one_dimensional_subscript_elements = [:entry_1, :entry_2, :entry_3]")
        @test has(d, "const one_dimensional_subscript = Dim{:one_dimensional_subscript}(one_dimensional_subscript_elements)")
        t = read(joinpath(dirname(main), "equations.jl"), String)
        @test has(t, "rate_a[one_dimensional_subscript, second_dimension_subscript] = [0.01 0.02; 0.03 0.04; 0.05 0.06],")
        @test has(t, "stock_a(t)[one_dimensional_subscript, second_dimension_subscript]")

        # a model split in modules: a file per module, with its title and group
        main, rep = P.python_to_dsl(joinpath(CONVFIX, "modules.py"), mktempdir())
        @test isempty(rep["placeholders"]) && rep["variables"] == 12
        dir = dirname(main)
        @test isfile(joinpath(dir, "energy", "supply", "coal.jl")) && isfile(joinpath(dir, "intro.jl"))
        @test has(read(joinpath(dir, "energy", "supply", "coal.jl"), String), "@equations title = \"Coal\" group = \"Energy/Supply\" begin")
        @test has(read(main, String), "include(\"energy/supply/coal.jl\")")
        p = P.read_project(main)
        @test any(c -> get(c, "group", "") == "Energy/Supply" && c["title"] == "Coal", p["doc"]["components"])
    end

    @testset "scalars: operators, functions, time" begin
        t, rep, main = conv(
            conv_comp("a"; ret = "3", type = "Constant", limits = "(0.0, np.nan, 0.5)", doc = "A \\\"quoted\\\" \$ doc"),
            conv_comp("b"; ret = "if_then_else(time() > 5, lambda: a(), lambda: -a())", deps = "{\"time\": 1, \"a\": 2}"),
            conv_comp("c"; ret = "if_then_else(a(), lambda: 1, lambda: 0)", deps = "{\"a\": 1}"),
            conv_comp("d"; ret = "np.logical_and(a() > 1, np.logical_not(a() < 0)) if False else float(np.logical_or(a() == 1, a() != 2))", deps = "{\"a\": 1}"),
            conv_comp("e"; ret = "np.minimum(a(), np.maximum(1, np.abs(-a()))) + np.exp(1) * np.log(2) - np.sqrt(4) / np.sin(np.pi) ** np.power(2, 3) % 2", deps = "{\"a\": 1}"),
            conv_comp("f"; ret = "integer(a()) + modulo(a(), 2) + quantum(a(), 0.5) + quantum(a(), 1e-9) + quantum(a(), a()) + xidz(a(), 0, 1) + zidz(1, a())", deps = "{\"a\": 1}"),
            conv_comp("g"; ret = "step(__data['time'], 2, 3) + ramp(__data['time'], 1, 2, 5) + ramp(__data['time'], 1, 2) + pulse(__data['time'], 2, width=1)", deps = "{\"time\": 1}"),
            conv_comp("h"; ret = "pulse(__data['time'], 1, repeat_time=3, width=1, end=8) + pulse(__data['time'], 1, repeat_time=3, width=1)", deps = "{\"time\": 1}"),
            conv_comp("i"; ret = "get_time_value(__data['time'], 0, 2, 0) + get_time_value(__data['time'], 1, a(), 0) + time_step() + initial_time() + final_time() + saveper()", deps = "{\"time\": 1, \"a\": 1}"),
            conv_comp("j"; ret = "np.nan + np.inf + (+a()) + (1 if a() > 2 else 0) + (a() > 1 and a() < 5) + (a() > 1 or True)", deps = "{\"a\": 1}"),
            conv_comp("delay"; ret = "2 * a()", deps = "{\"a\": 1}", name = "Delay"),
            conv_comp("k"; ret = "delay() + 1", deps = "{\"delay\": 1}"),
            conv_comp("clock"; ret = "get_time_value(__data['time'], 0, 2, 1)", deps = "{\"time\": 1}"),
            conv_comp("clock2"; ret = "get_time_value(__data['time'], 2, 0, 1) + get_time_value(__data['time'], 2, 0, 9) * 2", deps = "{\"time\": 1}"),
            conv_comp("mystery"; ret = "some_function(a())", deps = "{\"a\": 1}"))
        @test has(t, "a = 3,") && has(t, "limits = (0, Inf, 0.5)") && has(t, "description = \"A \\\"quoted\\\" \\\$ doc\"")
        @test has(t, "b ~ ifelse(t > 5, a, -a)") && has(t, "b(t), ")
        @test has(t, "c ~ ifelse(a != 0, 1, 0)")
        @test has(t, "d ~ ifelse(false, (a > 1) & !(a < 0), (a == 1) | (a != 2))")
        @test has(t, "e ~ min(a, max(1, abs(-a))) + exp(1) * log(2) - mod(sqrt(4) / sin(π) ^ 2 ^ 3, 2)")
        @test has(t, "f ~ trunc(a) + rem(a, 2) + ifelse(0.5 < 1e-6, a, 0.5 * trunc(a / 0.5))") == false   # literals fold
        @test has(t, "0.5 * trunc(a / 0.5)") && has(t, "+ a + ifelse(a < 1e-6, a, a * trunc(a / a))")
        @test has(t, "xidz(a, 0, 1) + zidz(1, a)")
        @test has(t, "g ~ 2 * (t ≥ 3) + 1 * clamp(t - 2, 0, 5 - 2) + 1 * clamp(t - 2, 0, Inf) + (2 ≤ t < 2 + 1)")
        @test has(t, "h ~ (1 ≤ t < 8) & (mod(t - 1 + 1e-6, 3) < 1) + (1 ≤ t < Inf) & (mod(t - 1 + 1e-6, 3) < 1)")
        @test has(t, "i ~ t + 2 + (t₀ + a) + Δt + t₀ + 10 + 0.5")
        @test has(t, "j ~ NaN + Inf + a + ifelse(a > 2, 1, 0) + (a > 1) & (a < 5) + ((a > 1) | true)")
        # a reserved name gets a suffix; its references follow
        @test has(t, "delay_var ~ 2 * a") && has(t, "k ~ delay_var + 1")
        # what isn't converted: a placeholder with the Python code, in the report
        @test has(t, "clock ~ python\"get_time_value(time, 0, 2, 1)\"")
        @test has(t, "clock2 ~ year(now()) + (second(now()) + millisecond(now()) / 1000) * 2")
        @test has(read(main, String), "using PySD, DimensionalData, Dates")
        @test has(t, "mystery ~ python\"some_function(a)\"")
        ph = Dict(x["id"] => x for x in rep["placeholders"])
        @test Set(keys(ph)) == Set(["clock", "mystery"]) && ph["mystery"]["reason"] == "the function some_function"
        @test rep["converted"] == rep["variables"] - 2
        # the model opens; the placeholders are errors on their variables, with their references as links
        p = P.read_project(main)
        v = Dict(x["id"] => x for x in p["doc"]["variables"])
        @test v["mystery"]["deps"] == ["a"]
        d = only(v["mystery"]["diagnostics"])
        @test d["severity"] == "error" && d["source"] == "parse" && occursin("not converted from Python: `some_function(a)`", d["message"])
        @test !haskey(v["k"], "diagnostics")
        @test P.placeholder_ids(p["doc"]) == ["clock", "mystery"]
        e = try P.build_model(p; session = P.Session()) catch e; e end
        @test e isa P.BuildError && occursin("2 variables still hold Python code", e.message) && occursin("clock, mystery", e.message)
        c = P.check_project(p; session = P.Session())
        @test !c["ok"] && occursin("still hold Python code", only(c["global"])["message"])
        @test any(d -> d["source"] == "parse", c["diagnostics"]["mystery"])
        @test occursin("1 variable still holds Python code", P.placeholder_message(["x"]))
        @test occursin("and 5 more", P.placeholder_message(["v$i" for i in 1:25]))
        @test conv_build(main) isa PySD.Model
        # writing it in Julia clears the error
        q = deepcopy(p)
        for w in q["doc"]["variables"]
            w["id"] in ("clock", "mystery") && (w["equation"] = "a")
        end
        P.refresh_deps!(q["doc"])
        @test isempty(P.placeholder_ids(q["doc"])) && !any(w -> haskey(w, "diagnostics"), q["doc"]["variables"])
    end

    @testset "stateful objects" begin
        sm(name, args) = "_$(name) = $(args)\n\n"
        t, rep, main = conv(
            conv_comp("x"; ret = "time()", deps = "{\"time\": 1}"),
            conv_comp("tau"; ret = "2", type = "Constant"),
            conv_comp("s1"; ret = "_smooth_s1()", type = "Stateful", subtype = "Smooth", deps = "{\"_smooth_s1\": 1}"),
            sm("smooth_s1", "Smooth(lambda: x(), lambda: tau(), lambda: x(), lambda: 1, \"_smooth_s1\")"),
            conv_comp("s3"; ret = "_smooth_s3()", type = "Stateful", subtype = "Smooth", deps = "{\"_smooth_s3\": 1}"),
            sm("smooth_s3", "Smooth(lambda: x(), lambda: tau(), lambda: 5, lambda: 3, \"_smooth_s3\")"),
            conv_comp("sn"; ret = "_smooth_sn()", type = "Stateful", subtype = "Smooth", deps = "{\"_smooth_sn\": 1}"),
            sm("smooth_sn", "Smooth(lambda: x(), lambda: tau(), lambda: x(), lambda: tau(), \"_smooth_sn\")"),
            conv_comp("d1"; ret = "_delay_d1() + 1", type = "Stateful", subtype = "Delay", deps = "{\"_delay_d1\": 1}"),
            sm("delay_d1", "Delay(lambda: x(), lambda: tau(), lambda: 0, lambda: 3, time_step, \"_delay_d1\")"),
            conv_comp("dn"; ret = "_delayn_dn()", type = "Stateful", subtype = "DelayN", deps = "{\"_delayn_dn\": 1}"),
            sm("delayn_dn", "DelayN(lambda: x(), lambda: x() + 1, lambda: x(), lambda: 2, time_step, \"_delayn_dn\")"),
            conv_comp("df"; ret = "_delayfixed_df()", type = "Stateful", subtype = "DelayFixed", deps = "{\"_delayfixed_df\": 1}"),
            sm("delayfixed_df", "DelayFixed(lambda: x(), lambda: tau(), lambda: x(), time_step, \"_delayfixed_df\")"),
            conv_comp("df2"; ret = "_delayfixed_df2()", type = "Stateful", subtype = "DelayFixed", deps = "{\"_delayfixed_df2\": 1}"),
            sm("delayfixed_df2", "DelayFixed(lambda: x(), lambda: tau(), lambda: 7, time_step, \"_delayfixed_df2\")"),
            conv_comp("df3"; ret = "_delayfixed_df3()", type = "Stateful", subtype = "DelayFixed", deps = "{\"_delayfixed_df3\": 1}"),
            sm("delayfixed_df3", "DelayFixed(lambda: x() * 2, lambda: tau(), lambda: 0, time_step, \"_delayfixed_df3\")"),
            conv_comp("tr"; ret = "_trend_tr()", type = "Stateful", subtype = "Trend", deps = "{\"_trend_tr\": 1}"),
            sm("trend_tr", "Trend(lambda: x(), lambda: tau(), lambda: 0.1, \"_trend_tr\")"),
            conv_comp("fc"; ret = "_forecast_fc()", type = "Stateful", subtype = "Forecast", deps = "{\"_forecast_fc\": 1}"),
            sm("forecast_fc", "Forecast(lambda: x(), lambda: tau(), lambda: 3, lambda: 0, \"_forecast_fc\")"),
            conv_comp("st"; ret = "_sampleiftrue_st()", type = "Stateful", subtype = "SampleIfTrue", deps = "{\"_sampleiftrue_st\": 1}"),
            sm("sampleiftrue_st", "SampleIfTrue(lambda: time() > 2, lambda: x(), lambda: 0, \"_sampleiftrue_st\")"),
            conv_comp("st2"; ret = "_sampleiftrue_st2()", type = "Stateful", subtype = "SampleIfTrue", deps = "{\"_sampleiftrue_st2\": 1}"),
            sm("sampleiftrue_st2", "SampleIfTrue(lambda: x(), lambda: x(), lambda: 0, \"_sampleiftrue_st2\")"),
            conv_comp("i1"; ret = "_initial_i1()", type = "Stateful", subtype = "Initial", deps = "{\"_initial_i1\": 1}"),
            sm("initial_i1", "Initial(lambda: x(), \"_initial_i1\")"),
            conv_comp("i2"; ret = "_initial_i2()", type = "Stateful", subtype = "Initial", deps = "{\"_initial_i2\": 1}"),
            sm("initial_i2", "Initial(lambda: tau(), \"_initial_i2\")"),
            conv_comp("i3"; ret = "_initial_i3()", type = "Stateful", subtype = "Initial", deps = "{\"_initial_i3\": 1}"),
            sm("initial_i3", "Initial(lambda: tau() * 2, \"_initial_i3\")"),
            conv_comp("i4"; ret = "_initial_i4()", type = "Stateful", subtype = "Initial", deps = "{\"_initial_i4\": 1}"),
            sm("initial_i4", "Initial(lambda: x() + 1, \"_initial_i4\")"),
            conv_comp("ai"; ret = "active_initial(__data[\"time\"].stage, lambda: x(), 3)", deps = "{\"x\": 1}"),
            conv_comp("ai2"; ret = "1 + active_initial(__data[\"time\"].stage, lambda: x(), 3)", deps = "{\"x\": 1}"),
            conv_comp("stock"; ret = "_integ_stock()", type = "Stateful", subtype = "Integ", deps = "{\"_integ_stock\": 1}"),
            sm("integ_stock", "NonNegativeInteg(lambda: x() - tau(), lambda: tau(), \"_integ_stock\")"),
            conv_comp("bad_stock"; ret = "_integ_bad_stock()", type = "Stateful", subtype = "Integ", deps = "{\"_integ_bad_stock\": 1}"),
            sm("integ_bad_stock", "Integ(lambda: mystery(x()), lambda: 1, \"_integ_bad_stock\")"),
            conv_comp("unknown_object"; ret = "_mystery_u()", type = "Stateful", deps = "{\"_mystery_u\": 1}"),
            sm("mystery_u", "Mystery(lambda: x(), \"_mystery_u\")"))
        @test has(t, "s1 ~ smooth(x, tau)") && has(t, "s3 ~ smooth(x, tau; order = 3, init = 5)")
        @test has(t, "sn ~ smooth(x, tau; order = tau)")
        @test has(t, "d1 ~ delay(x, tau; order = 3, init = 0) + 1")
        @test has(t, "dn ~ delay(x, x + 1; order = 2, lagged_times = true)")
        @test has(t, "df ~ x(t - tau; init = x)") && has(t, "df2 ~ x(t - tau; init = 7)")
        @test has(t, "df3_delayed_expression ~ x * 2") && has(t, "df3 ~ df3_delayed_expression(t - tau; init = 0)")
        @test has(t, "df3_delayed_expression(t), [unit = u\"month\"" ) || has(t, "df3_delayed_expression(t), [unit = NoUnits")
        @test has(t, "tr ~ trend(x, tau; init = 0.1)")
        @test has(t, "fc ~ x * (1 + zidz(x - smooth(x, tau; init = x / (1 + 0)), tau * smooth(x, tau; init = x / (1 + 0))) * 3)")
        @test has(t, "st ~ sample_if_true(t > 2, x; init = 0)") && has(t, "st2 ~ sample_if_true(x != 0, x; init = 0)")
        @test has(t, "i1 ~ x(t₀)") && has(t, "i2 ~ tau") && has(t, "i3 ~ tau * 2")
        @test has(t, "i4_initial_expression ~ x + 1") && has(t, "i4 ~ i4_initial_expression(t₀)")
        @test has(t, "ai ~ x\n") && has(t, "ai(t₀) ~ 3")
        @test !occursin('\r', t)                       # \n line endings on every system (Windows too)
        @test has(t, "ai2_active_initial ~ x") && has(t, "ai2_active_initial(t₀) ~ 3") && has(t, "ai2 ~ 1 + ai2_active_initial")
        @test has(t, "∂t(stock) ~ x - tau") && has(t, "stock(t₀) ~ tau") && has(t, "nonnegative = true")
        # a stock whose rate isn't converted keeps its initial value
        @test has(t, "∂t(bad_stock) ~ python\"mystery(x)\"") && has(t, "bad_stock(t₀) ~ 1")
        @test has(t, "unknown_object ~ python\"_mystery_u()\"")
        @test Set(x["id"] for x in rep["placeholders"]) == Set(["bad_stock", "unknown_object"])
        @test P.read_project(main)["doc"]["variables"] |> length >= 20
        @test conv_build(main) isa PySD.Model
    end

    @testset "lookups and sheets" begin
        t, rep, main = conv(
            conv_comp("lk"; ret = "_hardcodedlookup_lk(x, final_subs)", type = "Lookup", subtype = "Normal",
                      args = "x, final_subs=None", deps = "{\"__lookup__\": \"_hardcodedlookup_lk\"}"),
            "_hardcodedlookup_lk = HardcodedLookups([0, 1, 2], [0, 0.5, 2.0], {}, \"interpolate\", {}, \"_hardcodedlookup_lk\")\n\n",
            conv_comp("lks"; ret = "_hardcodedlookup_lks(x, final_subs)", type = "Lookup", subs = ["Region"],
                      args = "x, final_subs=None", deps = "{\"__lookup__\": \"_hardcodedlookup_lks\"}"),
            "_hardcodedlookup_lks = HardcodedLookups([0, 1], [1, 2], {\"Region\": [\"North\"]}, \"interpolate\", {\"Region\": _subscript_dict[\"Region\"]}, \"_hardcodedlookup_lks\")\n\n",
            "_hardcodedlookup_lks.add([0, 1], [3, 4], {\"Region\": [\"South\"]})\n\n",
            conv_comp("lkx"; ret = "_hardcodedlookup_lkx(x, final_subs)", type = "Lookup", args = "x, final_subs=None",
                      deps = "{\"__lookup__\": \"_hardcodedlookup_lkx\"}"),
            "_hardcodedlookup_lkx = HardcodedLookups([0, 1], [1, 2], {}, \"extrapolate\", {}, \"_hardcodedlookup_lkx\")\n\n",
            conv_comp("use"; ret = "lk(time()) + np.interp(time(), [0, 10], [1, 2])", deps = "{\"lk\": 1, \"time\": 1}"),
            conv_comp("uses"; ret = "lks(time())", subs = ["Region"], deps = "{\"lks\": 1, \"time\": 1}"),
            conv_comp("c1"; ret = "_ext_constant_c1()", type = "Constant", subtype = "External", deps = "{\"__external__\": \"_ext_constant_c1\"}"),
            "_ext_constant_c1 = ExtConstant(r\"in.xlsx\", \"Sheet1\", \"B2\", {}, _root, {}, \"_ext_constant_c1\")\n\n",
            conv_comp("c2"; ret = "_ext_constant_c2()", type = "Constant", subtype = "External", subs = ["Region", "Age"],
                      deps = "{\"__external__\": \"_ext_constant_c2\"}"),
            "_ext_constant_c2 = ExtConstant(r\"in.xlsx\", \"Sheet1\", \"B2*\", {\"Region\": _subscript_dict[\"Region\"], \"Age\": _subscript_dict[\"Age\"]}, _root, {\"Region\": _subscript_dict[\"Region\"], \"Age\": _subscript_dict[\"Age\"]}, \"_ext_constant_c2\")\n\n",
            conv_comp("c3"; ret = "_ext_constant_c3()", type = "Constant", subtype = "External", subs = ["Region"],
                      deps = "{\"__external__\": \"_ext_constant_c3\"}"),
            "_ext_constant_c3 = ExtConstant(r\"in.xlsx\", \"Sheet1\", \"C5\", {\"Region\": [\"North\"]}, _root, {\"Region\": _subscript_dict[\"Region\"]}, \"_ext_constant_c3\")\n\n",
            "_ext_constant_c3.add(r\"in.xlsx\", \"Sheet1\", \"named\", {\"Region\": [\"South\"]})\n\n",
            conv_comp("dt1"; ret = "_ext_data_dt1(time())", type = "Data", subtype = "External", deps = "{\"__external__\": \"_ext_data_dt1\", \"time\": 1}"),
            "_ext_data_dt1 = ExtData(r\"../data/in.xlsx\", \"Sheet1\", \"A\", \"B2\", \"look_forward\", {}, _root, {}, \"_ext_data_dt1\")\n\n",
            conv_comp("dt2"; ret = "_ext_data_dt2(time())", type = "Data", subtype = "External", subs = ["Region"],
                      deps = "{\"__external__\": \"_ext_data_dt2\", \"time\": 1}"),
            "_ext_data_dt2 = ExtData(r\"in.xlsx\", \"Sheet1\", \"A\", \"B2\", None, {\"Region\": [\"North\"]}, _root, {\"Region\": _subscript_dict[\"Region\"]}, \"_ext_data_dt2\")\n\n",
            "_ext_data_dt2.add(r\"in.xlsx\", \"Sheet1\", \"A\", \"C2\", \"raw\", {\"Region\": [\"South\"]})\n\n",
            conv_comp("dt3"; ret = "_ext_data_dt3(time())", type = "Data", subtype = "External", deps = "{\"__external__\": \"_ext_data_dt3\", \"time\": 1}"),
            "_ext_data_dt3 = ExtData(r\"in.xlsx\", \"Sheet1\", \"A\", \"B2\", \"weird\", {}, _root, {}, \"_ext_data_dt3\")\n\n",
            conv_comp("el"; ret = "_ext_lookup_el(x, final_subs)", type = "Lookup", subtype = "External", args = "x, final_subs=None",
                      deps = "{\"__external__\": \"_ext_lookup_el\"}"),
            "_ext_lookup_el = ExtLookup(r\"in.xlsx\", \"Sheet1\", \"1\", \"B3\", {}, _root, {}, \"_ext_lookup_el\")\n\n",
            conv_comp("els"; ret = "_ext_lookup_els(x, final_subs)", type = "Lookup", subtype = "External", subs = ["Region"],
                      args = "x, final_subs=None", deps = "{\"__external__\": \"_ext_lookup_els\"}"),
            "_ext_lookup_els = ExtLookup(r\"in.xlsx\", \"Sheet1\", \"1\", \"B3\", {\"Region\": [\"North\"]}, _root, {\"Region\": _subscript_dict[\"Region\"]}, \"_ext_lookup_els\")\n\n",
            "_ext_lookup_els.add(r\"in.xlsx\", \"Sheet1\", \"1\", \"B4\", {\"Region\": [\"South\"]})\n\n",
            conv_comp("par"; ret = "_data_par(time())", type = "Data", subtype = "Normal", deps = "{\"__data__\": \"_data_par\", \"time\": 1}"),
            "_data_par = TabData(\"par\", \"_data_par\", {}, \"interpolate\")\n\n",
            conv_comp("usedata"; ret = "dt1() + par()", deps = "{\"dt1\": 1, \"par\": 1}");
            subs = "{\"Region\": [\"North\", \"South\"], \"Age\": [\"Young\", \"Old\", \"Mid\"]}")
        @test has(t, "lk = piecewise_linear(0 => 0, 1 => 0.5, 2 => 2),")
        @test has(t, "lks[region] = [piecewise_linear(0 => 1, 1 => 2), piecewise_linear(0 => 3, 1 => 4)],")
        @test has(t, "lkx = python\"_hardcodedlookup_lkx(x, final_subs)\"")
        @test has(t, "use ~ lk(t) + use_lookup(t)") && has(t, "use_lookup = piecewise_linear(0 => 1, 10 => 2),")
        @test has(t, "uses ~ lks(t)")
        @test has(t, "c1 = constant(in_sheet1, \"B2\"),")
        @test has(t, "c2[region, age] = constant(in_sheet1, \"B2:C4\"; transpose = true),")
        @test has(t, "c3[region = At(:north)] ~ constant(in_sheet1, \"C5\")") && has(t, "c3[region = At(:south)] ~ constant(in_sheet1, \"named\")")
        @test has(t, "dt1 = data(in_sheet1_1, \"A\", \"B2\"; method = :look_forward),")
        @test has(t, "dt2_north = data(in_sheet1, \"A\", \"B2\"),") && has(t, "dt2[region = At(:north)] ~ dt2_north(t)")
        @test has(t, "dt2_south = data(in_sheet1, \"A\", \"C2\"; method = :raw),")
        @test has(t, "dt3 = python\"_ext_data_dt3(time)\"")
        @test has(t, "el = lookup(in_sheet1, \"1\", \"B3\"),")
        @test has(t, "els[region] = [lookup(in_sheet1, \"1\", \"B3\"), lookup(in_sheet1, \"1\", \"B4\")],")
        @test has(t, "par = data(parents, :par),") && has(t, "usedata ~ dt1(t) + par(t)")
        ins = read(joinpath(dirname(main), "inputs.jl"), String)
        @test has(ins, "in_sheet1 = excel(joinpath(@__DIR__, \"../in.xlsx\"), \"Sheet1\")")
        @test has(ins, "\"../../data/in.xlsx\"") && has(ins, "parents = ()")
        @test Set(x["id"] for x in rep["placeholders"]) == Set(["lkx", "dt3"])
    end

    @testset "arrays: constants, parts, selections, sums" begin
        S = "{\"Region\": [\"North\", \"South\", \"East\"], \"Sub\": [\"North\", \"South\"], \"Age\": [\"Young\", \"Old\"], " *
            "\"Other\": [\"A\", \"B\"], \"Three\": [\"p\", \"q\", \"r\"], \"9 Lives\": [\"1\", \"Two words\"], " *
            "\"Prof\": [\"ptype\", \"ppriority\", \"pwidth\", \"pextra\"]}"
        coords(ds...) = "{" * join(("\"$d\": _subscript_dict[\"$d\"]" for d in ds), ", ") * "}, [" * join(repr.(collect(ds)), ", ") * "]"
        t, rep, main = conv(
            conv_comp("v1"; ret = "xr.DataArray([1.0, 2.0, 3.0], $(coords("Region")))", type = "Constant", subs = ["Region"]),
            conv_comp("m2"; ret = "xr.DataArray([[1, 2], [3, 4], [5, 6]], $(coords("Region", "Age")))", type = "Constant", subs = ["Region", "Age"]),
            conv_comp("a3"; ret = "xr.DataArray([[[1, 2], [3, 4]], [[5, 6], [7, 8]], [[9, 10], [11, 12]]], $(coords("Region", "Age", "Other")))",
                      type = "Constant", subs = ["Region", "Age", "Other"]),
            conv_comp("sc"; ret = "xr.DataArray(4, $(coords("Region")))", type = "Constant", subs = ["Region"]),
            conv_comp("pc"; type = "Constant", subs = ["Region"], body = """
    value = xr.DataArray(np.nan, $(coords("Region")))
    value.loc[["North"]] = 1
    value.loc[["South", "East"]] = xr.DataArray([2.0, 3.0], {"Region": ["South", "East"]}, ["Region"]).values
    return value"""),
            conv_comp("parts"; subs = ["Region", "Age"], deps = "{\"m2\": 1, \"time\": 1}", body = """
    value = xr.DataArray(np.nan, $(coords("Region", "Age")))
    value.loc[["East"], :] = m2().loc["East", :].reset_coords(drop=True).expand_dims({"Region": ["East"]}, 0).values
    value.loc[_subscript_dict["Sub"], ["Old"]] = (time() * m2().loc[_subscript_dict["Sub"], "Old"].rename({"Region": "Sub"})).values
    return value"""),
            conv_comp("twice"; subs = ["Region"], body = """
    value = xr.DataArray(np.nan, $(coords("Region")))
    value.loc[_subscript_dict["Region"]] = 1
    value.loc[["East"]] = 2
    return value"""),
            conv_comp("exc"; subs = ["Region", "Age"], deps = "{\"m2\": 1}", body = """
    value = xr.DataArray(np.nan, $(coords("Region", "Age")))
    except_subs = xr.ones_like(value, dtype=bool)
    except_subs.loc[["East"], ["Old"]] = False
    value.values[except_subs.values] = (2 * m2()).values[except_subs.values]
    value.loc[["East"], ["Old"]] = 0
    return value"""),
            conv_comp("sel"; ret = "float(m2().loc[\"North\", \"Old\"]) + float(v1().loc[\"South\"]) + v1().loc[[\"North\", \"South\"]].rename({\"Region\": \"Sub\"}).sum()",
                      deps = "{\"m2\": 1, \"v1\": 1}"),
            conv_comp("tot"; ret = "sum(m2().rename({\"Region\": \"Region!\"}), dim=[\"Region!\"])", subs = ["Age"], deps = "{\"m2\": 1}"),
            conv_comp("tot2"; ret = "prod(m2().rename({\"Region\": \"Region!\", \"Age\": \"Age!\"}), dim=[\"Region!\", \"Age!\"]) + vmax(v1()) + vmin(v1().rename({\"Region\": \"Region!\"}), dim=[\"Region!\"])",
                      deps = "{\"m2\": 1, \"v1\": 1}"),
            conv_comp("subsum"; ret = "sum(v1().loc[_subscript_dict[\"Sub\"]].rename({\"Region\": \"Sub!\"}), dim=[\"Sub!\"])", deps = "{\"v1\": 1}"),
            conv_comp("tr"; ret = "(m2() + 1).transpose(\"Age\", \"Region\")", subs = ["Age", "Region"], deps = "{\"m2\": 1}"),
            conv_comp("map"; ret = "xr.DataArray(m2().values, $(coords("Three", "Other")))", subs = ["Three", "Other"], deps = "{\"m2\": 1}"),
            conv_comp("up"; ret = "v1().expand_dims({\"Age\": _subscript_dict[\"Age\"]}, 1) * if_then_else(v1() > 1, lambda: 1, lambda: 0)",
                      subs = ["Region", "Age"], deps = "{\"v1\": 1}"),
            conv_comp("cnt"; ret = "len(_subscript_dict[\"Region\"]) + len(xr.DataArray(np.arange(1, len(_subscript_dict[\"Age\"]) + 1), $(coords("Age")))) + len(np.array([3, 2]))"),
            conv_comp("pos"; ret = "xr.DataArray(np.arange(1, len(_subscript_dict[\"Region\"]) + 1), $(coords("Region"))) * 2", subs = ["Region"]),
            conv_comp("inverse"; ret = "invert_matrix(sq())", subs = ["Age", "Other"], deps = "{\"sq\": 1}"),
            conv_comp("sq"; ret = "xr.DataArray([[1, 2], [3, 4]], $(coords("Age", "Other")))", type = "Constant", subs = ["Age", "Other"]),
            conv_comp("lit"; ret = "v1() * xr.DataArray([1.0, 2.0, 3.0], $(coords("Region")))", subs = ["Region"], deps = "{\"v1\": 1}"),
            conv_comp("odd"; ret = "xr.DataArray([[1, 2]], {\"Nine Lives\": [\"x\"]}, [\"9 Lives\"])", type = "Constant", subs = ["9 Lives"]),
            conv_comp("bang"; ret = "sum(v1().rename({\"Region\": \"Region!\"}) * v1(), dim=[\"Region!\"])", subs = ["Region"], deps = "{\"v1\": 1}"),
            conv_comp("vs"; ret = "vector_sort_order(v1(), 1) + vector_rank(v1(), 0) + vector_reorder(v1(), v1() - 1)", subs = ["Region"], deps = "{\"v1\": 1}"),
            conv_comp("vsel"; ret = "vector_select(v1().rename({\"Region\": \"Region!\"}), v1().rename({\"Region\": \"Region!\"}), [\"Region!\"], 0, 0, 0)", deps = "{\"v1\": 1}"),
            conv_comp("vsel2"; ret = "vector_select(m2().rename({\"Region\": \"Region!\", \"Age\": \"Age!\"}), m2().rename({\"Region\": \"Region!\", \"Age\": \"Age!\"}), [\"Region!\", \"Age!\"], 0, 0, 0)",
                      subs = ["Age"], deps = "{\"m2\": 1}"),
            conv_comp("al"; ret = "allocate_by_priority(v1(), v1(), 1, 10)", subs = ["Region"], deps = "{\"v1\": 1}"),
            conv_comp("aa"; ret = "allocate_available(v1(), pp(), 10)", subs = ["Region"], deps = "{\"v1\": 1, \"pp\": 1}"),
            conv_comp("pp"; ret = "xr.DataArray([[1, 2, 3, 4], [3, 4, 5, 6], [5, 6, 7, 8]], $(coords("Region", "Prof")))", type = "Constant", subs = ["Region", "Prof"]);
            subs = S)
        dims = read(joinpath(dirname(main), "dims.jl"), String)
        @test has(dims, "const _9_lives_elements = [Symbol(\"1\"), :two_words]") && has(dims, "const sub = Dim{:sub}(sub_elements)")
        @test has(t, "v1[region] = [1, 2, 3],") && has(t, "m2[region, age] = [1 2; 3 4; 5 6],")
        @test has(t, "a3[region, age, other] = [[1 2; 3 4], [5 6; 7 8], [9 10; 11 12]],")
        @test has(t, "sc[region] = 4,") && has(t, "pc[region] = [1, 2, 3],")
        @test has(t, "parts[region = At(:east)] ~ m2[region = At(:east)]")
        @test has(t, "parts[region = At(sub_elements), age = At(:old)] ~ t .* m2[region = At(sub_elements), age = At(:old)]")
        @test has(t, "parts[region = At(sub_elements), age = At(:young)] ~ NaN")
        @test has(t, "exc[region = At(sub_elements)] ~ 2 .* m2[region = At(sub_elements)]")
        @test has(t, "exc[region = At(:east), age = At(:old)] ~ 0")
        @test has(t, "sel ~ python\"float(m2.loc['North', 'Old']) + float(v1.loc['South'])")    # xarray's .sum()
        @test has(t, "tot ~ sum_over(m2, region)")
        @test has(t, "tot2 ~ prod_over(m2, (region, age)) + maximum_over(v1, region) + minimum_over(v1, region)")
        @test has(t, "subsum ~ sum_over(set(v1[region = At(sub_elements)], :region => :sub), sub)")
        @test has(t, "tr ~ m2 .+ 1")
        @test has(t, "map ~ set(m2, :region => three, :age => other)")
        @test has(t, "up ~ v1 .* ifelse.(v1 .> 1, 1, 0)")
        @test has(t, "cnt ~ length(region) + length(age) + 2")
        @test has(t, "pos ~ region_position .* 2") && has(t, "region_position[region] = 1:length(region),")
        @test has(t, "inverse ~ set(inv(sq), :other => age, :age => other)")
        @test has(t, "lit ~ v1 .* [1, 2, 3]") && has(t, "odd[_9_lives] = [1, 2],")
        @test has(t, "bang ~ python\"sum(")
        @test has(t, "vs ~ vector_sort_order(v1, 1, region) .+ vector_rank(v1, 0, region) .+ vector_reorder(v1, v1 .- 1, region)")
        @test has(t, "vsel ~ vector_select(v1, v1, region, 0, 0, 0)")
        @test has(t, "vsel2 ~ vector_select(set(m2, :age => :age_selected), set(m2, :age => :age_selected), (region, :age_selected), 0, 0, 0)")
        @test has(t, "al ~ allocate_by_priority(v1, v1, 1, 10, region)")
        @test has(t, "aa ~ allocate_available(v1, pp, 10, region, prof)")
        @test Set(x["id"] for x in rep["placeholders"]) == Set(["bang", "sel", "twice"])
        @test only(x for x in rep["placeholders"] if x["id"] == "twice")["reason"] == "parts that define the same elements twice"
        @test has(t, "exc[region = At(:east), age = At(:young)] ~ 2 * m2[region = At(:east), age = At(:young)]")
        @test has(t, "parts(t)[region, age]") && has(t, "exc[region, age], ")
        # what it writes is PySD.jl: the model builds (the placeholders taken out)
        @test length(P.read_project(main)["doc"]["dimensions"]) == 7
        @test conv_build(main) isa PySD.Model
    end

    @testset "arrays: stocks and sheets by parts, other forms, what isn't converted" begin
        S = "{\"Region\": [\"North\", \"South\", \"East\"], \"Sub\": [\"North\", \"South\"], \"Age\": [\"Young\", \"Old\"], " *
            "\"Three\": [\"p\", \"q\", \"r\"]}"
        coords(ds...) = "{" * join(("\"$d\": _subscript_dict[\"$d\"]" for d in ds), ", ") * "}, [" * join(repr.(collect(ds)), ", ") * "]"
        one(d, e) = "{\"$d\": [\"$e\"]}"
        t, rep, main = conv(
            conv_comp("v1"; ret = "xr.DataArray([1.0, 2.0, 3.0], $(coords("Region")))", type = "Constant", subs = ["Region"]),
            conv_comp("m2"; ret = "xr.DataArray([[1, 2], [3, 4], [5, 6]], $(coords("Region", "Age")))", type = "Constant", subs = ["Region", "Age"]),
            # a stock by parts, initial values that differ: a variable of its own for them
            conv_comp("sp"; subs = ["Region"], type = "Stateful", subtype = "Integ", deps = "{\"_integ_sp\": 1, \"_integ_sp_1\": 1}", body = """
    value = xr.DataArray(np.nan, $(coords("Region")))
    value.loc[["North"]] = _integ_sp().values
    except_subs = xr.ones_like(value, dtype=bool)
    except_subs.loc[["North"]] = False
    value.values[except_subs.values] = _integ_sp_1().values[except_subs.values]
    return value"""),
            "_integ_sp = Integ(lambda: xr.DataArray(1, $(one("Region", "North")), [\"Region\"]), lambda: xr.DataArray(5, $(one("Region", "North")), [\"Region\"]), \"_integ_sp\")\n\n",
            "_integ_sp_1 = Integ(lambda: v1(), lambda: v1() * time(), \"_integ_sp_1\")\n\n",
            # ... the same initial value everywhere: one equation
            conv_comp("s0"; subs = ["Region"], type = "Stateful", subtype = "Integ", deps = "{\"_integ_s0\": 1, \"_integ_s0_1\": 1}", body = """
    value = xr.DataArray(np.nan, $(coords("Region")))
    value.loc[["North"]] = _integ_s0().values
    value.loc[["South", "East"]] = _integ_s0_1().values
    return value"""),
            "_integ_s0 = Integ(lambda: 1, lambda: 0, \"_integ_s0\")\n\n",
            "_integ_s0_1 = Integ(lambda: 2, lambda: 0, \"_integ_s0_1\")\n\n",
            # ... and with an equation for a part: not converted
            conv_comp("sx"; subs = ["Region"], type = "Stateful", subtype = "Integ", deps = "{\"_integ_sx\": 1}", body = """
    value = xr.DataArray(np.nan, $(coords("Region")))
    value.loc[["North"]] = _integ_sx().values
    value.loc[["South", "East"]] = 3
    return value"""),
            "_integ_sx = Integ(lambda: 1, lambda: 0, \"_integ_sx\")\n\n",
            # sheets in parts (a mask, a part)
            conv_comp("mixed"; subs = ["Region"], type = "Data", deps = "{\"time\": 1}", body = """
    value = xr.DataArray(np.nan, $(coords("Region")))
    def_subs = xr.zeros_like(value, dtype=bool)
    def_subs.loc[["North"]] = True
    value.values[def_subs.values] = _ext_constant_mixed().values[def_subs.values]
    value.loc[["South"]] = 2
    value.loc[["East"]] = _ext_data_mixed_1(time()).values
    return value"""),
            "_ext_constant_mixed = ExtConstant(r\"in.xlsx\", \"S\", \"B2\", $(one("Region", "North")), _root, {\"Region\": _subscript_dict[\"Region\"]}, \"_ext_constant_mixed\")\n\n",
            "_ext_data_mixed_1 = ExtData(r\"in.xlsx\", \"S\", \"A\", \"C2\", None, $(one("Region", "East")), _root, {\"Region\": _subscript_dict[\"Region\"]}, \"_ext_data_mixed_1\")\n\n",
            conv_comp("wide"; subs = ["Region", "Age"], deps = "{}", body = """
    value = xr.DataArray(np.nan, $(coords("Region", "Age")))
    value.loc[:, ["Young"]] = _ext_constant_wide().values
    value.loc[:, ["Old"]] = 1
    return value"""),
            "_ext_constant_wide = ExtConstant(r\"in.xlsx\", \"S\", \"D2\", {\"Region\": _subscript_dict[\"Region\"], \"Age\": [\"Young\"]}, _root, {}, \"_ext_constant_wide\")\n\n",
            conv_comp("ext3"; ret = "_ext_constant_ext3()", type = "Constant", subtype = "External", subs = ["Region", "Age", "Three"],
                      deps = "{\"__external__\": \"_ext_constant_ext3\"}"),
            "_ext_constant_ext3 = ExtConstant(r\"in.xlsx\", \"S\", \"B2\", {\"Region\": _subscript_dict[\"Region\"], \"Age\": _subscript_dict[\"Age\"], \"Three\": _subscript_dict[\"Three\"]}, _root, {\"Region\": _subscript_dict[\"Region\"], \"Age\": _subscript_dict[\"Age\"], \"Three\": _subscript_dict[\"Three\"]}, \"_ext_constant_ext3\")\n\n",
            # other forms
            conv_comp("al2"; ret = "v1() * 1", subs = ["Three"], deps = "{\"v1\": 1}"),
            conv_comp("da"; ret = "v1() + xr.DataArray([1.0, 2.0], $(coords("Age")))", subs = ["Region", "Age"], deps = "{\"v1\": 1}"),
            conv_comp("da2"; ret = "xr.DataArray([[1, 2], [3, 4]], {\"Region\": [\"North\", \"South\"], \"Age\": _subscript_dict[\"Age\"]}, [\"Region\", \"Age\"]) * 2", subs = ["Sub", "Age"]),
            conv_comp("da3"; ret = "xr.DataArray([[3]], {\"Region\": [\"North\"], \"Age\": [\"Old\"]}, [\"Region\", \"Age\"]) + 1"),
            conv_comp("ln"; ret = "len(m2()) + len(m2().loc[[\"North\", \"South\"], :]) + len([1, 2])", deps = "{\"m2\": 1}"),
            conv_comp("nt"; ret = "if_then_else(not (time() > 1), lambda: m2().values.sum(), lambda: 0)", deps = "{\"time\": 1, \"m2\": 1}"),
            conv_comp("nt2"; ret = "if_then_else(not (time() > 1), lambda: 1, lambda: float(v1().loc[\"East\"]))", deps = "{\"time\": 1, \"v1\": 1}"),
            conv_comp("ps"; ret = "xr.DataArray(np.array([2, 3, 4]), $(coords("Region")))", subs = ["Region"]),
            conv_comp("ps2"; ret = "xr.DataArray(np.arange(2, len(_subscript_dict[\"Region\"]) + 2), $(coords("Region")))", subs = ["Region"]),
            conv_comp("rl"; ret = "xr.DataArray(v1().values, {\"Three\": _subscript_dict[\"Three\"], \"Age\": [\"Young\"]}, [\"Three\", \"Age\"])", subs = ["Three", "Age"], deps = "{\"v1\": 1}"),
            conv_comp("vals"; ret = "v1().values + v1().copy()", subs = ["Region"], deps = "{\"v1\": 1}"),
            # what isn't converted, and why
            conv_comp("e1"; ret = "m2().loc[\"Nowhere\", :]", subs = ["Age"], deps = "{\"m2\": 1}"),
            conv_comp("e2"; ret = "m2().transpose(\"Age\", \"Three\")", subs = ["Age", "Region"], deps = "{\"m2\": 1}"),
            conv_comp("e3"; ret = "xr.DataArray(np.array([1, 2]), $(coords("Region")))", subs = ["Region"]),
            conv_comp("e4"; ret = "m2().rename(names())", subs = ["Region", "Age"], deps = "{\"m2\": 1}"),
            conv_comp("e5"; ret = "sum(m2(), dim=[\"Three!\"])", deps = "{\"m2\": 1}"),
            conv_comp("e6"; ret = "pulse(__data['time'], 1, magnitude=2)", deps = "{\"time\": 1}"),
            conv_comp("e7"; ret = "v1(3)", subs = ["Region"], deps = "{\"v1\": 1}"),
            conv_comp("e8"; ret = "np.cumsum(v1())", subs = ["Region"], deps = "{\"v1\": 1}"),
            conv_comp("e9"; ret = "vector_reorder(m2(), v1())", subs = ["Region", "Age"], deps = "{\"v1\": 1, \"m2\": 1}"),
            conv_comp("e10"; ret = "allocate_by_priority(3, v1(), 1, 10) + allocate_available(3, v1(), 1)", deps = "{\"v1\": 1}"),
            conv_comp("e11"; ret = "invert_matrix(v1())", subs = ["Region"], deps = "{\"v1\": 1}"),
            conv_comp("e12"; ret = "len(time())", deps = "{\"time\": 1}"),
            conv_comp("e13"; ret = "xr.DataArray(v1().values, $(coords("Region", "Age")))", subs = ["Region", "Age"], deps = "{\"v1\": 1}"),
            conv_comp("e14"; ret = "_subscript_dict[\"Nope\"]"),
            conv_comp("e15"; ret = "\"text\""),
            conv_comp("e16"; ret = "v1().loc[\"North\", \"Old\", \"x\"]", deps = "{\"v1\": 1}"),
            conv_comp("e17"; ret = "vector_select(v1(), v1(), \"none\", 0, 0, 0)", deps = "{\"v1\": 1}"),
            conv_comp("e18"; ret = "vector_rank(3, 1)"),
            conv_comp("e19"; ret = "allocate_by_priority(v1(), v1(), v1(), 10)", subs = ["Region"], deps = "{\"v1\": 1}"),
            conv_comp("e20"; body = "x = 1\nreturn x"),
            conv_comp("e21"; subs = ["Region"], body = "value = xr.DataArray(np.nan, $(coords("Region")))\nvalue.loc[[\"North\"], [\"x\"]] = 1\nreturn value"),
            conv_comp("e22"; subs = ["Region"], body = "value = xr.DataArray(np.nan, $(coords("Region")))\nvalue.values[mask.values] = 1\nreturn value"),
            conv_comp("e23"; subs = ["Region"], body = "value = xr.DataArray(np.nan, $(coords("Region")))\nother = 2\nreturn value"),
            conv_comp("e24"; subs = ["Region"], body = "value = xr.DataArray(np.nan, $(coords("Region")))\nvalue.loc[[\"North\"]] += 1\nreturn value"),
            conv_comp("e25"; ret = "_hardcodedlookup_e25(x, final_subs)", type = "Lookup", args = "x, final_subs=None", deps = "{\"__lookup__\": \"_hardcodedlookup_e25\"}"),
            "_hardcodedlookup_e25 = HardcodedLookups(xs(), [1, 2], {}, \"interpolate\", {}, \"_hardcodedlookup_e25\")\n\n",
            conv_comp("e26"; ret = "_hardcodedlookup_e26(x, final_subs)", type = "Lookup", args = "x, final_subs=None", subs = ["Region"], deps = "{\"__lookup__\": \"_hardcodedlookup_e26\"}"),
            "_hardcodedlookup_e26 = HardcodedLookups([0, 1], [1, 2], {\"Region\": [\"North\"]}, \"interpolate\", {\"Region\": _subscript_dict[\"Region\"]}, \"_hardcodedlookup_e26\")\n\n",
            conv_comp("e27"; ret = "_hardcodedlookup_e27(x, final_subs)", type = "Lookup", args = "x, final_subs=None", deps = "{\"__lookup__\": \"_hardcodedlookup_e27\"}"),
            "_hardcodedlookup_e27 = HardcodedLookups([0, 1], [1, 2], {}, \"interpolate\", {}, \"_hardcodedlookup_e27\")\n\n",
            "_hardcodedlookup_e27.add([0, 1], [3, 4], {})\n\n",
            conv_comp("e28"; ret = "a3x()", subs = ["Region", "Age", "Three"], deps = "{\"a3x\": 1}"),
            conv_comp("a3x"; ret = "xr.DataArray(1, $(coords("Region", "Age", "Three"))) + xr.DataArray([[[1, 2, 3], [1, 2, 3]], [[1, 2, 3], [1, 2, 3]], [[1, 2, 3], [1, 2, 3]]], $(coords("Region", "Age", "Three")))",
                      subs = ["Region", "Age", "Three"]);
            subs = S)
        @test has(t, "∂t(sp[region = At(:north)]) ~ 1") && has(t, "∂t(sp[region = At([:south, :east])]) ~ v1[region = At([:south, :east])]")
        @test has(t, "sp_initial(t)[region], [unit = ") && has(t, "helper = true]")
        @test has(t, "sp_initial[region = At(:north)] ~ 5") && has(t, "sp(t₀) ~ sp_initial")
        @test has(t, "sp_initial[region = At([:south, :east])] ~ v1[region = At([:south, :east])] .* t")
        @test has(t, "∂t(s0[region = At(:north)]) ~ 1") && has(t, "s0(t₀) ~ 0")
        @test has(t, "sx ~ python\"value = np.nan;")
        @test has(t, "mixed[region = At(:north)] ~ mixed_north") && has(t, "mixed_north = constant(in_s, \"B2\"),")
        @test has(t, "mixed[region = At(:east)] ~ mixed_east(t)") && has(t, "mixed_east = data(in_s, \"A\", \"C2\"),")
        @test has(t, "wide[age = At(:young)] ~ wide_young") && has(t, "wide_young[region] = constant(in_s, \"D2:F2\"),")
        @test has(t, "ext3[region, age, three] = python")
        @test has(t, "al2 ~ set(v1 .* 1, :region => three)")
        @test has(t, "da ~ v1 .+ DimArray([1, 2], age)")
        @test has(t, "da2 ~ set(DimArray([1 2; 3 4], (Dim{:region}(sub_elements), age)) .* 2, :region => :sub)")
        @test has(t, "da3 ~ 3 + 1")
        @test has(t, "ln ~ length(region) + 2 + 2")
        @test has(t, "nt ~ python") && has(t, "nt2 ~ ifelse(!(t > 1), 1, v1[region = At(:east)])")
        @test has(t, "ps ~ region_position") && has(t, "region_position[region] = [2, 3, 4],")
        @test has(t, "ps2 ~ region_position_1") || has(t, "ps2 ~ region_position")
        @test has(t, "rl ~ set(v1, :region => three)") && has(t, "vals ~ v1 .+ v1")
        ph = Dict(x["id"] => x["reason"] for x in rep["placeholders"])
        @test ph["e1"] == "a selection of elements 'Region' hasn't"
        @test ph["e2"] == "a transpose to other dimensions" && ph["e3"] == "positions of another length than the range"
        @test ph["e4"] == "a rename not given as a dict" && ph["e5"] == "a sum over 'Three!', which the value hasn't"
        @test ph["e6"] == "a PULSE with a magnitude" && ph["e7"] == "v1 called with an argument"
        @test ph["e8"] == "numpy's cumsum" && ph["e9"] == "VECTOR REORDER with an order along another dimension"
        @test ph["e10"] == "ALLOCATE BY PRIORITY of a request without dimensions"
        @test ph["e11"] == "INVERT MATRIX of an array that isn't a matrix" && ph["e12"] == "the length of a value without dimensions"
        @test ph["e13"] == "an array relabelled to another number of dimensions" && ph["e14"] == "`_subscript_dict['Nope']`"
        @test ph["e15"] == "the constant 'text'" && ph["e16"] == "a selection of more dimensions than the value has"
        @test ph["e17"] == "VECTOR SELECT without the ranges to select over" && ph["e18"] == "VECTOR RANK of a value without dimensions"
        @test ph["e19"] == "ALLOCATE BY PRIORITY with a width or a supply along the allocation"
        @test all(ph[k] == "a component written as Python statements" for k in ("e20", "e23", "e24"))
        @test ph["e21"] == "a part that doesn't name every dimension" && ph["e22"] == "a part of a component given by a mask"
        @test ph["e25"] == "a lookup whose points aren't numbers" && ph["e26"] == "a subscripted lookup that doesn't define every element"
        @test ph["e27"] == "a lookup in parts" && ph["ext3"] == "a constant of more than 2 dimensions read from a cell of a sheet"
        @test ph["sx"] == "a stock defined in parts with other equations" && ph["nt"] == "xarray's .sum"
        @test ph["a3x"] == "an array of numbers of more than 2 dimensions inside an expression"
    end

    @testset "time settings that change, and errors" begin
        ctl = """
_control_vars = {
    "initial_time": lambda: 0,
    "final_time": lambda: if_then_else(x() > 5, lambda: 20, lambda: 30),
    "time_step": lambda: 1,
    "saveper": lambda: time_step(),
}
"""
        t, rep, main = conv(conv_comp("x"; ret = "time()", deps = "{\"time\": 1}"); control = ctl)
        @test has(t, "final_time ~ ifelse(x > 5, 20, 30)")
        @test has(read(main, String), "time = (0, :final_time), dt = 1, saveat = 1,")
        ctl2 = replace(ctl, "if_then_else(x() > 5, lambda: 20, lambda: 30)" => "30", "\"time_step\": lambda: 1" => "\"time_step\": lambda: mystery()",
                       "lambda: time_step()" => "lambda: time_step()")
        t, rep, main = conv(conv_comp("x"; ret = "time() + time_step()", deps = "{\"time\": 1}"); control = ctl2)
        @test has(t, "time_step ~ python\"mystery()\"") && has(t, "x ~ t + time_step")
        @test any(n -> occursin("time_step isn't converted", n), rep["notes"])
        @test has(read(main, String), "time = (0, 30), dt = :time_step, saveat = :saveper,")
        # not a model: no time settings
        dir = mktempdir()
        write(joinpath(dir, "macro.py"), "def f():\n    return 1\n")
        e = try P.python_to_dsl(joinpath(dir, "macro.py"), joinpath(dir, "out")) catch e; e end
        @test e isa P.PythonModelError && occursin("can't convert macro.py", e.msg) && occursin("final_time", string(e.details))
        @test_throws ArgumentError P.python_to_dsl(joinpath(dir, "none.py"), dir)
        # the convert route: the reason as a 422
        s = P.Session(P.read_python_project(joinpath(CONVFIX, "teacup.py")))
        s.project["python"]["file"] = joinpath(dir, "macro.py")
        e = try P.convert_python!(s) catch e; e end
        @test e isa P.ApiError && e.status == 422
    end

    @testset "the layout carried over" begin
        from = Dict{String,Any}("doc" => Dict("variables" => Any[
                Dict("id" => "a", "component" => "py_view"), Dict("id" => "b", "component" => "py_view"),
                Dict("id" => "gone", "component" => "other_view")]),
            "layout" => Dict{String,Any}(
                "nodes" => Dict("a" => Dict("x" => 1, "y" => 2, "region" => "py_view"), "b" => Dict("x" => 3, "y" => 4, "region" => "lost"),
                                "gone" => Dict("x" => 0, "y" => 0)),
                "regions" => Dict("py_view" => Dict("x" => 0, "y" => 0, "w" => 9, "h" => 9, "parent" => "nowhere"),
                                  "other_view" => Dict("x" => 0)),
                "flows" => Dict("a" => Dict("points" => []), "gone" => Dict()),
                "clouds" => Dict("a:source" => Dict("x" => 1), "gone:sink" => Dict("x" => 1)),
                "links" => Dict("a->b" => Dict("bend" => 0.2), "a->gone" => Dict("bend" => 0), "weird" => 1),
                "lenses" => Any[Dict("id" => "l")]))
        to = Dict{String,Any}("doc" => Dict("variables" => Any[Dict("id" => "a", "component" => "equations_view"),
                                                                Dict("id" => "b", "component" => "equations_view")]))
        l = P.carry_layout(from, to)
        @test l["nodes"]["a"] == Dict("x" => 1, "y" => 2, "region" => "equations_view")
        @test l["nodes"]["b"] == Dict("x" => 3, "y" => 4) && !haskey(l["nodes"], "gone")
        @test l["regions"] == Dict("equations_view" => Dict("x" => 0, "y" => 0, "w" => 9, "h" => 9))
        @test collect(keys(l["flows"])) == ["a"] && collect(keys(l["clouds"])) == ["a:source"]
        @test collect(keys(l["links"])) == ["a->b"] && l["lenses"] == Any[Dict("id" => "l")] && l["stories"] == Any[]
        # a project without a layout to carry: the empty one
        @test isempty(P.carry_layout(Dict{String,Any}("doc" => Dict("variables" => Any[]), "layout" => Dict{String,Any}()), to)["nodes"])
    end

    @testset "a placeholder left: the converted project says which" begin
        dir = mktempdir()
        file = conv_file(conv_comp("a"; ret = "3", type = "Constant"),
                         conv_comp("b"; ret = "mystery(a())", deps = "{\"a\": 1}"); dir)
        s = P.Session(P.read_python_project(file))
        c = P.convert_python!(s)
        @test c["conversion"]["from"] == "python" && c["conversion"]["attention"] == ["b"] && c["conversion"]["variables"] == 2
        @test !isempty(c["conversion"]["notes"]) || pysd_units
        b = only(v for v in s.project["doc"]["variables"] if v["id"] == "b")
        @test b["equation"] == "python\"mystery(a)\"" && b["deps"] == ["a"] && b["diagnostics"][1]["severity"] == "error"
        # converting again replaces the folder
        s2 = P.Session(P.read_python_project(file))
        @test P.convert_python!(s2)["path"] == c["path"]
    end

    if !conv_have_pysd()
        @warn "Python PySD not found: converted models aren't run against Python PySD"
    else
    @testset "converted models give Python PySD's results" begin
        # the fixtures, and corpus models translated by Python PySD here
        models = [joinpath(CONVFIX, f) for f in ("teacup.py", "test_smooth.py", "test_subscript_2d_arrays.py")]
        work = mktempdir()
        for m in ("features/delays/test_delays.mdl", "features/trend/test_trend.mdl",
                  "features/lookups/test_lookups.mdl", "features/sample_if_true/test_sample_if_true.mdl")
            d = joinpath(work, basename(dirname(m)))
            cp(joinpath(@__DIR__, "models", dirname(m)), d)
            cmd = `$(conv_python()) -m pysd --translate $(joinpath(d, basename(m)))`        # PySD's command line: the .py
            pp = get(ENV, "PYSDSTUDIO_PYTHONPATH", "")
            isempty(pp) || (cmd = addenv(cmd, "PYTHONPATH" => pp))
            run(pipeline(cmd; stdout = devnull, stderr = devnull))
            push!(models, joinpath(d, replace(basename(m), ".mdl" => ".py")))
        end
        for py in models
            pr = P.run_python(P.read_python_project(py))
            main, rep = P.python_to_dsl(py, mktempdir())
            @test isempty(rep["placeholders"])
            p = P.read_project(main)
            r = Base.invokelatest(run_model, P.build_model(p; session = P.Session()))
            worst = 0.0
            for id in pr.ids
                var = get(r.model.byname, Symbol(id), nothing)
                var === nothing && continue
                es = P._runs_element_series(r, var)
                es === nothing && continue
                for ((_, ys), xs) in zip(es, pr.values[id]), (x, y) in zip(xs, ys)
                    (isnan(x) && isnan(y)) || x == y || (worst = max(worst, abs(x - y) / max(abs(x), abs(y), 1e-12)))
                end
            end
            @test worst <= 1e-9
            worst <= 1e-9 || @info "converted $(basename(py)): largest relative difference $worst"
        end
    end
    end
    end
end
