"""Digital Twin (M6) bodies: recomputed simulation state for playback, unsaved what-if states, one-variable
sensitivity sweeps and the G1 objectives of a state. No physics here: every value comes from M1-M5 (and the M8 G1
evaluator), and nothing is measured or live."""

import uuid
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

from app.schemas.flowsheet import FlowsheetIn, SankeyOut


class TwinMetric(BaseModel):
    label: str
    value: float | None = None
    text: str | None = None
    unit: str = ""


class TwinUnit(BaseModel):
    id: str
    name: str
    kind: str = Field(description="splitter, pyrolyzer, separator, transfer or gasifier")
    temperature_c: float | None = Field(description="Outlet temperature (0-D unit drawn uniformly); None if not single")
    temperature_note: str
    heat_kw: float | None
    inlets: list[str]
    outlets: list[str]
    metrics: list[TwinMetric]
    mass_residual: float
    element_residual: float | None
    energy_residual: float | None
    passed: bool
    representation: str


class TwinStream(BaseModel):
    id: str
    name: str
    source: str
    target: str
    kind: str
    mass_kg_h: float
    temperature_c: float
    energy_kw: float | None
    components_kg_h: dict[str, float]


class TwinTimeline(BaseModel):
    unit_id: str
    source: str
    t_min: list[float]
    temperature_c: list[float]
    fractions: dict[str, list[float]] = Field(
        description="Mass fractions of the dry ash-free feed: wood, gas, tar, char"
    )
    consistent: bool = Field(description="Final state equals the flowsheet's pyrolyzer products (relative 1e-9)")
    note: str


class RepresentationNote(BaseModel):
    element: str
    badge: str
    text: str


class TwinTotals(BaseModel):
    """Plant totals of the M3 solution (flowsheet engine)."""

    mass_in_kg_h: float
    mass_out_kg_h: float
    mass_residual: float
    energy_in_kw: float | None
    energy_out_kw: float | None
    heat_total_kw: float | None
    energy_residual: float | None
    energy_missing: list[str]


class TwinStateBase(BaseModel):
    model_id: str
    model_version: str
    route: str
    description: str
    feed_name: str
    code_version: str
    checks_passed: bool
    units: list[TwinUnit]
    streams: list[TwinStream]
    timeline: TwinTimeline | None
    timeline_note: str | None
    temperature_scale_c: tuple[float, float]
    representation: list[RepresentationNote]
    warnings: list[str]
    assumptions: list[str]
    request: FlowsheetIn | None = Field(
        default=None,
        description="The flowsheet request that reproduces this state (an M4 run as route A, an M2 run as route B): "
        "the starting point of a what-if",
    )
    totals: TwinTotals | None = None
    sankey_mass: SankeyOut | None = None
    sankey_energy: SankeyOut | None = None


class TwinOut(TwinStateBase):
    """Recomputed state of a saved run."""

    run_id: uuid.UUID
    run_kind: str
    run_name: str
    run_code_version: str | None
    basis_note: str | None
    reproduced: bool


class TwinWhatIfOut(TwinStateBase):
    """State of an unsaved what-if request: solved by M3 and audited by M5, never stored."""

    source: Literal["what-if"] = "what-if"
    saved: Literal[False] = False
    feed_run_id: uuid.UUID


# ---- Sensitivity (one variable at a time) -----------------------------------------------------------------------

SensitivityVariable = Literal[
    "gasifier.temperature_c",
    "gasifier.equivalence_ratio",
    "gasifier.steam_to_biomass",
    "programme.tf_c",
    "programme.heating_rate_k_min",
    "programme.hold_min",
    "feed_rate_kg_h",
    "split_to_gasifier",
]


class SensitivityIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    request: FlowsheetIn
    variable: SensitivityVariable
    values: list[float] = Field(min_length=2, max_length=25, description="Values of the variable, one solve each")


class SensitivityOutput(BaseModel):
    id: str
    label: str
    unit: str
    unit_id: str | None = Field(description="Unit that computes it; None for plant totals")


class SensitivityPoint(BaseModel):
    value: float
    outcome: Literal["ok", "refused", "failed"]
    detail: str | None = None
    checks_passed: bool | None = None
    outputs: dict[str, float | None] = Field(default_factory=dict)


class SensitivityOut(BaseModel):
    variable: str
    label: str
    unit: str
    base_value: float | None
    model: str
    outputs: list[SensitivityOutput]
    points: list[SensitivityPoint]
    notes: list[str]


# ---- G1 objectives and constraints of one state (M8 evaluator, no search) --------------------------------------


class G1ConstraintsIn(BaseModel):
    """Optional thresholds (MSD optimization.md §5): none has a default (D-OP-29)."""

    model_config = ConfigDict(extra="forbid")

    min_carbon_conversion: float | None = Field(default=None, description="C-G1, fraction (0, 1]")
    max_heat_mj_per_kg: float | None = Field(default=None, description="C-G2, MJ/kg dry fuel, at least 0")
    min_heat_mj_per_kg: float | None = Field(default=None, description="C-G2 lower limit, MJ/kg dry fuel")
    min_gas_lhv_mj_nm3: float | None = Field(default=None, description="C-G3, MJ/Nm³ dry gas")


class G1StateIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    request: FlowsheetIn
    constraints: G1ConstraintsIn = Field(default_factory=G1ConstraintsIn)


class G1Objective(BaseModel):
    id: str
    label: str
    sense: Literal["max", "min"]
    value: float | None
    unit: str
    provenance: str


class G1Constraint(BaseModel):
    id: str
    label: str
    threshold: float
    value: float
    g: float = Field(description="Constraint value; ≤ 0 is satisfied")
    scale: float
    satisfied: bool
    unit: str


class G1StateOut(BaseModel):
    study: str
    agent: str
    temperature_c: float
    equivalence_ratio: float
    outcome: Literal["ok", "infeasible", "refused", "failed"]
    detail: str | None
    within_default_bounds: bool
    default_bounds: dict[str, tuple[float, float]]
    objectives: list[G1Objective]
    constraints: list[G1Constraint]
    cv: float | None = Field(description="Σ max(0, g_j)/s_j of the active constraints; None if not evaluated")
    route_checks_passed: bool | None
    audit_passed: bool | None
    worst_agreement: tuple[str, float] | None
    labels: list[str]
    notes: list[str]
