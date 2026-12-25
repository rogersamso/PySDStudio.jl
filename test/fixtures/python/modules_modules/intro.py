"""
Module intro
Translated using PySD version 3.15.0
"""

@component.add(
    name="Rate 6",
    units="unit/Month",
    comp_type="Auxiliary",
    comp_subtype="Normal",
    depends_on={"stock_5": 1},
)
def rate_6():
    return 0.6 * stock_5() / 10


@component.add(
    name="Stock 6",
    units="unit",
    comp_type="Stateful",
    comp_subtype="Integ",
    depends_on={"_integ_stock_6": 1},
    other_deps={"_integ_stock_6": {"initial": {}, "step": {"rate_6": 1}}},
)
def stock_6():
    return _integ_stock_6()


_integ_stock_6 = Integ(lambda: rate_6(), lambda: 1, "_integ_stock_6")
