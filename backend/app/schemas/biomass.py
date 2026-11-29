from typing import Literal

from pydantic import BaseModel, Field

from app.schemas.envelope import QuantityOut

Pct = float


class BiomassSampleIn(BaseModel):
    """Composition as entered. Omitted fields mean "not reported"; nothing is estimated."""

    name: str = Field(min_length=1, max_length=200)
    proximate_basis: Literal["ar", "db"]
    moisture_ar: Pct | None = Field(default=None, ge=0, lt=100, description="Moisture, wt% as-received")
    volatile_matter: Pct = Field(ge=0, le=100, description="wt% on proximate_basis")
    fixed_carbon: Pct | None = Field(default=None, ge=0, le=100, description="wt%; omitted = by difference")
    ash: Pct = Field(ge=0, le=100, description="wt% on proximate_basis")
    ultimate_basis: Literal["db", "daf"] | None = None
    carbon: Pct | None = Field(default=None, ge=0, le=100)
    hydrogen: Pct | None = Field(default=None, ge=0, le=100)
    nitrogen: Pct | None = Field(default=None, ge=0, le=100)
    sulfur: Pct | None = Field(default=None, ge=0, le=100)
    oxygen: Pct | None = Field(default=None, ge=0, le=100, description="wt%; omitted = by difference")
    closure_tolerance: float = Field(default=0.5, gt=0, le=5, description="Allowed |sum - 100| in wt%")

    # Additional properties: stored with the run, not used in calculations yet.
    particle_size_mm: float | None = Field(default=None, gt=0, description="mm")
    bulk_density_kg_m3: float | None = Field(default=None, gt=0, description="kg/m3")
    feed_rate_kg_h: float | None = Field(default=None, gt=0, description="kg/h")
    hhv_measured_mj_kg: float | None = Field(default=None, gt=0, lt=60, description="MJ/kg, dry basis, measured")
    feedstock_type: str | None = Field(default=None, max_length=100, description="Feedstock category label")
    feedstock_id: str | None = Field(
        default=None, max_length=100, description="Feedstock library record the inputs were loaded from, if any"
    )
    data_source: str | None = Field(default=None, max_length=500, description="Citation or lab record")


class ClosureCheckOut(BaseModel):
    name: str
    total: float
    tolerance: float
    passed: bool


class CharacterizationOut(BaseModel):
    model_id: str
    model_version: str
    proximate: dict[str, dict[str, QuantityOut]]
    ultimate: dict[str, dict[str, QuantityOut]]
    atomic_ratios: dict[str, QuantityOut]
    empirical_formula: str | None
    checks: list[ClosureCheckOut]
    warnings: list[str]
    assumptions: list[str]
    references: dict[str, str]
