# The model's dimensions, by hand.
using DimensionalData: Dim

# the two halves of the tank
const half_elements = [:upper, :lower]
const half = Dim{:half}(half_elements)
