# Units of the model that Unitful.jl and PySD.jl don't have: each its own dimension.
import Unitful
module ModelUnits
using Unitful
using Unitful: @dimension, @refunit

@dimension 𝐔0 "Day" DimDay
@refunit Day "Day" UnitDay 𝐔0 false
@dimension 𝐔1 "Widget" DimWidget
@refunit Widget "Widget" UnitWidget 𝐔1 false

const localfactors = copy(Unitful.basefactors)
function __init__()
    merge!(Unitful.basefactors, localfactors)
    Unitful.register(ModelUnits)
end
end
Unitful.register(ModelUnits)
