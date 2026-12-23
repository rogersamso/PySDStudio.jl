# A small hand-written DSL model for the runs tests: a 2-D array stock, a
# parameter over two dimensions, a named component, and a NaN.
using PySD, DimensionalData

const region = Dim{:region}([:north, :south])
const sector = Dim{:sector}([:a, :b, :c])

main = @equations begin
    @parameters begin
        growth[region, sector] = [0.1 0.2 0.3; 0.0 -0.1 0.05], [unit = u"1/yr", title = "Growth"]
        start = 10, [unit = NoUnits, title = "Start"]
    end
    @variables begin
        stock(t)[region, sector], [unit = NoUnits, title = "Stock"]
        change(t)[region, sector], [unit = u"1/yr", title = "Change"]
        total(t), [unit = NoUnits, title = "Total"]
        broken(t), [unit = NoUnits, title = "Broken"]
    end
    ∂t(stock) ~ change
    stock(t₀) ~ start
    change ~ growth .* stock
    total ~ sum_over(sum_over(stock, sector), region)
    broken ~ 0 / (total - total)
end

shop = @equations :shop begin
    @parameters begin
        price = 2.0, [unit = NoUnits]
    end
    @variables begin
        revenue(t), [unit = NoUnits]
    end
    revenue ~ price * 3
end

arrays2d = Model(main, shop; time = 0:0.5:4, saveat = 1, time_unit = u"yr")
