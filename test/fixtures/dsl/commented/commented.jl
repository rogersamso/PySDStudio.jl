# A model with comments everywhere, written by hand: saving it unchanged
# writes the same files.
using PySD, DimensionalData
include("helpers.jl")
include("dims.jl")
include("tank.jl")
include("connections.jl")

# the tank and its tap, a day at a time
commented = Model(tank, tap, connections; time = 0:1:10, saveat = 1, time_unit = u"d")
