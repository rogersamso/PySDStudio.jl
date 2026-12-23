equations_view = @equations begin
    @parameters begin
        production = 3,
            [unit = u"Widget/Day"]
    end
    @variables begin
        widgets(t), [unit = u"Widget"]
    end

    ∂t(widgets) ~ production
    widgets(t₀) ~ 0
end
