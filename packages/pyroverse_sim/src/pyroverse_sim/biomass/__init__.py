"""Biomass characterization.

* ``characterization``: definitional calculations (basis conversion, oxygen
  by difference, atomic ratios, empirical formula).
* ``heating_value``: measured HHV (preferred), the optional Channiwala–Parikh
  estimate (explicit user choice, labelled as an estimate) and the LHV
  (MSD docs/methodology/biomass-heating-value.md).
"""

from pyroverse_sim.biomass.characterization import (
    METHOD_REFERENCES,
    BiomassSample,
    CharacterizationError,
    CharacterizationResult,
    characterize,
)
from pyroverse_sim.biomass.heating_value import HeatingValueInput, HeatingValueResult, heating_value

__all__ = [
    "METHOD_REFERENCES",
    "BiomassSample",
    "CharacterizationError",
    "CharacterizationResult",
    "HeatingValueInput",
    "HeatingValueResult",
    "characterize",
    "heating_value",
]
