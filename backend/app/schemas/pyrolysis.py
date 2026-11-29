import uuid
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

from app.schemas.envelope import QuantityOut

GasSpecies = Literal["CO", "CO2", "CH4", "H2", "C2H4", "C2H6", "C3H8"]


class TemperatureProgrammeIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    t0_c: float = Field(default=25.0, ge=0, description="Initial temperature, °C")
    tf_c: float = Field(description="Final (hold) temperature, °C")
    heating_rate_k_min: float = Field(gt=0, description="Linear heating rate, K/min")
    hold_min: float = Field(ge=0, description="Hold time at the final temperature, min")


class ProductDataIn(BaseModel):
    """Measured product properties (optional). Missing values leave parts of the energy balance incomplete."""

    model_config = ConfigDict(extra="forbid")

    gas_composition_mol_pct: dict[GasSpecies, float] | None = Field(
        default=None, description="Dry, N2-free non-condensable gas composition, mol%"
    )
    char_hhv_mj_kg: float | None = Field(default=None, gt=0, lt=60, description="Gross HHV of ash-free char, MJ/kg")
    tar_hhv_mj_kg: float | None = Field(default=None, gt=0, lt=60, description="Gross HHV of the condensate, MJ/kg")
    solid_cp_kj_kg_k: float | None = Field(default=None, gt=0, lt=10, description="Mean c_p of the solid residue")
    tar_enthalpy_rise_mj_kg: float | None = Field(
        default=None,
        ge=-5,
        le=10,
        description="Condensate: liquid at 25 °C to vapour at the reactor temperature, MJ/kg",
    )


class PyrolysisIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str = Field(min_length=1, max_length=200)
    feed_run_id: uuid.UUID = Field(description="Saved biomass characterization run used as the feed")
    programme: TemperatureProgrammeIn
    feed_rate_kg_h: float = Field(gt=0, description="Feed rate, kg/h on feed_rate_basis")
    feed_rate_basis: Literal["ar", "db"] = "ar"
    pressure_kpa: float = Field(default=101.325, gt=0)
    particle_size_mm: float | None = Field(default=None, gt=0)
    products: ProductDataIn = Field(default_factory=ProductDataIn)


class ReactionOut(BaseModel):
    product: str
    a_printed: float
    a_unit_printed: str
    a_per_s: float
    e_kj_mol: float
    e_ci90_kj_mol: float


class KineticSetOut(BaseModel):
    id: str
    version: str
    label: str
    citation: str
    location: str
    material: str
    fitted_range_c: tuple[float, float]
    investigated_range_c: tuple[float, float]
    kinetic_control_below_c: float
    reactions: list[ReactionOut]


class SeriesOut(BaseModel):
    t_min: list[float]
    temperature_c: list[float]
    wood: list[float]
    gas: list[float]
    tar: list[float]
    char: list[float]


class EnergyOut(BaseModel):
    drying_kw: QuantityOut | None
    reaction_25c_kw: QuantityOut | None
    reaction_25c_mj_per_kg_converted: QuantityOut | None
    sensible_kw: QuantityOut | None
    total_kw: QuantityOut | None
    gas_hhv_mj_kg: QuantityOut | None
    missing: list[str]


class PyrolysisOut(BaseModel):
    model_id: str
    model_version: str
    feed_run_id: uuid.UUID
    feed_name: str
    series: SeriesOut
    yields_daf: dict[str, QuantityOut]
    flows_kg_h: dict[str, QuantityOut]
    mass_balance_residual_kg_h: float
    energy: EnergyOut
    conversion_outside_fitted: float
    kinetics: KineticSetOut
    feed_heating_value_method: str | None
    warnings: list[str]
    assumptions: list[str]
    references: dict[str, str]
