"""Multi-objective optimization (M8) API schemas (MSD docs/methodology/optimization.md §12–§15)."""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field

from pyroverse_opt.problems import DEFAULT_BOUNDS
from pyroverse_opt.search import (
    DEFAULT_N_GEN,
    DEFAULT_POP_SIZE,
    DEFAULT_REPEATS,
    DEFAULT_SEED,
    GEN_MAX,
    GEN_MIN,
    POP_MAX,
    POP_MIN,
    REPEATS_MAX,
    REPEATS_MIN,
)


class BoundsIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    temperature_c: tuple[float, float] = Field(
        default=DEFAULT_BOUNDS["temperature_c"],
        description="Gasifier equilibrium temperature search bounds (°C), within 600–1200 °C",
    )
    equivalence_ratio: tuple[float, float] = Field(
        default=DEFAULT_BOUNDS["equivalence_ratio"],
        description="Equivalence ratio search bounds, within 0.01–0.99",
    )


class ConstraintsIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    min_carbon_conversion: float | None = Field(default=None, description="C-G1: X_C,min (0 < X_C,min <= 1)")
    max_heat_mj_per_kg: float | None = Field(
        default=None, description="C-G2: Q_max (MJ/kg dry fuel; >= 0 while Q+ is an objective)"
    )
    min_heat_mj_per_kg: float | None = Field(default=None, description="C-G2 (lower): Q_min (MJ/kg dry fuel)")
    min_gas_lhv_mj_nm3: float | None = Field(default=None, description="C-G3: LHV_min (MJ/Nm3 dry gas)")


class AlgorithmIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    pop_size: int = Field(default=DEFAULT_POP_SIZE, ge=POP_MIN, le=POP_MAX)
    n_gen: int = Field(default=DEFAULT_N_GEN, ge=GEN_MIN, le=GEN_MAX)
    seed: int = Field(default=DEFAULT_SEED, ge=0, le=2**31 - 1)
    repeats: int = Field(default=DEFAULT_REPEATS, ge=REPEATS_MIN, le=REPEATS_MAX)
    max_evaluations: int | None = Field(default=None, ge=POP_MIN)
    time_budget_s: float | None = Field(default=None, gt=0)
    grid_check_side: int | None = Field(
        default=None,
        ge=0,
        le=121,
        description="Points per axis for the 2D grid check (None = derived from reserve; 0 = disabled)",
    )


class StudyCreateIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str = Field(min_length=1, max_length=200)
    study_type: Literal["G1"] = "G1"
    feed_run_id: uuid.UUID = Field(
        description="Saved M1 biomass characterization run (must have ultimate analysis & HHV)"
    )
    agent: Literal["air", "oxygen"] = "air"
    ash_cp_kj_kg_k: float | None = Field(default=None, gt=0)
    bounds: BoundsIn = Field(default_factory=BoundsIn)
    constraints: ConstraintsIn = Field(default_factory=ConstraintsIn)
    algorithm: AlgorithmIn = Field(default_factory=AlgorithmIn)


class SaveCandidateRunIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str | None = Field(default=None, min_length=1, max_length=200)


class StudySummaryOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    name: str
    study_type: str
    status: str
    feed_run_id: uuid.UUID
    hhv_provenance: str
    job_id: uuid.UUID | None
    cancel_requested: bool
    n_evaluations: int
    n_feasible: int
    n_refused: int
    n_failed: int
    termination_reason: str | None
    created_at: datetime
    started_at: datetime | None
    finished_at: datetime | None


class StudyOut(StudySummaryOut):
    config: dict[str, Any]
    algorithm: dict[str, Any]
    model_versions: dict[str, Any]
    code_version: str
    pymoo_version: str
    last_progress_at: datetime | None
    hypervolume_history: dict[str, Any] | None
    summary: dict[str, Any] | None
    error: dict[str, Any] | None


class StudyCreateOut(BaseModel):
    study: StudyOut
    job_id: uuid.UUID


class CandidateOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    study_id: uuid.UUID
    ordinal: int
    batch: int
    source: str
    variables: dict[str, Any]
    objectives: dict[str, Any] | None
    reported: dict[str, Any] | None
    constraints: dict[str, Any] | None
    outcome: str
    failure: dict[str, Any] | None
    rank: int | None
    on_front: bool
    flags: list[str] | None
    verified: bool | None
    verification: dict[str, Any] | None
    run_id: uuid.UUID | None
    created_at: datetime


class CandidatePageOut(BaseModel):
    items: list[CandidateOut]
    total: int
    limit: int
    offset: int


class OptimizeCatalogOut(BaseModel):
    study_types: list[dict[str, Any]]
    agents: list[dict[str, Any]]
    fixed_inputs: dict[str, Any]
    variables: list[dict[str, Any]]
    objectives: list[dict[str, Any]]
    constraints: list[dict[str, Any]]
    algorithm: dict[str, Any]
    budget: dict[str, Any]
    scan_feeds: list[str]
    notes: list[str]
