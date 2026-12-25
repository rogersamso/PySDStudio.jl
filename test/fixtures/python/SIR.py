"""
Python model 'SIR.py'
Translated using PySD
"""

from pathlib import Path
import numpy as np

from pysd.py_backend.statefuls import Integ
from pysd import Component

__pysd_version__ = "3.15.0"

__data = {"scope": None, "time": lambda: 0}

_root = Path(__file__).parent


component = Component()

#######################################################################
#                          CONTROL VARIABLES                          #
#######################################################################

_control_vars = {
    "initial_time": lambda: 0,
    "final_time": lambda: 100,
    "time_step": lambda: 0.03125,
    "saveper": lambda: time_step(),
}


def _init_outer_references(data):
    for key in data:
        __data[key] = data[key]


@component.add(name="Time")
def time():
    """
    Current time of the model.
    """
    return __data["time"]()


@component.add(
    name="FINAL TIME", units="Day", comp_type="Constant", comp_subtype="Normal"
)
def final_time():
    """
    The final time for the simulation.
    """
    return __data["time"].final_time()


@component.add(
    name="INITIAL TIME", units="Day", comp_type="Constant", comp_subtype="Normal"
)
def initial_time():
    """
    The initial time for the simulation.
    """
    return __data["time"].initial_time()


@component.add(
    name="SAVEPER",
    units="Day",
    limits=(0.0, np.nan),
    comp_type="Auxiliary",
    comp_subtype="Normal",
    depends_on={"time_step": 1},
)
def saveper():
    """
    The frequency with which output is stored.
    """
    return __data["time"].saveper()


@component.add(
    name="TIME STEP",
    units="Day",
    limits=(0.0, np.nan),
    comp_type="Constant",
    comp_subtype="Normal",
)
def time_step():
    """
    The time step for the simulation.
    """
    return __data["time"].time_step()


#######################################################################
#                           MODEL VARIABLES                           #
#######################################################################


@component.add(
    name="Contact Infectivity",
    units="Persons/Persons/Day",
    comp_type="Constant",
    comp_subtype="Normal",
)
def contact_infectivity():
    """
    A joint parameter listing both how many people you contact, and how likely you are to give them the disease.
    """
    return 0.3


@component.add(
    name="Duration", units="Days", comp_type="Constant", comp_subtype="Normal"
)
def duration():
    """
    How long are you infectious for?
    """
    return 5


@component.add(
    name="Infectious",
    units="Persons",
    comp_type="Stateful",
    comp_subtype="Integ",
    depends_on={"_integ_infectious": 1},
    other_deps={
        "_integ_infectious": {"initial": {}, "step": {"succumbing": 1, "recovering": 1}}
    },
)
def infectious():
    """
    The population with the disease, manifesting symptoms, and able to transmit it to other people.
    """
    return _integ_infectious()


_integ_infectious = Integ(
    lambda: succumbing() - recovering(), lambda: 5, "_integ_infectious"
)


@component.add(
    name="Recovered",
    units="Persons",
    comp_type="Stateful",
    comp_subtype="Integ",
    depends_on={"_integ_recovered": 1},
    other_deps={"_integ_recovered": {"initial": {}, "step": {"recovering": 1}}},
)
def recovered():
    """
    These people have recovered from the disease. Yay! Nobody dies in this model.
    """
    return _integ_recovered()


_integ_recovered = Integ(lambda: recovering(), lambda: 0, "_integ_recovered")


@component.add(
    name="Recovering",
    units="Persons/Day",
    comp_type="Auxiliary",
    comp_subtype="Normal",
    depends_on={"infectious": 1, "duration": 1},
)
def recovering():
    return infectious() / duration()


@component.add(
    name="Succumbing",
    units="Persons/Day",
    comp_type="Auxiliary",
    comp_subtype="Normal",
    depends_on={
        "susceptible": 1,
        "infectious": 1,
        "total_population": 1,
        "contact_infectivity": 1,
    },
)
def succumbing():
    return susceptible() * infectious() / total_population() * contact_infectivity()


@component.add(
    name="Susceptible",
    units="Persons",
    comp_type="Stateful",
    comp_subtype="Integ",
    depends_on={"_integ_susceptible": 1},
    other_deps={
        "_integ_susceptible": {
            "initial": {"total_population": 1},
            "step": {"succumbing": 1},
        }
    },
)
def susceptible():
    """
    The population that has not yet been infected.
    """
    return _integ_susceptible()


_integ_susceptible = Integ(
    lambda: -succumbing(), lambda: total_population(), "_integ_susceptible"
)


@component.add(
    name="Total Population",
    units="Persons",
    comp_type="Constant",
    comp_subtype="Normal",
)
def total_population():
    """
    This is just a simplification to make it easer to track how many folks there are without having to sum up all the stocks.
    """
    return 1000
