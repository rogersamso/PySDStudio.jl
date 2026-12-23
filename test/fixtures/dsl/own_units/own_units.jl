# A model with units of its own, as the translator writes them.
using PySD, DimensionalData
include("units.jl")
include("equations.jl")

own_units = Model(equations_view;
    time = 0:1:10, saveat = 1,
    time_unit = u"Day", numerics = :python)
