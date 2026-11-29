"""Gasification (M4): 0-D thermodynamic-equilibrium model.

Specification: docs/methodology/gasification-equilibrium.md.
"""

from pyroverse_sim.gasification.equilibrium import (
    T_MAX_C,
    T_MIN_C,
    GasifierInput,
    GasifierResult,
    simulate,
)

__all__ = ["T_MAX_C", "T_MIN_C", "GasifierInput", "GasifierResult", "simulate"]
