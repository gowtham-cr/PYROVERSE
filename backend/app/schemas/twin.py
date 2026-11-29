"""Digital Twin v1 (M6) response bodies: stored, recomputed simulation state for playback (no physics)."""

import uuid

from pydantic import BaseModel, Field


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


class TwinOut(BaseModel):
    model_id: str
    model_version: str
    run_id: uuid.UUID
    run_kind: str
    run_name: str
    route: str
    description: str
    feed_name: str
    run_code_version: str | None
    code_version: str
    basis_note: str | None
    reproduced: bool
    checks_passed: bool
    units: list[TwinUnit]
    streams: list[TwinStream]
    timeline: TwinTimeline | None
    timeline_note: str | None
    temperature_scale_c: tuple[float, float]
    representation: list[RepresentationNote]
    warnings: list[str]
    assumptions: list[str]
