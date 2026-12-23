# The catalogue of the DSL's functions, for the equation editor's
# autocompletion (GET /api/functions). `aka` is the name the function has in
# other system dynamics tools.

"A function equations can use: name, signature, what it does, its name elsewhere, a category."
struct FunctionInfo
    name::String
    signature::String
    doc::String
    aka::Union{Nothing,String}
    category::String
end

const _F = FunctionInfo
"""
    FUNCTIONS

The functions equations can use (PySD.jl's DSL and the Julia functions it
reads as the usual ones), by category: memory, time, logic, math, arrays,
lookups, inputs, syntax.
"""
const FUNCTIONS = FunctionInfo[
    # memory: operators with hidden stocks or counting steps
    _F("smooth", "smooth(x, τ; order = 1, init = x)", "Exponential smoothing: the output closes 1/τ of its gap to x per unit of time; order = n chains n smooths.", "SMOOTH, SMOOTHI, SMOOTH3, SMOOTH3I, SMOOTH N", "memory"),
    _F("delay", "delay(x, τ; order = 1, init = x, lagged_times = false)", "Material delay: what goes in comes out τ later on average, nothing lost; order = n stages.", "DELAY1, DELAY1I, DELAY3, DELAY3I, DELAY N", "memory"),
    _F("trend", "trend(x, τ; init = r0)", "The growth rate of x perceived over τ, as a fraction per unit of time.", "TREND", "memory"),
    _F("sample_if_true", "sample_if_true(c, x; init = x0)", "Follows x while c holds, keeps the last value when it doesn't.", "SAMPLE IF TRUE", "memory"),
    _F("x(t - τ; init)", "x(t - τ; init = x0)", "The value x had τ ago (whole steps of Δt), init before.", "DELAY FIXED", "memory"),
    _F("x(t₀)", "x(t₀)", "The value x had at the initial time.", "INITIAL", "memory"),
    _F("random_0_1", "random_0_1(; seed)", "A uniform random number in [0, 1], drawn once per step.", "RANDOM 0 1", "memory"),
    _F("random_uniform", "random_uniform(lo, hi; seed, dims)", "A uniform random number in [lo, hi], drawn once per step.", "RANDOM UNIFORM", "memory"),
    _F("random_normal", "random_normal(lo, hi, mean, sd; seed, dims)", "A normal random number truncated to [lo, hi], drawn once per step.", "RANDOM NORMAL", "memory"),
    _F("random_exponential", "random_exponential(lo, hi, shift, stretch; seed, dims)", "shift + stretch × an exponential random number, truncated to [lo, hi].", "RANDOM EXPONENTIAL", "memory"),
    # time
    _F("t", "t", "The time.", "Time", "time"),
    _F("t₀", "t₀", "The initial time.", "INITIAL TIME", "time"),
    _F("Δt", "Δt", "The time step.", "TIME STEP", "time"),
    _F("step", "height * (t ≥ step_time)", "A permanent change at step_time (written with a comparison).", "STEP", "time"),
    _F("pulse", "(start ≤ t < start + width)", "1 between start and start + width, else 0.", "PULSE", "time"),
    _F("ramp", "slope * clamp(t - start, 0, finish - start)", "A gradual change between two times.", "RAMP", "time"),
    # logic
    _F("ifelse", "ifelse(c, a, b)", "a when c holds, else b (ifelse.(…) for arrays).", "IF THEN ELSE", "logic"),
    _F("min", "min(a, b)", "The smaller.", "MIN", "logic"),
    _F("max", "max(a, b)", "The larger.", "MAX", "logic"),
    _F("clamp", "clamp(x, lo, hi)", "x kept within [lo, hi].", nothing, "logic"),
    _F("xidz", "xidz(a, b, x)", "a / b, or x when b is 0.", "XIDZ", "logic"),
    _F("zidz", "zidz(a, b)", "a / b, or 0 when b is 0.", "ZIDZ", "logic"),
    # math
    _F("abs", "abs(x)", "Absolute value.", "ABS", "math"),
    _F("sqrt", "sqrt(x)", "Square root.", "SQRT", "math"),
    _F("exp", "exp(x)", "Exponential.", "EXP", "math"),
    _F("log", "log(x)", "Natural logarithm (log(b, x) in base b).", "LN, LOG", "math"),
    _F("log10", "log10(x)", "Logarithm in base 10.", nothing, "math"),
    _F("sin", "sin(x)", "Sine.", "SIN", "math"),
    _F("cos", "cos(x)", "Cosine.", "COS", "math"),
    _F("tan", "tan(x)", "Tangent.", "TAN", "math"),
    _F("asin", "asin(x)", "Arcsine.", "ARCSIN", "math"),
    _F("acos", "acos(x)", "Arccosine.", "ARCCOS", "math"),
    _F("atan", "atan(x)", "Arctangent.", "ARCTAN", "math"),
    _F("sinh", "sinh(x)", "Hyperbolic sine.", "SINH", "math"),
    _F("cosh", "cosh(x)", "Hyperbolic cosine.", "COSH", "math"),
    _F("tanh", "tanh(x)", "Hyperbolic tangent.", "TANH", "math"),
    _F("trunc", "trunc(x)", "The integer part.", "INTEGER", "math"),
    _F("round", "round(x)", "The nearest integer.", nothing, "math"),
    _F("rem", "rem(x, m)", "The remainder of x / m, with the sign of x.", "MODULO", "math"),
    _F("mod", "mod(x, m)", "The remainder of x / m, with the sign of m.", nothing, "math"),
    _F("π", "π", "Pi.", "PI", "math"),
    _F("inv", "inv(A)", "The inverse of a matrix.", "INVERT MATRIX", "math"),
    # arrays
    _F("sum_over", "sum_over(x, d)", "The sum along dimension d (a tuple for several).", "SUM", "arrays"),
    _F("prod_over", "prod_over(x, d)", "The product along dimension d.", "PROD", "arrays"),
    _F("minimum_over", "minimum_over(x, d)", "The smallest along dimension d.", "VMIN", "arrays"),
    _F("maximum_over", "maximum_over(x, d)", "The largest along dimension d.", "VMAX", "arrays"),
    _F("previous", "previous(x, d)", "x shifted one element along dimension d.", nothing, "arrays"),
    _F("length", "length(d)", "The number of elements of dimension d.", "ELMCOUNT", "arrays"),
    _F("At", "x[d = At(:a)]", "The element(s) :a of dimension d (a selector).", nothing, "arrays"),
    _F("Not", "x[d = Not(At(:a))]", "All elements of d but :a (a selector).", nothing, "arrays"),
    _F("set", "set(x, :d => :e)", "x with dimension d renamed e (or given other elements).", nothing, "arrays"),
    _F("vector_sort_order", "vector_sort_order(x, direction, d)", "The positions that sort x along d (from 0).", "VECTOR SORT ORDER", "arrays"),
    _F("vector_rank", "vector_rank(x, direction, d)", "The rank of each element of x along d.", "VECTOR RANK", "arrays"),
    _F("vector_reorder", "vector_reorder(x, order, d)", "x reordered along d.", "VECTOR REORDER", "arrays"),
    _F("vector_select", "vector_select(selection, x, over, missing, action, error)", "Combine the selected elements of x over the dimensions over.", "VECTOR SELECT", "arrays"),
    _F("allocate_by_priority", "allocate_by_priority(request, priority, width, supply, d)", "Share a supply among requests along d, the highest priority first.", "ALLOCATE BY PRIORITY", "arrays"),
    _F("allocate_available", "allocate_available(request, profiles, supply, d, p)", "Share a supply among requests along d with priority profiles.", "ALLOCATE AVAILABLE", "arrays"),
    # lookups and inputs
    _F("piecewise_linear", "piecewise_linear(x₁ => y₁, x₂ => y₂, …)", "A lookup: a curve through the points, held outside them; called as f(x).", "WITH LOOKUP, lookups", "lookups"),
    _F("lookup", "lookup(sheet, x_cells, y_cells)", "A lookup read from a sheet; called as f(x).", "GET XLS LOOKUPS, GET DIRECT LOOKUPS", "inputs"),
    _F("data", "data(sheet, time_cells, cells; method = :interpolate)", "A series in time read from a sheet; called as f(t).", "GET XLS DATA, GET DIRECT DATA", "inputs"),
    _F("constant", "constant(sheet, cells)", "Values read from a sheet's cells or named range.", "GET XLS CONSTANTS, GET DIRECT CONSTANTS", "inputs"),
    _F("excel", "excel(file, sheet)", "A sheet of a spreadsheet, given to the model as an input.", nothing, "inputs"),
]

"""
    function_catalogue() -> Vector{Dict{String,Any}}

The function catalogue as JSON objects `{name, signature, doc, aka?, category}`.
"""
function_catalogue() = [begin
    d = Dict{String,Any}("name" => f.name, "signature" => f.signature, "doc" => f.doc, "category" => f.category)
    f.aka === nothing || (d["aka"] = f.aka)
    d
end for f in FUNCTIONS]

route!((req, params, s) -> function_catalogue(), "GET", "/api/functions")
