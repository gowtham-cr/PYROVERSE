"""Gasification (M4): 0-D thermodynamic-equilibrium model.

Specification: docs/methodology/gasification-equilibrium.md.
"""

from pyroverse_sim.gasification.equilibrium import (
    T_MAX_C,
    T_MIN_C,
    Feed,
    FuelEnergy,
    GasifierInput,
    GasifierResult,
    feed_from,
    fuel_energy_from,
    simulate,
    simulate_fuel,
)

__all__ = [
    "T_MAX_C",
    "T_MIN_C",
    "Feed",
    "FuelEnergy",
    "GasifierInput",
    "GasifierResult",
    "feed_from",
    "fuel_energy_from",
    "simulate",
    "simulate_fuel",
]
