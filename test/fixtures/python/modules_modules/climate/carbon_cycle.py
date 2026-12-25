"""
Module climate.carbon_cycle
Translated using PySD version 3.15.0
"""

@component.add(
    name="Rate 1", units="unit/Month", comp_type="Constant", comp_subtype="Normal"
)
def rate_1():
    return 0.1


@component.add(
    name="Stock 1",
    units="unit",
    comp_type="Stateful",
    comp_subtype="Integ",
    depends_on={"_integ_stock_1": 1},
    other_deps={"_integ_stock_1": {"initial": {}, "step": {"rate_1": 1}}},
)
def stock_1():
    return _integ_stock_1()


_integ_stock_1 = Integ(lambda: rate_1(), lambda: 1, "_integ_stock_1")
