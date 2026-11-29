import uuid
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

from app.schemas.pyrolysis import ProductDataIn, TemperatureProgrammeIn


class GasifierConditionsIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    agent: Literal["air", "oxygen", "steam", "air_steam"]
    temperature_mode: Literal["specified", "adiabatic"] = "specified"
    temperature_c: float | None = None
    equivalence_ratio: float | None = None
    steam_to_biomass: float | None = None
    pressure_kpa: float = Field(default=101.325, gt=0)
    agent_temperature_c: float = 25.0
    steam_temperature_c: float = 150.0
    ash_cp_kj_kg_k: float | None = Field(default=None, gt=0, lt=10)


class CharPropertiesIn(BaseModel):
    """Measured properties of the ash-free char (decision D-FS-1), needed for route C."""

    model_config = ConfigDict(extra="forbid")

    carbon: float = Field(description="wt% daf")
    hydrogen: float = Field(description="wt% daf")
    nitrogen: float = Field(default=0.0, description="wt% daf")
    sulfur: float = Field(default=0.0, description="wt% daf")
    oxygen: float | None = Field(default=None, description="wt% daf; omitted = by difference")
    hhv_mj_kg: float = Field(description="Gross heating value, MJ per kg of ash-free char")


class FlowsheetIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str = Field(min_length=1, max_length=200)
    feed_run_id: uuid.UUID = Field(description="Saved biomass characterization run used as the feed")
    route: Literal["A", "B", "C", "D"]
    feed_rate_kg_h: float = Field(gt=0)
    feed_rate_basis: Literal["ar", "db"] = "ar"
    split_to_gasifier: float | None = Field(default=None, description="Route D: fraction of the feed to the gasifier")
    programme: TemperatureProgrammeIn | None = None
    pyrolysis_pressure_kpa: float = Field(default=101.325, gt=0)
    particle_size_mm: float | None = Field(default=None, gt=0)
    products: ProductDataIn = Field(default_factory=ProductDataIn)
    gasifier: GasifierConditionsIn | None = None
    char: CharPropertiesIn | None = None


class StreamOut(BaseModel):
    id: str
    name: str
    kind: str
    source: str
    target: str
    mass_kg_h: float
    temperature_c: float
    components_kg_h: dict[str, float]
    elements_kg_h: dict[str, float] | None
    energy_kw: float | None
    energy_note: str | None
    provenance: str


class UnitOut(BaseModel):
    id: str
    name: str
    model: str
    inlets: list[str]
    outlets: list[str]
    heat_kw: float | None
    mass_residual: float
    element_residual: float | None
    element_note: str | None
    energy_residual: float | None
    energy_note: str | None
    summary: dict[str, float | str | None]


class SankeyLink(BaseModel):
    source: str
    target: str
    value: float
    stream: str


class SankeyOut(BaseModel):
    nodes: list[str]
    links: list[SankeyLink]


class FlowsheetOut(BaseModel):
    model_id: str
    model_version: str
    feed_run_id: uuid.UUID
    feed_name: str
    route: str
    description: str
    streams: list[StreamOut]
    units: list[UnitOut]
    mass_in_kg_h: float
    mass_out_kg_h: float
    mass_residual: float
    energy_in_kw: float | None
    energy_out_kw: float | None
    heat_total_kw: float | None
    energy_residual: float | None
    energy_missing: list[str]
    sankey_mass: SankeyOut
    sankey_energy: SankeyOut | None
    checks_passed: bool
    tolerances: dict[str, float]
    warnings: list[str]
    assumptions: list[str]
