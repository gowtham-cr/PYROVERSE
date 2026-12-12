"""Engineering calculation engine (M5) request and response bodies."""

import uuid
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field


class AuditIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    run_id: uuid.UUID = Field(description="Saved pyrolysis, gasification or flowsheet run to audit")


class ElementRowOut(BaseModel):
    element: str
    in_kg_h: float
    out_kg_h: float
    residual: float


class ImpliedOut(BaseModel):
    side: Literal["outlet", "inlet"]
    components: dict[str, float]
    flows_kg_h: dict[str, float]
    negative: list[str]


class AdjustmentOut(BaseModel):
    label: str
    kw: float


class UnitBalanceOut(BaseModel):
    id: str
    name: str
    inlets: list[str]
    outlets: list[str]
    heat_kw: float | None
    heat_note: str | None
    adjustments: list[AdjustmentOut]
    mass_in_kg_h: float
    mass_out_kg_h: float
    closure_kg_h: float | None
    mass_residual: float
    elements: list[ElementRowOut] | None
    element_residual: float | None
    element_note: str | None
    implied: ImpliedOut | None
    energy_in_kw: float | None
    energy_out_kw: float | None
    energy_residual: float | None
    energy_note: str | None
    passed: bool


class GasPropertiesOut(BaseModel):
    y_wet: dict[str, float]
    y_dry: dict[str, float]
    nm3_h_wet: float
    nm3_h_dry: float
    hhv_mj_nm3_dry: float | None
    lhv_mj_nm3_dry: float | None
    dew_point_c: float | None
    dew_point_note: str | None
    molar_mass_g_mol: float


class ComponentOut(BaseModel):
    name: str
    kind: str
    method: str | None
    mass_kg_h: float
    composition_known: bool
    provenance: dict[str, str]


class EngineStreamOut(BaseModel):
    id: str
    name: str
    source: str
    target: str
    phase: str
    temperature_c: float
    pressure_kpa: float | None
    mass_kg_h: float
    components: list[ComponentOut]
    elements_kg_h: dict[str, float]
    unresolved_kg_h: dict[str, float]
    closure_kg_h: float
    energy_kw: float | None
    chemical_kw: float | None
    sensible_kw: float | None
    energy_missing: list[str]
    excluded: list[str]
    reported_energy_kw: float | None
    cross_check: float | None = Field(description="|engine − reported| / E_ref")
    cross_check_agrees: bool
    gas: GasPropertiesOut | None
    operable: bool
    operable_note: str | None


class ReproductionOut(BaseModel):
    quantity: str
    stored: float | None
    recomputed: float | None
    difference: float | None
    passed: bool


class AuditOut(BaseModel):
    model_id: str
    model_version: str
    run_id: uuid.UUID
    run_kind: str
    run_name: str
    run_code_version: str | None
    code_version: str
    feed_name: str
    route: str
    basis_note: str | None
    streams: list[EngineStreamOut]
    units: list[UnitBalanceOut]
    overall: UnitBalanceOut
    reference_energy_kw: float | None
    reproduction: list[ReproductionOut]
    reproduced: bool
    checks_passed: bool
    consistent: bool
    notes: dict[str, list[str]]
    model_warnings: list[str]
    tolerances: dict[str, float]
    assumptions: list[str]


class StreamRef(BaseModel):
    model_config = ConfigDict(extra="forbid")

    run_id: uuid.UUID
    stream_id: str = Field(min_length=1, max_length=40)


class OperationIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    operation: Literal["mix", "heat"] = Field(description="mix: 2-6 gas streams; heat: heat or cool one gas stream")
    sources: list[StreamRef] = Field(min_length=1, max_length=6)
    outlet_temperature_c: float | None = Field(
        default=None, description="Outlet temperature, °C; required for heat; for mix, empty means adiabatic"
    )
    outlet_pressure_kpa: float | None = Field(default=None, gt=0, description="Default: the lowest inlet pressure")


class MethodDifferenceOut(BaseModel):
    stream: str
    method: str
    reported_kw: float
    nasa_kw: float
    difference_kw: float


class OperationOut(BaseModel):
    model_id: str
    model_version: str
    operation: str
    label: str
    inlets: list[EngineStreamOut]
    outlet: EngineStreamOut
    heat_kw: float
    balance: UnitBalanceOut
    method_differences: list[MethodDifferenceOut]
    reference_energy_kw: float
    checks_passed: bool
    warnings: list[str]
    tolerances: dict[str, float]
    assumptions: list[str]


class AnomalyIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    run_id: uuid.UUID = Field(description="Saved M1, M2, M3 or M4 run to inspect with physics-based anomaly rules")


class AnomalyFindingOut(BaseModel):
    code: str
    severity: Literal["info", "warning", "anomaly"]
    category: Literal["closure", "thermodynamics", "composition", "validity", "reproduction"]
    message: str
    metric_value: float | None = None
    threshold: str | None = None


class AnomalyCheckOut(BaseModel):
    model_id: str
    model_version: str
    provenance: Literal["engineering_calculation"]
    run_id: uuid.UUID
    run_kind: str
    run_name: str
    status: Literal["normal", "warning", "anomaly"]
    checks_evaluated: int
    findings: list[AnomalyFindingOut]
    note: str
