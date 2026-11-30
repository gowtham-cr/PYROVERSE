"""AI models (M7): dataset registry, model cards and ML predictions. Every prediction is provenance ml_prediction."""

import uuid
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator


class CompilationOut(BaseModel):
    id: str
    citation: str
    doi: str


class DatasetOut(BaseModel):
    id: str
    title: str
    authors: str | None = None
    year: int | None = None
    repository: str
    doi: str | None = None
    url: str
    licence: str
    companion_article: str | None = None
    data_origin: str
    status: Literal["used", "deferred", "insufficient", "excluded"]
    use: str
    compilations: list[CompilationOut] = []
    traceability: str | None = None


class CurationOut(BaseModel):
    dataset: str
    source_sha256: str
    rows_read: int
    rows_kept: int
    groups: int
    by_source: dict[str, dict[str, int]]
    exclusions_by_reason: dict[str, int]


class DatasetsOut(BaseModel):
    datasets: list[DatasetOut]
    curation: CurationOut


class TaskOut(BaseModel):
    id: str
    task: str
    targets: str
    status: Literal["trained", "pending"]
    model_id: str | None
    note: str


class MetricsOut(BaseModel):
    n: int
    mae: float
    rmse: float
    r2: float


class ValidationOut(BaseModel):
    folds: list[MetricsOut]
    mae_mean: float
    mae_sd: float
    rmse_mean: float
    r2_mean: float


class LocoOut(MetricsOut):
    held_out_source: str
    n_train: int


class IntervalOut(BaseModel):
    method: str
    level: float
    half_width_mj_kg: float
    test_coverage: float


class DomainOut(BaseModel):
    ranges_wt_pct: dict[str, tuple[float, float]]
    nn_distance_threshold: float
    test_in_domain_fraction: float


class ModelCardOut(BaseModel):
    model_id: str
    model_version: str
    task: str
    dataset: str
    dataset_sha256: str
    n_rows: int
    n_groups: int
    split: dict[str, str | int]
    selected: str
    selection_rule: str
    validation: dict[str, ValidationOut]
    test: dict[str, MetricsOut]
    reference_channiwala_parikh_test: MetricsOut
    leave_one_compilation_out: list[LocoOut]
    interval: IntervalOut
    domain: DomainOut
    provenance: str


class TestPointOut(BaseModel):
    name: str
    source: str
    measured: float
    predicted: float


class ModelsOut(BaseModel):
    state: Literal["training", "ready", "failed"]
    detail: str | None = None
    tasks: list[TaskOut]
    card: ModelCardOut | None = None
    test_points: list[TestPointOut] = []


class HhvPredictIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    feed_run_id: uuid.UUID | None = Field(
        default=None, description="Saved biomass run (its dry-basis ultimate analysis)"
    )
    carbon: float | None = Field(default=None, ge=0, le=100, description="wt% dry basis")
    hydrogen: float | None = Field(default=None, ge=0, le=100)
    oxygen: float | None = Field(default=None, ge=0, le=100)
    nitrogen: float | None = Field(default=None, ge=0, le=100)
    sulfur: float | None = Field(default=None, ge=0, le=100)

    @model_validator(mode="after")
    def _one_source(self):
        comp = [self.carbon, self.hydrogen, self.oxygen, self.nitrogen, self.sulfur]
        if self.feed_run_id is None and any(v is None for v in comp):
            missing = [
                n
                for n, v in zip(("carbon", "hydrogen", "oxygen", "nitrogen", "sulfur"), comp, strict=True)
                if v is None
            ]
            raise ValueError(f"give feed_run_id or all of C, H, O, N, S (missing: {', '.join(missing)})")
        return self


class HhvPredictOut(BaseModel):
    model_id: str
    model_version: str
    provenance: Literal["ml_prediction"]
    hhv_mj_kg: float = Field(description="Predicted HHV, MJ/kg dry basis (ML)")
    lower_mj_kg: float
    upper_mj_kg: float
    level: float
    in_domain: bool
    domain_notes: list[str]
    nn_distance: float
    reference_cp_mj_kg: float = Field(description="Channiwala & Parikh (2002) on the same input (engineering estimate)")
    inputs_wt_pct_db: dict[str, float]
    source: str
    measured_hhv_mj_kg_db: float | None = Field(description="Measured HHV entered in M1, for comparison only")
    warnings: list[str]
