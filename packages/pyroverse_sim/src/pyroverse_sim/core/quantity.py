"""Value-with-provenance type used for every model output.

Every number PYROVERSE reports says what it is (unit, basis) and where it
came from (provenance), so engineering calculations, ML predictions,
experimental data and estimates can never be confused.
"""

from __future__ import annotations

import math
from dataclasses import dataclass, field
from enum import StrEnum


class Provenance(StrEnum):
    """Origin of a reported value."""

    ENGINEERING_CALCULATION = "engineering_calculation"
    """Result of a documented physical model (balances, equilibrium, kinetics)."""

    ML_PREDICTION = "ml_prediction"
    """Output of a trained machine-learning model."""

    HYBRID = "hybrid"
    """Physics model output corrected by a trained ML model."""

    EXPERIMENTAL = "experimental"
    """Measured value taken from a cited source."""

    USER_INPUT = "user_input"
    """Value entered or imported by the user."""

    ESTIMATED_CORRELATION = "estimated_correlation"
    """Value estimated with a published empirical correlation, on user request."""


@dataclass(frozen=True, slots=True)
class Quantity:
    """A scalar value with unit, provenance and context.

    Attributes:
        value: Numeric value in ``unit``.
        unit: Unit string (SI internally, e.g. "K", "kg/s", "MJ/kg").
        provenance: Where the value came from.
        basis: Composition basis where relevant (e.g. "dry", "as_received",
            "daf", "dry_N2_free"). ``None`` when not applicable.
        source: Reference id, model id or dataset id the value traces to.
        assumptions: Assumptions behind this value.
        warnings: Validity or quality warnings (e.g. outside validated range).
    """

    value: float
    unit: str
    provenance: Provenance
    basis: str | None = None
    source: str | None = None
    assumptions: tuple[str, ...] = field(default_factory=tuple)
    warnings: tuple[str, ...] = field(default_factory=tuple)

    def __post_init__(self) -> None:
        if not isinstance(self.value, (int, float)) or isinstance(self.value, bool):
            raise TypeError(f"value must be a real number, got {type(self.value).__name__}")
        if not math.isfinite(self.value):
            raise ValueError("value must be finite; report missing data as None, not NaN/inf")
        if not self.unit:
            raise ValueError("unit is required (use '1' for dimensionless values)")
        if not isinstance(self.provenance, Provenance):
            raise TypeError("provenance must be a Provenance member")
