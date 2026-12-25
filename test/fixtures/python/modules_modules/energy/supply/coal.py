"""
Module energy.supply.coal
Translated using PySD version 3.15.0
"""

@component.add(
    name="Rate 3",
    units="unit/Month",
    comp_type="Auxiliary",
    comp_subtype="Normal",
    depends_on={"stock_2": 1},
)
def rate_3():
    return 0.3 * stock_2() / 10


@component.add(
    name="Stock 3",
    units="unit",
    comp_type="Stateful",
    comp_subtype="Integ",
    depends_on={"_integ_stock_3": 1},
    other_deps={"_integ_stock_3": {"initial": {}, "step": {"rate_3": 1}}},
)
def stock_3():
    return _integ_stock_3()


_integ_stock_3 = Integ(lambda: rate_3(), lambda: 1, "_integ_stock_3")
