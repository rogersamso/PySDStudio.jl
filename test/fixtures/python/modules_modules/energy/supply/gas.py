"""
Module energy.supply.gas
Translated using PySD version 3.15.0
"""

@component.add(
    name="Rate 4",
    units="unit/Month",
    comp_type="Auxiliary",
    comp_subtype="Normal",
    depends_on={"stock_3": 1},
)
def rate_4():
    return 0.4 * stock_3() / 10


@component.add(
    name="Stock 4",
    units="unit",
    comp_type="Stateful",
    comp_subtype="Integ",
    depends_on={"_integ_stock_4": 1},
    other_deps={"_integ_stock_4": {"initial": {}, "step": {"rate_4": 1}}},
)
def stock_4():
    return _integ_stock_4()


_integ_stock_4 = Integ(lambda: rate_4(), lambda: 1, "_integ_stock_4")
