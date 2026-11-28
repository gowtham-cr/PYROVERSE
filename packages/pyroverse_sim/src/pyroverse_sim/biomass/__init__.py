"""Biomass characterization.

Implemented so far: definitional calculations only (basis conversion,
oxygen by difference, atomic ratios, empirical formula). Empirical
correlations (e.g. HHV) wait for the approved M1 Model Specification.
"""

from pyroverse_sim.biomass.characterization import (
    METHOD_REFERENCES,
    BiomassSample,
    CharacterizationError,
    CharacterizationResult,
    characterize,
)

__all__ = [
    "METHOD_REFERENCES",
    "BiomassSample",
    "CharacterizationError",
    "CharacterizationResult",
    "characterize",
]
