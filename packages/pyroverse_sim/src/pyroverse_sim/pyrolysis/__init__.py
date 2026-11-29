"""Pyrolysis (M2): primary kinetics, gas thermochemistry and the pyrolyzer unit.

Specification: docs/methodology/pyrolysis-unit.md.
"""

from pyroverse_sim.pyrolysis.kinetics import (
    THURNER_MANN_1980,
    KineticSet,
    PyrolysisError,
    TemperatureProgramme,
    integrate,
    isothermal_fractions,
)
from pyroverse_sim.pyrolysis.unit import ProductData, PyrolyzerInput, PyrolyzerResult, simulate

__all__ = [
    "THURNER_MANN_1980",
    "KineticSet",
    "ProductData",
    "PyrolysisError",
    "PyrolyzerInput",
    "PyrolyzerResult",
    "TemperatureProgramme",
    "integrate",
    "isothermal_fractions",
    "simulate",
]
