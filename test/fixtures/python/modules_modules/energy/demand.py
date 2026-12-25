"""
Module energy.demand
Translated using PySD version 3.15.0
"""

@component.add(
    name="Rate 5",
    units="unit/Month",
    comp_type="Auxiliary",
    comp_subtype="Normal",
    depends_on={"stock_4": 1},
)
def rate_5():
    return 0.5 * stock_4() / 10


@component.add(
    name="Stock 5",
    units="unit",
    comp_type="Stateful",
    comp_subtype="Integ",
    depends_on={"_integ_stock_5": 1},
    other_deps={"_integ_stock_5": {"initial": {}, "step": {"rate_5": 1}}},
)
def stock_5():
    return _integ_stock_5()


_integ_stock_5 = Integ(lambda: rate_5(), lambda: 1, "_integ_stock_5")
