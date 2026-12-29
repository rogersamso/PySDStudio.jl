# Helpers the equations use.

# a smooth step (the tap opens gradually)
ramp(t, start, length) = clamp((t - start) / length, 0, 1)

# its full opening
const FULL = 2.0     # litres a day
