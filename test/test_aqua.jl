# Package hygiene (Aqua.jl): no type piracy (methods of Base or other packages' functions on
# their own types), no method ambiguities, no unbound type parameters, no undefined exports.
using Aqua

@testset "Aqua" begin
    Aqua.test_piracies(PySDStudio)
    Aqua.test_ambiguities(PySDStudio)
    Aqua.test_unbound_args(PySDStudio)
    Aqua.test_undefined_exports(PySDStudio)
end
