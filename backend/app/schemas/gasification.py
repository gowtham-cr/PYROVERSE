import uuid
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

from app.schemas.envelope import QuantityOut


class GasificationIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str = Field(min_length=1, max_length=200)
    feed_run_id: uuid.UUID = Field(description="Saved biomass characterization run used as the feed")
    agent: Literal["air", "oxygen", "steam", "air_steam"]
    temperature_mode: Literal["specified", "adiabatic"] = "specified"
    temperature_c: float | None = Field(default=None, description="Equilibrium temperature, °C (specified mode)")
    equivalence_ratio: float | None = Field(default=None, description="O2 supplied / stoichiometric O2")
    steam_to_biomass: float | None = Field(default=None, description="kg steam per kg dry fuel")
    pressure_kpa: float = Field(default=101.325, gt=0)
    agent_temperature_c: float = Field(default=25.0, description="Air or oxygen inlet temperature, °C")
    steam_temperature_c: float = Field(default=150.0, description="Steam inlet temperature, °C")
    feed_rate_kg_h: float | None = Field(default=None, gt=0)
    feed_rate_basis: Literal["ar", "db"] = "ar"
    ash_cp_kj_kg_k: float | None = Field(default=None, gt=0, lt=10, description="Mean ash heat capacity (optional)")


class BalanceOut(BaseModel):
    mass_in_kg_per_kg: float
    mass_out_kg_per_kg: float
    mass_residual_kg_per_kg: float
    element_residual: float
    post_check_kj: float


class GasificationOut(BaseModel):
    model_id: str
    model_version: str
    feed_run_id: uuid.UUID
    feed_name: str
    temperature_c: QuantityOut
    composition_wet: dict[str, QuantityOut]
    composition_dry: dict[str, QuantityOut]
    composition_dry_n2_free: dict[str, QuantityOut]
    gas_yield_dry_nm3_per_kg: QuantityOut
    gas_lhv_mj_nm3: QuantityOut
    gas_hhv_mj_nm3: QuantityOut
    carbon_conversion: QuantityOut
    char_kg_per_kg: QuantityOut
    cold_gas_efficiency_lhv: QuantityOut | None
    cold_gas_efficiency_hhv: QuantityOut | None
    heat_duty_mj_per_kg: QuantityOut | None
    heat_duty_kw: QuantityOut | None
    flows: dict[str, QuantityOut]
    balance: BalanceOut
    stoichiometric_o2_mol_per_kg: float
    sweep: dict[str, list[float]]
    feed_heating_value_method: str | None
    temperature_limits_c: tuple[float, float]
    warnings: list[str]
    assumptions: list[str]
    missing: list[str]
    references: dict[str, str]
