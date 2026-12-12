"""Pydantic schemas for the central M0–M8 automated workflow orchestrator."""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, Field

ModuleExecutionStatus = Literal[
    "pending",
    "running",
    "completed",
    "warning",
    "blocked",
    "failed",
    "not_applicable",
]

WorkflowStatus = Literal["queued", "running", "completed", "completed_with_warnings", "failed"]


class WorkflowConfigIn(BaseModel):
    """Optional engineering operating conditions for the automated M0–M8 pipeline."""

    allow_hhv_estimation: bool = Field(
        default=True,
        description="Apply Channiwala & Parikh (2002) correlation when HHV is missing and ultimate C/H are present",
    )
    skip_duplicates: bool = Field(default=True)
    feed_rate_kg_h: float = Field(default=100.0, gt=0, le=1_000_000)

    # M2 Pyrolysis defaults (Thurner–Mann–Beck fitted 325–385 °C, valid 300–450 °C)
    pyrolysis_t0_c: float = Field(default=25.0, ge=0, le=200)
    pyrolysis_tf_c: float = Field(default=375.0, ge=300, le=450)
    pyrolysis_heating_rate_k_min: float = Field(default=10.0, gt=0, le=1000)
    pyrolysis_hold_min: float = Field(default=30.0, ge=0, le=600)

    # M4 Gasification defaults (0-D equilibrium, 600–1200 °C)
    gasification_agent: Literal["air", "oxygen", "steam", "air_steam"] = Field(default="air")
    gasification_temperature_c: float = Field(default=850.0, ge=600, le=1200)
    gasification_equivalence_ratio: float = Field(default=0.28, gt=0.05, le=1.0)
    gasification_steam_to_biomass: float = Field(default=0.5, gt=0.0, le=5.0)
    gasification_pressure_kpa: float = Field(default=101.325, ge=50, le=3000)

    # M8 NSGA-II Optimization settings (runs only on eligible feedstocks with ultimate + HHV)
    run_optimization: bool = Field(default=True)
    optimization_agent: Literal["air", "oxygen"] = Field(default="air")
    optimization_pop_size: int = Field(default=12, ge=12, le=100)
    optimization_n_gen: int = Field(default=3, ge=1, le=50)
    max_simulation_feedstocks: int = Field(
        default=25,
        ge=1,
        le=100,
        description="Maximum feedstocks to run full M2–M6 process simulations on (all valid rows still run M1 + M7)",
    )
    max_optimization_feedstocks: int = Field(
        default=1,
        ge=1,
        le=5,
        description="Maximum eligible feedstocks to run M8 NSGA-II optimization on",
    )


class WorkflowCreateIn(BaseModel):
    """Upload a biomass CSV/Excel dataset and trigger the automated M0–M8 pipeline."""

    name: str | None = Field(default=None, max_length=200)
    filename: str = Field(min_length=1, max_length=260)
    content_base64: str = Field(description="Base64-encoded .csv, .xlsx, or .xls file bytes")
    sheet_name: str | None = Field(default=None, max_length=120)
    column_mapping: dict[str, str | None] | None = Field(default=None)
    default_proximate_basis: Literal["ar", "db"] | None = Field(default=None)
    default_ultimate_basis: Literal["db", "daf"] | None = Field(default=None)
    default_hhv_basis: Literal["db", "ar", "daf"] | None = Field(default=None)
    config: WorkflowConfigIn = Field(default_factory=WorkflowConfigIn)


class WorkflowRetryIn(BaseModel):
    """Retry failed/blocked or selected modules of a workflow."""

    modules: list[str] | None = Field(
        default=None,
        description=(
            "Optional list of module codes (e.g. ['M4', 'M8']) to retry; "
            "omit to retry failed/incomplete modules"
        ),
    )
    config: WorkflowConfigIn | None = Field(default=None, description="Optional updated operating config for the retry")


class ModuleStatusOut(BaseModel):
    module: str
    label: str
    status: ModuleExecutionStatus
    message: str
    run_ids: list[str] = Field(default_factory=list)
    elapsed_s: float | None = None
    error: str | None = None


class WorkflowSummaryOut(BaseModel):
    id: uuid.UUID
    name: str
    filename: str
    file_format: str
    file_sha256: str
    sheet_name: str | None = None
    status: WorkflowStatus
    current_stage: str
    progress: float
    job_id: uuid.UUID | None = None
    accepted_feedstocks: int = 0
    total_rows: int = 0
    module_statuses: list[ModuleStatusOut] = Field(default_factory=list)
    code_version: str
    created_at: datetime
    started_at: datetime | None = None
    finished_at: datetime | None = None


class WorkflowOut(WorkflowSummaryOut):
    config: dict[str, Any] = Field(default_factory=dict)
    dataset_summary: dict[str, Any] = Field(default_factory=dict)
    results: dict[str, Any] = Field(default_factory=dict)
    error: dict[str, Any] | None = None
