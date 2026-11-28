"""PYROVERSE physics library.

Pure scientific code: no web framework, database or machine-learning imports
(enforced by tests/verification/test_import_boundary.py).

Subpackages are added milestone by milestone, each after its Model
Specification Document is approved (docs/methodology/).
"""

from pyroverse_sim.core.quantity import Provenance, Quantity

__version__ = "0.0.1"

__all__ = ["Provenance", "Quantity", "__version__"]
