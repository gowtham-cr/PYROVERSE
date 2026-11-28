"""API representation of a reported value (mirrors pyroverse_sim.Quantity)."""

from pydantic import BaseModel, ConfigDict, Field

from pyroverse_sim import Provenance, Quantity


class QuantityOut(BaseModel):
    """Every number the API returns uses this shape."""

    model_config = ConfigDict(frozen=True)

    value: float
    unit: str
    provenance: Provenance
    basis: str | None = None
    source: str | None = None
    assumptions: list[str] = Field(default_factory=list)
    warnings: list[str] = Field(default_factory=list)

    @classmethod
    def from_quantity(cls, q: Quantity) -> "QuantityOut":
        return cls(
            value=q.value,
            unit=q.unit,
            provenance=q.provenance,
            basis=q.basis,
            source=q.source,
            assumptions=list(q.assumptions),
            warnings=list(q.warnings),
        )
