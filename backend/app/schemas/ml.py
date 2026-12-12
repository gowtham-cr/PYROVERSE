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
    curations: list[CurationOut] = Field(description="Curation counts of every dataset in use, one per trained task")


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


class CorrelationReferenceOut(BaseModel):
    id: str
    label: str
    citation: str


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
    reference: CorrelationReferenceOut
    reference_test: MetricsOut = Field(description="The published correlation on the same test rows (not ML)")
    leave_one_compilation_out: list[LocoOut]
    interval: IntervalOut
    domain: DomainOut
    provenance: str


class TestPointOut(BaseModel):
    name: str
    source: str
    measured: float
    predicted: float = Field(description="Selected model (served)")
    reference: float = Field(description="Reference correlation (not ML)")
    in_domain: bool
    covered: bool = Field(description="Measured value inside the served 90 % interval")


class PairedMaeOut(BaseModel):
    a: str
    b: str
    mae_difference: float = Field(description="Test MAE of a minus test MAE of b, MJ/kg")
    ci95: tuple[float, float]
    conclusion: Literal["a lower", "b lower", "not distinguishable"]


class BootstrapOut(BaseModel):
    method: str
    n_groups: int
    ci95: dict[str, dict[str, tuple[float, float]]] = Field(description="Per model: mae, rmse, r2 → 95 % interval")
    paired_mae: list[PairedMaeOut]


class CoverageLevelOut(BaseModel):
    level: float
    half_width_mj_kg: float
    test_coverage: float
    nominal_range: tuple[float, float] = Field(
        description="Central 95 % binomial range of the test coverage if the true coverage equalled the level "
        "(test rows treated as independent; approximate)"
    )


class SubsetOut(BaseModel):
    n: int
    coverage: float | None = None
    mae: float | None = None
    reference_mae: float | None = None
    bias: float | None = Field(default=None, description="Mean of predicted − measured, MJ/kg")
    reference_bias: float | None = None


class LocoCoverageOut(BaseModel):
    held_out_source: str
    n: int
    coverage_at_served_half_width: float


class CoverageOut(BaseModel):
    levels: list[CoverageLevelOut]
    by_source: dict[str, SubsetOut]
    by_domain: dict[str, SubsetOut]
    leave_one_compilation_out: list[LocoCoverageOut]


class LeakExampleOut(BaseModel):
    test_name: str
    test_source: str
    train_name: str
    train_source: str
    max_feature_difference_wt_pct: float
    test_hhv: float
    train_hhv: float


class LeakSensitivityOut(BaseModel):
    n: int
    selected: MetricsOut | None
    reference: MetricsOut | None


class LeakageOut(BaseModel):
    rule: str
    n_test: int
    n_near_identical: int
    examples: list[LeakExampleOut]
    without_near_identical: LeakSensitivityOut


class LabelNoiseOut(BaseModel):
    rule: str
    n_pairs: int
    abs_hhv_difference_median: float | None = None
    abs_hhv_difference_max: float | None = None


class SourceSummaryOut(BaseModel):
    source: str
    n: int
    groups: int
    hhv: tuple[float, float, float] = Field(description="Minimum, median, maximum, MJ/kg")
    ranges_wt_pct: dict[str, tuple[float, float]]


class FeatureCandidateOut(BaseModel):
    base_mae_mean: float
    augmented_mae_mean: float
    augmented_mae_sd: float
    fold_differences: list[float]
    folds_improved: int


class FeatureExperimentOut(BaseModel):
    features_added: list[str]
    data: str
    candidates: dict[str, FeatureCandidateOut]
    adopted: bool
    note: str


class EvaluationOut(BaseModel):
    model_id: str
    model_version: str
    selected: str
    reference: str
    test_bootstrap: BootstrapOut
    coverage: CoverageOut
    leakage: LeakageOut
    label_noise: LabelNoiseOut
    dataset_summary: list[SourceSummaryOut]
    feature_experiment: FeatureExperimentOut | None
    points: list[TestPointOut]


class TrainedModelOut(BaseModel):
    task_id: str
    card: ModelCardOut
    evaluation: EvaluationOut


class ModelsOut(BaseModel):
    state: Literal["training", "ready", "failed"]
    detail: str | None = None
    tasks: list[TaskOut]
    models: list[TrainedModelOut] = []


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
    dataset: str
    dataset_sha256: str
    selected_algorithm: str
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


class HhvProximatePredictIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    feed_run_id: uuid.UUID | None = Field(
        default=None, description="Saved biomass run (its dry-basis proximate analysis)"
    )
    volatile_matter: float | None = Field(default=None, ge=0, le=100, description="wt% dry basis")
    fixed_carbon: float | None = Field(default=None, ge=0, le=100, description="wt% dry basis")
    ash: float | None = Field(default=None, ge=0, le=100, description="wt% dry basis")

    @model_validator(mode="after")
    def _one_source(self):
        comp = {"volatile_matter": self.volatile_matter, "fixed_carbon": self.fixed_carbon, "ash": self.ash}
        if self.feed_run_id is None and any(v is None for v in comp.values()):
            missing = [k for k, v in comp.items() if v is None]
            raise ValueError(
                f"give feed_run_id or all of volatile matter, fixed carbon, ash (missing: {', '.join(missing)})"
            )
        return self


class HhvProximatePredictOut(BaseModel):
    model_id: str
    model_version: str
    dataset: str
    dataset_sha256: str
    selected_algorithm: str
    provenance: Literal["ml_prediction"]
    hhv_mj_kg: float = Field(description="Predicted HHV, MJ/kg dry basis (ML)")
    lower_mj_kg: float
    upper_mj_kg: float
    level: float
    in_domain: bool
    domain_notes: list[str]
    nn_distance: float
    reference_mj_kg: float = Field(description="Parikh, Channiwala & Ghosal (2005) on the same input (not ML)")
    reference_label: str
    inputs_wt_pct_db: dict[str, float]
    source: str
    measured_hhv_mj_kg_db: float | None = Field(description="Measured HHV entered in M1, for comparison only")
    warnings: list[str]
