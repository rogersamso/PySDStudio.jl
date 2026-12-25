"""
Module climate.temperature
Translated using PySD version 3.15.0
"""

@component.add(
    name="Rate 2",
    units="unit/Month",
    comp_type="Auxiliary",
    comp_subtype="Normal",
    depends_on={"stock_1": 1},
)
def rate_2():
    return 0.2 * stock_1() / 10


@component.add(
    name="Stock 2",
    units="unit",
    comp_type="Stateful",
    comp_subtype="Integ",
    depends_on={"_integ_stock_2": 1},
    other_deps={"_integ_stock_2": {"initial": {}, "step": {"rate_2": 1}}},
)
def stock_2():
    return _integ_stock_2()


_integ_stock_2 = Integ(lambda: rate_2(), lambda: 1, "_integ_stock_2")
