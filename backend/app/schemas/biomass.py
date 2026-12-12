from typing import Any, Literal

from pydantic import BaseModel, Field

from app.schemas.envelope import QuantityOut
from app.schemas.job import JobOut

Pct = float


class BiomassSampleIn(BaseModel):
    """Composition as entered. Omitted fields mean "not reported"; nothing is estimated."""

    name: str = Field(min_length=1, max_length=200)
    proximate_basis: Literal["ar", "db"]
    moisture_ar: Pct | None = Field(default=None, ge=0, lt=100, description="Moisture, wt% as-received")
    volatile_matter: Pct = Field(ge=0, le=100, description="wt% on proximate_basis")
    fixed_carbon: Pct | None = Field(default=None, ge=0, le=100, description="wt%; omitted = by difference")
    ash: Pct = Field(ge=0, le=100, description="wt% on proximate_basis")
    ultimate_basis: Literal["db", "daf"] | None = None
    carbon: Pct | None = Field(default=None, ge=0, le=100)
    hydrogen: Pct | None = Field(default=None, ge=0, le=100)
    nitrogen: Pct | None = Field(default=None, ge=0, le=100)
    sulfur: Pct | None = Field(default=None, ge=0, le=100)
    oxygen: Pct | None = Field(default=None, ge=0, le=100, description="wt%; omitted = by difference")
    closure_tolerance: float = Field(default=0.5, gt=0, le=5, description="Allowed |sum - 100| in wt%")

    # Additional properties: stored with the run, not used in calculations yet.
    particle_size_mm: float | None = Field(default=None, gt=0, description="mm")
    bulk_density_kg_m3: float | None = Field(default=None, gt=0, description="kg/m3")
    feed_rate_kg_h: float | None = Field(default=None, gt=0, description="kg/h")
    hhv_measured_mj_kg: float | None = Field(
        default=None, gt=0, lt=60, description="Measured gross calorific value (HHV), MJ/kg on hhv_basis"
    )
    hhv_basis: Literal["db", "ar", "daf"] = Field(default="db", description="Basis of hhv_measured_mj_kg")
    hhv_condition: Literal["constant_volume", "constant_pressure", "not_stated"] = Field(
        default="not_stated", description="Measurement condition; not_stated is treated as constant volume (bomb)"
    )
    hhv_source: str | None = Field(default=None, max_length=300, description="Laboratory, standard or publication")
    hhv_estimate_method: Literal["none", "channiwala_parikh_2002"] = Field(
        default="none", description="Opt-in HHV estimate by correlation; the result is labelled as an estimate"
    )
    feedstock_type: str | None = Field(default=None, max_length=100, description="Feedstock category label")
    feedstock_id: str | None = Field(
        default=None, max_length=100, description="Feedstock library record the inputs were loaded from, if any"
    )
    data_source: str | None = Field(default=None, max_length=500, description="Citation or lab record")


class ClosureCheckOut(BaseModel):
    name: str
    total: float
    tolerance: float
    passed: bool


class HeatingValueOut(BaseModel):
    """Heating values (MJ/kg) by basis. Provenance says whether each number is measured, calculated or estimated."""

    method: Literal["measured", "channiwala_parikh_2002"] | None
    hhv_constant_volume: dict[str, QuantityOut]
    hhv_constant_pressure: dict[str, QuantityOut]
    lhv_constant_pressure: dict[str, QuantityOut]
    estimate_comparison: QuantityOut | None
    published_error: str | None
    models: dict[str, str]
    warnings: list[str]
    notes: list[str]
    assumptions: list[str]
    references: dict[str, str]


class CharacterizationOut(BaseModel):
    model_id: str
    model_version: str
    proximate: dict[str, dict[str, QuantityOut]]
    ultimate: dict[str, dict[str, QuantityOut]]
    atomic_ratios: dict[str, QuantityOut]
    empirical_formula: str | None
    checks: list[ClosureCheckOut]
    warnings: list[str]
    assumptions: list[str]
    references: dict[str, str]
    heating_value: HeatingValueOut | None = None


class BiomassImportPreviewIn(BaseModel):
    """CSV, .xlsx or .xls file uploaded to detect columns, data types and preview rows."""

    filename: str = Field(min_length=1, max_length=260)
    content_base64: str = Field(description="Base64-encoded CSV, .xlsx or .xls file bytes")
    sheet_name: str | None = Field(
        default=None, max_length=120, description="Optional Excel sheet name (defaults to first sheet)"
    )


class DetectedColumnOut(BaseModel):
    index: int
    name: str
    detected_type: Literal["number", "text", "mixed", "empty"]
    non_empty_count: int
    missing_count: int
    sample_values: list[str]
    suggested_field: str | None = None
    match_confidence: Literal["high", "medium", "none"] = "none"
    match_reason: str | None = None
    detected_unit: str | None = None
    detected_basis: str | None = None


class ImportTargetFieldOut(BaseModel):
    key: str
    label: str
    kind: Literal["text", "number", "choice"]
    required: bool = False
    unit: str | None = None
    options: list[str] = Field(default_factory=list)
    help: str


class ImportSheetOut(BaseModel):
    """What became of one worksheet: main table, appended to it, or not combined (with the reason)."""

    name: str
    role: Literal["primary", "continuation", "not_combined", "not_selected"]
    rows_read: int = 0
    blank_rows: int = 0
    header_rows: int = 0
    data_rows: int = 0
    reason: str | None = None


class ImportAccountingOut(BaseModel):
    """Every row of the uploaded file accounted for: read, blank, header, data; and the repairs made to the header."""

    sheets: list[ImportSheetOut] = Field(default_factory=list)
    rows_read: int = 0
    blank_rows_skipped: int = 0
    header_rows: int = 0
    title_rows: list[str] = Field(default_factory=list)
    data_rows: int = 0
    header_notes: list[str] = Field(default_factory=list)
    accepted_rows: int | None = None
    rejected_rows: int | None = None
    invalid_rows: int | None = None
    duplicate_rows: int | None = None
    reconciled: bool | None = Field(
        default=None, description="accepted + rejected + invalid + duplicate rows equal the data rows read (parse only)"
    )


class BiomassImportPreviewRowOut(BaseModel):
    line: int
    sheet_name: str | None = None
    cells: list[str]


class BiomassImportPreviewOut(BaseModel):
    filename: str
    format: Literal["csv", "xlsx", "xls"]
    file_size_bytes: int
    file_sha256: str = ""
    sheet_name: str | None = None
    available_sheets: list[str] = Field(default_factory=list)
    header_row_line: int = 1
    total_rows: int
    columns: list[DetectedColumnOut]
    preview_rows: list[BiomassImportPreviewRowOut]
    target_fields: list[ImportTargetFieldOut]
    detected_proximate_basis: Literal["ar", "db"] | None = None
    detected_ultimate_basis: Literal["db", "daf"] | None = None
    detected_hhv_basis: Literal["db", "ar", "daf"] | None = None
    detected_hhv_unit: str | None = None
    detected_composition_unit: str | None = None
    detected_properties: list[str] = Field(default_factory=list)
    missing_optional_properties: list[str] = Field(default_factory=list)
    missing_required_fields: list[str] = Field(default_factory=list)
    missing_required_guidance: list[str] = Field(default_factory=list)
    auto_mapping_complete: bool = False
    dataset_kind_hint: Literal["biomass_feedstock", "syngas_timeseries", "unknown"] = "biomass_feedstock"
    accounting: ImportAccountingOut | None = None


class ValidationIssueOut(BaseModel):
    """Structured validation finding classified into critical, warning, or info."""

    severity: Literal["critical", "warning", "info"]
    code: str
    field: str | None = None
    message: str
    affected_modules: list[str] = Field(default_factory=list)
    estimation_available: str | None = None


class ModuleEligibilityOut(BaseModel):
    """Explains whether a downstream module (M1–M8) can run for a given feedstock row."""

    module: str
    status: Literal["applicable", "warning", "blocked", "not_applicable"]
    reason: str
    missing_properties: list[str] = Field(default_factory=list)
    estimation_available: str | None = None


class BiomassImportParseIn(BaseModel):
    """CSV, .xlsx or .xls dataset uploaded for validation before batch import."""

    filename: str = Field(min_length=1, max_length=260)
    content_base64: str = Field(description="Base64-encoded CSV, .xlsx or .xls file bytes")
    sheet_name: str | None = Field(
        default=None, max_length=120, description="Optional Excel sheet name (defaults to first sheet)"
    )
    column_mapping: dict[str, str | None] | None = Field(
        default=None,
        description="Optional mapping from uploaded column header to PYROVERSE field key (None = ignore column)",
    )
    analysis_mode: Literal["auto", "proximate_only", "proximate_and_ultimate"] = Field(
        default="auto",
        description="Validation scope: auto (validate provided analyses), proximate_only, or proximate_and_ultimate",
    )
    default_proximate_basis: Literal["ar", "db"] | None = Field(
        default=None, description="Fallback proximate basis when the uploaded file has no proximate_basis column"
    )
    default_ultimate_basis: Literal["db", "daf"] | None = Field(
        default=None, description="Fallback ultimate basis when the uploaded file has no ultimate_basis column"
    )
    default_hhv_basis: Literal["db", "ar", "daf"] | None = Field(
        default=None, description="Fallback HHV basis when the uploaded file has no hhv_basis column"
    )
    composition_unit: str = Field(
        default="wt%",
        description="Unit of composition columns (must be 'wt%'; unsupported units are rejected)",
    )
    hhv_unit: str = Field(
        default="MJ/kg",
        description="Unit of HHV column ('MJ/kg' or 'kJ/kg', which is converted to MJ/kg with provenance)",
    )
    skip_duplicates: bool = Field(
        default=True, description="Flag duplicate rows within the uploaded file instead of importing duplicates"
    )
    record_provenance: bool = Field(
        default=True, description="Attach source filename, upload date, basis and units to each row's data_source"
    )
    allow_hhv_estimation: bool = Field(
        default=False,
        description="Opt-in: estimate missing HHV via Channiwala & Parikh (2002) when ultimate analysis is present",
    )
    auto_detect_header_units: bool = Field(
        default=True,
        description="Automatically convert recognized metric units declared in column headers with provenance",
    )
    check_db_duplicates: bool = Field(
        default=False,
        description="Flag rows that match existing saved biomass runs in the database (informational warning)",
    )


class BiomassImportRowOut(BaseModel):
    line: int
    sheet_name: str | None = None
    name: str
    status: Literal["accepted", "rejected", "invalid", "duplicate"]
    sample: BiomassSampleIn | None = None
    errors: dict[str, str] = Field(default_factory=dict)
    warnings: list[str] = Field(default_factory=list)
    issues: list[ValidationIssueOut] = Field(default_factory=list)
    unit_conversions: list[str] = Field(default_factory=list)
    estimated_fields: list[str] = Field(default_factory=list)
    module_eligibility: list[ModuleEligibilityOut] = Field(default_factory=list)
    detail: str
    hhv_label: str
    duplicate_of_line: int | None = None
    duplicate_of_sheet: str | None = None
    duplicate_run_id: str | None = None
    characterization: CharacterizationOut | None = None


class BiomassImportParseOut(BaseModel):
    filename: str
    format: Literal["csv", "xlsx", "xls"]
    file_size_bytes: int = 0
    file_sha256: str = ""
    sheet_name: str | None = None
    available_sheets: list[str] = Field(default_factory=list)
    rows: list[BiomassImportRowOut]
    total_rows_processed: int = 0
    batches_processed: int = 1
    batch_size: int = 500
    failed_batches: int = 0
    batch_failures: list[dict[str, Any]] = Field(default_factory=list)
    rows_truncated: bool = False
    accepted_count: int
    rejected_count: int
    invalid_count: int
    duplicate_count: int = 0
    critical_count: int = 0
    warning_count: int = 0
    info_count: int = 0
    file_issues: list[ValidationIssueOut] = Field(default_factory=list)
    detected_properties: list[str] = Field(default_factory=list)
    missing_optional_properties: list[str] = Field(default_factory=list)
    provenance_summary: str | None = None
    accounting: ImportAccountingOut | None = None


class BiomassImportAutoIn(BaseModel):
    """One-shot automatic reading, column/unit/basis detection, and 3-tier validation for CSV/Excel datasets."""

    filename: str = Field(min_length=1, max_length=260)
    content_base64: str = Field(description="Base64-encoded CSV, .xlsx or .xls file bytes")
    sheet_name: str | None = Field(default=None, max_length=120)
    column_mapping: dict[str, str | None] | None = Field(default=None)
    default_proximate_basis: Literal["ar", "db"] | None = Field(default=None)
    default_ultimate_basis: Literal["db", "daf"] | None = Field(default=None)
    default_hhv_basis: Literal["db", "ar", "daf"] | None = Field(default=None)
    allow_hhv_estimation: bool = Field(default=True)
    skip_duplicates: bool = Field(default=True)


class BiomassImportAutoOut(BaseModel):
    preview: BiomassImportPreviewOut
    parsed: BiomassImportParseOut | None = None
    needs_manual_mapping: bool = False
    missing_required_fields: list[str] = Field(default_factory=list)
    missing_required_guidance: list[str] = Field(default_factory=list)
    dataset_kind: Literal["feedstock_table", "syngas_timeseries"] | None = Field(
        default=None,
        description=(
            "syngas_timeseries when no feedstock columns were found and the headers are those of a measured plant "
            "time series (time, gas species, flows, temperatures). Such a file can be registered as a workflow and "
            "checked; the biomass modules need a feedstock analysis."
        ),
    )


class BiomassImportBatchOut(BaseModel):
    """Multi-batch queued import summary (safe 500-row chunks preserving full dataset accounting)."""

    filename: str
    format: Literal["csv", "xlsx", "xls"]
    file_sha256: str = ""
    total_input_rows: int
    processed_rows: int
    accepted_rows: int
    rejected_rows: int
    invalid_rows: int
    duplicate_rows: int
    batch_size: int
    parse_batches: int
    import_batches: int
    failed_batches: int
    batch_failures: list[dict[str, Any]] = Field(default_factory=list)
    jobs: list[JobOut] = Field(default_factory=list)
    provenance_summary: str | None = None
