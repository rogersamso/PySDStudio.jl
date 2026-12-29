connections = @equations begin
    # the tap fills the tank
    tank.inflow ~ tap.opening
end
