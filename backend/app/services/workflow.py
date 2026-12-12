"""Central M0–M8 Automated Workflow Orchestrator.

Executes the full traceable engineering sequence from one uploaded CSV/Excel file:
  UPLOAD -> DATASET READING -> COLUMN DETECTION -> UNIT NORMALIZATION -> VALIDATION
  -> M1 BIOMASS CHARACTERIZATION
  -> M2 PYROLYSIS SIMULATION
  -> M4 GASIFICATION SIMULATION
  -> M3 PROCESS FLOWSHEET
  -> M5 ENGINEERING VALIDATION (Balance Audit + Physics Anomaly Checks)
  -> M7 AI/ML PREDICTIONS (Trained HHV Baselines + Evaluation Cards)
  -> M8 NSGA-II OPTIMIZATION (G1 Multi-Objective + Two-Call Verification)
  -> M6 3D DIGITAL TWIN STATE (From Actual Saved Simulation Runs)
  -> FINAL ENGINEERING REPORT SUMMARY

Preserves scientific integrity: never fabricates missing measurements, never bypasses
validation, never fails the entire workflow when an optional/dependent module is blocked.
"""

from __future__ import annotations

import logging
import time
import uuid
from collections.abc import Callable
from datetime import UTC, datetime
from typing import Any

from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import code_version
from app.db.models import Job, OptimizationCandidate, OptimizationStudy, WorkflowRun
from app.schemas.biomass import BiomassSampleIn
from app.schemas.calc import AnomalyIn, AuditIn
from app.schemas.flowsheet import FlowsheetIn, GasifierConditionsIn
from app.schemas.gasification import GasificationIn
from app.schemas.ml import HhvPredictIn, HhvProximatePredictIn
from app.schemas.optimize import AlgorithmIn, StudyCreateIn
from app.schemas.pyrolysis import PyrolysisIn, TemperatureProgrammeIn
from app.schemas.workflow import (
    ModuleStatusOut,
    WorkflowConfigIn,
    WorkflowCreateIn,
    WorkflowOut,
    WorkflowRetryIn,
    WorkflowSummaryOut,
)
from app.services import ml as ml_service
from app.services import optimize as opt_service
from app.services.biomass_import import (
    BATCH_CHUNK_SIZE,
    MAX_RETURNED_ROWS,
    _accounting,
    auto_prepare_import,
    prepare_timeseries,
    sheet_rows_agree,
)
from app.services.calc import audit_run, check_run_anomalies
from app.services.flowsheet import save_flowsheet_run
from app.services.gasification import save_gasification_run
from app.services.pyrolysis import save_pyrolysis_run
from app.services.runs import save_biomass_run
from app.services.timeseries_profile import build_profile, module_eligibility, summary_columns, summary_issues
from app.services.twin import twin_state
from pyroverse_sim.biomass import CharacterizationError
from pyroverse_sim.calc.properties import CalcError
from pyroverse_sim.pyrolysis import PyrolysisError

log = logging.getLogger("pyroverse.workflow")

MODULE_DEFS: tuple[tuple[str, str], ...] = (
    ("M0", "M0 — Software Foundation & Validation"),
    ("M1", "M1 — Biomass Characterization"),
    ("M2", "M2 — Pyrolysis Simulation"),
    ("M3", "M3 — Process Engineering & Flowsheet"),
    ("M4", "M4 — Gasification Simulation"),
    ("M5", "M5 — Engineering Calculations & Validation"),
    ("M6", "M6 — 3D Digital Twin"),
    ("M7", "M7 — AI/ML Predictions"),
    ("M8", "M8 — NSGA-II Optimization"),
)


def _now() -> datetime:
    return datetime.now(UTC)


def _initial_module_statuses() -> list[dict[str, Any]]:
    return [
        ModuleStatusOut(
            module=code,
            label=label,
            status="pending",
            message="Queued for execution",
        ).model_dump(mode="json")
        for code, label in MODULE_DEFS
    ]


def _set_module_status(
    statuses: list[dict[str, Any]],
    module: str,
    status: str,
    message: str,
    *,
    run_ids: list[str] | None = None,
    elapsed_s: float | None = None,
    error: str | None = None,
) -> None:
    for item in statuses:
        if item["module"] == module:
            item["status"] = status
            item["message"] = message
            if run_ids is not None:
                item["run_ids"] = run_ids
            if elapsed_s is not None:
                item["elapsed_s"] = round(elapsed_s, 3)
            item["error"] = error
            return


def _serialize_summary(wf: WorkflowRun) -> WorkflowSummaryOut:
    ds = wf.dataset_summary or {}
    return WorkflowSummaryOut(
        id=wf.id,
        name=wf.name,
        filename=wf.filename,
        file_format=wf.file_format,
        file_sha256=wf.file_sha256,
        sheet_name=wf.sheet_name,
        status=wf.status,  # type: ignore[arg-type]
        current_stage=wf.current_stage,
        progress=wf.progress,
        job_id=wf.job_id,
        accepted_feedstocks=int(ds.get("accepted_count", 0)),
        total_rows=int(ds.get("total_rows", 0)),
        module_statuses=[ModuleStatusOut(**m) for m in (wf.module_statuses or [])],
        code_version=wf.code_version,
        created_at=wf.created_at,
        started_at=wf.started_at,
        finished_at=wf.finished_at,
    )


def serialize_workflow(wf: WorkflowRun) -> WorkflowOut:
    base = _serialize_summary(wf)
    return WorkflowOut(
        **base.model_dump(),
        config=wf.config or {},
        dataset_summary=wf.dataset_summary or {},
        results=wf.results or {},
        error=wf.error,
    )


def list_workflows(db: Session, *, limit: int = 50, offset: int = 0) -> list[WorkflowSummaryOut]:
    rows = (
        db.execute(select(WorkflowRun).order_by(WorkflowRun.created_at.desc()).limit(min(limit, 200)).offset(offset))
        .scalars()
        .all()
    )
    return [_serialize_summary(r) for r in rows]


def get_workflow(db: Session, workflow_id: uuid.UUID) -> WorkflowOut | None:
    wf = db.get(WorkflowRun, workflow_id)
    if wf is None:
        return None
    return serialize_workflow(wf)


class WorkflowPipelineParams(BaseModel):
    workflow_id: uuid.UUID
    retry_modules: list[str] | None = None


def create_workflow(
    db: Session,
    body: WorkflowCreateIn,
    *,
    enqueue: Callable[[str], None],
) -> WorkflowOut:
    """Read, map, normalize units, validate uploaded CSV/Excel, persist WorkflowRun + Job, and enqueue M0–M8."""
    t0 = time.monotonic()
    try:
        preview, parsed = auto_prepare_import(
            body.filename,
            body.content_base64,
            sheet_name=body.sheet_name,
            column_mapping=body.column_mapping,
            default_proximate_basis=body.default_proximate_basis,
            default_ultimate_basis=body.default_ultimate_basis,
            default_hhv_basis=body.default_hhv_basis,
            allow_hhv_estimation=body.config.allow_hhv_estimation,
            skip_duplicates=body.config.skip_duplicates,
            require_complete=True,
            return_all_rows=True,
            db=db,
        )
    except CharacterizationError as exc:
        # A measured plant time series has no feedstock columns: register and check it instead of refusing it.
        # The page sends every column, unmapped ones as null: a mapping that maps nothing is no mapping.
        no_mapping = not any((body.column_mapping or {}).values())
        if exc.field == "column_mapping" and no_mapping:
            ts = prepare_timeseries(body.filename, body.content_base64, body.sheet_name)
            if ts is not None:
                return _create_timeseries_workflow(db, body, ts, t0)
        raise
    assert parsed is not None

    accepted_rows = [r for r in parsed.rows if r.status == "accepted" and r.sample is not None]
    preview_validation_rows = parsed.rows[:MAX_RETURNED_ROWS]
    wf_name = (body.name or "").strip() or f"Workflow — {body.filename}"

    dataset_summary: dict[str, Any] = {
        "filename": parsed.filename,
        "format": parsed.format,
        "file_size_bytes": parsed.file_size_bytes,
        "file_sha256": parsed.file_sha256,
        "sheet_name": parsed.sheet_name,
        "available_sheets": parsed.available_sheets,
        "total_rows": preview.total_rows,
        "processed_rows": parsed.total_rows_processed,
        "batches_processed": parsed.batches_processed,
        "batch_size": parsed.batch_size,
        "failed_batches": parsed.failed_batches,
        "batch_failures": parsed.batch_failures,
        "accepted_count": parsed.accepted_count,
        "rejected_count": parsed.rejected_count,
        "invalid_count": parsed.invalid_count,
        "duplicate_count": parsed.duplicate_count,
        "critical_count": parsed.critical_count,
        "warning_count": parsed.warning_count,
        "info_count": parsed.info_count,
        "detected_properties": parsed.detected_properties,
        "missing_optional_properties": parsed.missing_optional_properties,
        "detected_bases": {
            "proximate": preview.detected_proximate_basis,
            "ultimate": preview.detected_ultimate_basis,
            "hhv": preview.detected_hhv_basis,
        },
        "detected_units": {
            "composition": preview.detected_composition_unit or "wt%",
            "hhv": preview.detected_hhv_unit or "MJ/kg",
        },
        "columns": [c.model_dump(mode="json") for c in preview.columns],
        "file_issues": [i.model_dump(mode="json") for i in parsed.file_issues],
        "provenance_summary": parsed.provenance_summary,
        "accounting": parsed.accounting.model_dump(mode="json") if parsed.accounting else None,
        "validation_rows": [
            {
                "line": r.line,
                "sheet_name": r.sheet_name,
                "name": r.name,
                "status": r.status,
                "detail": r.detail,
                "hhv_label": r.hhv_label,
                "errors": r.errors,
                "warnings": r.warnings,
                "issues": [i.model_dump(mode="json") for i in r.issues],
                "unit_conversions": r.unit_conversions,
                "estimated_fields": r.estimated_fields,
                "duplicate_of_line": r.duplicate_of_line,
                "duplicate_run_id": r.duplicate_run_id,
                "module_eligibility": [e.model_dump(mode="json") for e in r.module_eligibility],
            }
            for r in preview_validation_rows
        ],
    }

    statuses = _initial_module_statuses()
    m0_elapsed = time.monotonic() - t0
    if not accepted_rows:
        # Still persist workflow cleanly so user sees full structured validation report & issues
        _set_module_status(
            statuses,
            "M0",
            "warning",
            f"Dataset validated: 0 of {preview.total_rows} rows accepted ({parsed.critical_count} critical issue(s)).",
            elapsed_s=m0_elapsed,
        )
        for code, _ in MODULE_DEFS[1:]:
            _set_module_status(
                statuses,
                code,
                "blocked",
                "Blocked: no valid biomass feedstock rows passed dataset validation.",
            )
        wf = WorkflowRun(
            name=wf_name[:200],
            filename=parsed.filename,
            file_format=parsed.format,
            file_sha256=parsed.file_sha256,
            sheet_name=parsed.sheet_name,
            status="completed_with_warnings",
            current_stage="done",
            progress=1.0,
            job_id=None,
            config={
                "operating": body.config.model_dump(mode="json"),
                "accepted_samples": [],
            },
            dataset_summary=dataset_summary,
            module_statuses=statuses,
            results={
                "feedstocks": [],
                "comparison_table": [],
                "ml_model_cards": [],
                "primary_twin_run_id": None,
                "final_summary": {
                    "status": "blocked_by_validation",
                    "headline": "No valid feedstock rows passed validation; fix critical errors and re-upload.",
                    "accepted_feedstocks": 0,
                    "total_rows": preview.total_rows,
                    "critical_issues": parsed.critical_count,
                    "warnings": parsed.warning_count,
                },
            },
            code_version=code_version(),
            started_at=_now(),
            finished_at=_now(),
        )
        db.add(wf)
        db.commit()
        db.refresh(wf)
        return serialize_workflow(wf)

    _set_module_status(
        statuses,
        "M0",
        "completed" if (parsed.rejected_count == 0 and parsed.invalid_count == 0) else "warning",
        (
            f"Validated {parsed.accepted_count}/{preview.total_rows} feedstock row(s) "
            f"({parsed.warning_count} warning(s), {parsed.duplicate_count} duplicate(s))."
        ),
        elapsed_s=m0_elapsed,
    )

    cver = code_version()
    wf_id = uuid.uuid4()
    job = Job(
        kind="workflow_pipeline",
        status="queued",
        progress=0.05,
        message="Dataset validated; queued for M1–M8 execution",
        params={"workflow_id": str(wf_id), "retry_modules": None},
        code_version=cver,
    )
    db.add(job)
    db.flush()

    wf = WorkflowRun(
        id=wf_id,
        name=wf_name[:200],
        filename=parsed.filename,
        file_format=parsed.format,
        file_sha256=parsed.file_sha256,
        sheet_name=parsed.sheet_name,
        status="queued",
        current_stage="M1",
        progress=0.05,
        job_id=job.id,
        config={
            "operating": body.config.model_dump(mode="json"),
            "accepted_samples": [
                {
                    "line": r.line,
                    "name": r.name,
                    "hhv_label": r.hhv_label,
                    "unit_conversions": r.unit_conversions,
                    "estimated_fields": r.estimated_fields,
                    "warnings": r.warnings,
                    "issues": [i.model_dump(mode="json") for i in r.issues],
                    "module_eligibility": [e.model_dump(mode="json") for e in r.module_eligibility],
                    "sample": r.sample.model_dump(mode="json") if r.sample else None,
                }
                for r in accepted_rows
            ],
        },
        dataset_summary=dataset_summary,
        module_statuses=statuses,
        results={},
        code_version=cver,
    )
    db.add(wf)
    db.commit()
    db.refresh(wf)

    try:
        enqueue(str(job.id))
    except Exception as e:
        log.error("workflow queue unavailable", extra={"workflow_id": str(wf.id), "error": type(e).__name__})
        err = {"type": "QueueUnavailable", "message": "Job queue unreachable; workflow was not started."}
        job.status, job.error, job.finished_at = "failed", err, _now()
        wf.status, wf.error, wf.finished_at = "failed", err, _now()
        db.commit()
        raise ConnectionError("The job queue is unavailable.") from e

    return serialize_workflow(wf)


def _create_timeseries_workflow(db: Session, body: WorkflowCreateIn, ts: Any, t0: float) -> WorkflowOut:
    """Persist a measured time series: row accounting, data checks and the exact eligibility of every module.

    Modules that need biomass inputs the file does not contain are blocked with the missing inputs named; none is run
    on invented values and none is marked successful."""
    profile = build_profile(ts.header, ts.body, sheet_label=ts.sheet_label, header_notes=ts.header_notes)
    eligibility = module_eligibility(profile)
    statuses = _initial_module_statuses()
    for item in eligibility:
        elapsed = (time.monotonic() - t0) if item["module"] == "M0" else None
        _set_module_status(statuses, item["module"], item["status"], item["message"], elapsed_s=elapsed)
    accounting = _accounting(ts.roles, len(ts.body), ts.title_rows, ts.header_notes)
    accounting.accepted_rows = profile["rows_complete"]
    accounting.rejected_rows = 0
    accounting.invalid_rows = profile["rows_with_invalid_cells"]
    accounting.duplicate_rows = 0
    accounting.reconciled = (
        accounting.accepted_rows + accounting.invalid_rows == accounting.data_rows and sheet_rows_agree(accounting)
    )
    warnings = [c for c in profile["checks"] if c["severity"] in ("warning", "critical")]
    wf_name = (body.name or "").strip() or f"Workflow — {body.filename}"
    dataset_summary: dict[str, Any] = {
        "dataset_kind": "syngas_timeseries",
        "filename": ts.filename,
        "format": ts.format,
        "file_size_bytes": ts.size_bytes,
        "file_sha256": ts.sha256,
        "sheet_name": ts.sheet_label,
        "available_sheets": ts.available_sheets,
        "total_rows": len(ts.body),
        "processed_rows": len(ts.body),
        "batches_processed": 1,
        "batch_size": BATCH_CHUNK_SIZE,
        "failed_batches": 0,
        "batch_failures": [],
        "accepted_count": 0,
        "rejected_count": 0,
        "invalid_count": profile["rows_with_invalid_cells"],
        "duplicate_count": 0,
        "critical_count": sum(c["severity"] == "critical" for c in profile["checks"]),
        "warning_count": len(warnings),
        "info_count": sum(c["severity"] == "info" for c in profile["checks"]),
        "detected_properties": [],
        "missing_optional_properties": [],
        "detected_bases": {"proximate": None, "ultimate": None, "hhv": None},
        "detected_units": {"composition": "not stated", "hhv": "not stated"},
        "columns": summary_columns(profile),
        "file_issues": summary_issues(profile),
        "provenance_summary": (
            f"Source file: {ts.filename} ({ts.format.upper()}, {ts.size_bytes} bytes, sha256={ts.sha256[:12]}), "
            f"measured plant time series, {len(ts.body)} rows; the uploaded file itself is not stored, "
            "its SHA-256 identifies it."
        ),
        "accounting": accounting.model_dump(mode="json"),
        "validation_rows": [],
    }
    wf = WorkflowRun(
        name=wf_name[:200],
        filename=ts.filename,
        file_format=ts.format,
        file_sha256=ts.sha256,
        sheet_name=ts.sheet_label,
        status="completed_with_warnings",
        current_stage="done",
        progress=1.0,
        job_id=None,
        config={"operating": body.config.model_dump(mode="json"), "accepted_samples": []},
        dataset_summary=dataset_summary,
        module_statuses=statuses,
        results={
            "feedstocks": [],
            "comparison_table": [],
            "ml_model_cards": [],
            "primary_twin_run_id": None,
            "timeseries_profile": profile,
            "final_summary": {
                "status": "timeseries_checked",
                "headline": (
                    f"Measured plant time series: {len(ts.body)} rows registered and checked. No biomass simulation "
                    "was run: the file has no feedstock analysis (M1–M4, M6–M8 blocked, reasons listed)."
                ),
                "accepted_feedstocks": 0,
                "total_rows": len(ts.body),
                "critical_issues": dataset_summary["critical_count"],
                "warnings": dataset_summary["warning_count"],
            },
        },
        code_version=code_version(),
        started_at=_now(),
        finished_at=_now(),
    )
    db.add(wf)
    db.commit()
    db.refresh(wf)
    return serialize_workflow(wf)


def retry_workflow(
    db: Session,
    workflow_id: uuid.UUID,
    body: WorkflowRetryIn,
    *,
    enqueue: Callable[[str], None],
) -> WorkflowOut:
    """Re-enqueue failed, blocked, or explicitly requested modules of an existing workflow."""
    wf = db.get(WorkflowRun, workflow_id)
    if wf is None:
        raise KeyError("Workflow not found")
    accepted = (wf.config or {}).get("accepted_samples") or []
    if not accepted:
        raise ValueError("Cannot retry a workflow with 0 validated feedstocks; upload a corrected dataset.")

    if body.config is not None:
        new_cfg = dict(wf.config or {})
        new_cfg["operating"] = body.config.model_dump(mode="json")
        wf.config = new_cfg

    retry_mods = [m.upper() for m in body.modules] if body.modules else None
    job = Job(
        kind="workflow_pipeline",
        status="queued",
        progress=0.05,
        message="Retry queued",
        params={"workflow_id": str(wf.id), "retry_modules": retry_mods},
        code_version=code_version(),
    )
    db.add(job)
    db.flush()
    wf.job_id = job.id
    wf.status = "queued"
    wf.error = None
    wf.finished_at = None
    db.commit()
    db.refresh(wf)

    try:
        enqueue(str(job.id))
    except Exception as e:
        err = {"type": "QueueUnavailable", "message": "Job queue unreachable; workflow retry could not start."}
        job.status, job.error, job.finished_at = "failed", err, _now()
        wf.status, wf.error, wf.finished_at = "failed", err, _now()
        db.commit()
        raise ConnectionError("The job queue is unavailable.") from e

    return serialize_workflow(wf)


def _persist_progress(
    session_factory: Callable[[], Session],
    workflow_id: uuid.UUID,
    *,
    stage: str,
    progress: float,
    statuses: list[dict[str, Any]],
    results: dict[str, Any] | None = None,
    status: str | None = None,
) -> None:
    with session_factory() as db:
        wf = db.get(WorkflowRun, workflow_id)
        if wf is None:
            return
        wf.current_stage = stage
        wf.progress = max(0.0, min(1.0, float(progress)))
        wf.module_statuses = list(statuses)
        if results is not None:
            wf.results = dict(results)
        if status is not None:
            wf.status = status
            if status in ("completed", "completed_with_warnings", "failed"):
                wf.finished_at = _now()
        db.commit()


def _qval(d: dict[str, Any] | None) -> float | None:
    if not isinstance(d, dict):
        return None
    v = d.get("value")
    return float(v) if isinstance(v, (int, float)) else None


def _build_gasifier_kwargs(cfg: WorkflowConfigIn) -> dict[str, Any]:
    kw: dict[str, Any] = {
        "agent": cfg.gasification_agent,
        "temperature_mode": "specified",
        "temperature_c": cfg.gasification_temperature_c,
        "pressure_kpa": cfg.gasification_pressure_kpa,
    }
    if cfg.gasification_agent in ("air", "oxygen"):
        kw["equivalence_ratio"] = cfg.gasification_equivalence_ratio
    elif cfg.gasification_agent == "steam":
        kw["steam_to_biomass"] = cfg.gasification_steam_to_biomass
    else:  # air_steam
        kw["equivalence_ratio"] = cfg.gasification_equivalence_ratio
        kw["steam_to_biomass"] = cfg.gasification_steam_to_biomass
    return kw


def _build_final_summary(
    wf_name: str,
    dataset_summary: dict[str, Any],
    statuses: list[dict[str, Any]],
    feedstock_results: list[dict[str, Any]],
    ml_cards: list[dict[str, Any]],
    primary_twin_run_id: str | None,
) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    comparison: list[dict[str, Any]] = []
    best_hhv: tuple[float, str] | None = None
    best_cge: tuple[float, str] | None = None
    all_closures_ok = True
    total_anomalies = 0
    total_warnings = 0
    optimal_conditions: list[dict[str, Any]] = []

    for fs in feedstock_results:
        m1 = fs.get("m1") or {}
        m2 = fs.get("m2") or {}
        m3 = fs.get("m3") or {}
        m4 = fs.get("m4") or {}
        m5 = fs.get("m5") or {}
        m7 = fs.get("m7") or {}
        m8 = fs.get("m8") or {}

        char = m1.get("characterization") or {}
        prox_db = (char.get("proximate") or {}).get("db") or {}
        prox_ar = (char.get("proximate") or {}).get("ar") or {}
        ult_db = (char.get("ultimate") or {}).get("db") or {}
        hv = char.get("heating_value") or {}
        hhv_db = _qval((hv.get("hhv_constant_volume") or {}).get("db"))
        lhv_ar = _qval((hv.get("lhv_constant_pressure") or {}).get("ar")) or _qval(
            (hv.get("lhv_constant_pressure") or {}).get("db")
        )

        if hhv_db is not None and (best_hhv is None or hhv_db > best_hhv[0]):
            best_hhv = (hhv_db, fs["name"])

        cge_lhv = _qval(m4.get("cold_gas_efficiency_lhv"))
        if cge_lhv is not None and (best_cge is None or cge_lhv > best_cge[0]):
            best_cge = (cge_lhv, fs["name"])

        if m5.get("status") in ("failed", "warning") or m5.get("all_closures_passed") is False:
            if m5.get("all_closures_passed") is False:
                all_closures_ok = False
        for a in m5.get("anomalies") or []:
            for f in a.get("findings") or []:
                if f.get("severity") == "anomaly":
                    total_anomalies += 1
                elif f.get("severity") == "warning":
                    total_warnings += 1

        rec_opt = m8.get("recommended_candidate")
        if rec_opt:
            optimal_conditions.append(
                {
                    "feedstock": fs["name"],
                    "study_id": m8.get("study_id"),
                    "agent": m8.get("agent"),
                    "temperature_c": rec_opt.get("temperature_c"),
                    "equivalence_ratio": rec_opt.get("equivalence_ratio"),
                    "cge_pct": round(100.0 * float(rec_opt["cge"]), 2) if rec_opt.get("cge") is not None else None,
                    "q_plus_mj_kg": rec_opt.get("q_plus"),
                    "verified": rec_opt.get("verified"),
                }
            )

        yields_daf = m2.get("yields_daf") or {}
        comp_dry = m4.get("composition_dry") or {}
        comparison.append(
            {
                "name": fs["name"],
                "feedstock_type": fs.get("feedstock_type") or "—",
                "moisture_ar_wt": _qval(prox_ar.get("moisture")),
                "volatile_matter_db_wt": _qval(prox_db.get("volatile_matter")),
                "fixed_carbon_db_wt": _qval(prox_db.get("fixed_carbon")),
                "ash_db_wt": _qval(prox_db.get("ash")),
                "carbon_db_wt": _qval(ult_db.get("carbon")),
                "hydrogen_db_wt": _qval(ult_db.get("hydrogen")),
                "hhv_db_mj_kg": hhv_db,
                "hhv_provenance": ((hv.get("hhv_constant_volume") or {}).get("db") or {}).get("provenance"),
                "lhv_mj_kg": lhv_ar,
                "m2_char_yield_daf": _qval(yields_daf.get("char")),
                "m2_tar_yield_daf": _qval(yields_daf.get("tar")),
                "m2_gas_yield_daf": _qval(yields_daf.get("gas")),
                "m3_route": m3.get("route"),
                "m3_checks_passed": m3.get("checks_passed"),
                "m4_h2_dry_mol_pct": (_qval(comp_dry.get("H2")) * 100.0)
                if _qval(comp_dry.get("H2")) is not None
                else None,
                "m4_co_dry_mol_pct": (_qval(comp_dry.get("CO")) * 100.0)
                if _qval(comp_dry.get("CO")) is not None
                else None,
                "m4_gas_lhv_mj_nm3": _qval(m4.get("gas_lhv_mj_nm3")),
                "m4_gas_yield_nm3_kg": _qval(m4.get("gas_yield_dry_nm3_per_kg")),
                "m4_carbon_conv_pct": (
                    _qval(m4.get("carbon_conversion")) * 100.0
                    if _qval(m4.get("carbon_conversion")) is not None
                    else None
                ),
                "m4_cge_lhv_pct": (cge_lhv * 100.0) if cge_lhv is not None else None,
                "m5_closures_passed": m5.get("all_closures_passed"),
                "m5_anomaly_status": m5.get("anomaly_status"),
                "m7_ml_hhv_ult_mj_kg": (m7.get("hhv_ultimate") or {}).get("hhv_mj_kg"),
                "m7_ml_hhv_prox_mj_kg": (m7.get("hhv_proximate") or {}).get("hhv_mj_kg"),
                "m8_opt_temp_c": rec_opt.get("temperature_c") if rec_opt else None,
                "m8_opt_er": rec_opt.get("equivalence_ratio") if rec_opt else None,
                "m8_opt_cge_pct": (
                    round(100.0 * float(rec_opt["cge"]), 2) if (rec_opt and rec_opt.get("cge") is not None) else None
                ),
            }
        )

    counts = {
        "completed": sum(1 for m in statuses if m["status"] == "completed"),
        "warning": sum(1 for m in statuses if m["status"] == "warning"),
        "blocked": sum(1 for m in statuses if m["status"] == "blocked"),
        "failed": sum(1 for m in statuses if m["status"] == "failed"),
        "not_applicable": sum(1 for m in statuses if m["status"] == "not_applicable"),
    }

    summary = {
        "workflow_name": wf_name,
        "dataset_filename": dataset_summary.get("filename"),
        "file_sha256": dataset_summary.get("file_sha256"),
        "total_rows": dataset_summary.get("total_rows", 0),
        "accepted_feedstocks": len(feedstock_results),
        "module_counts": counts,
        "all_balance_closures_passed": all_closures_ok,
        "anomaly_count": total_anomalies,
        "engineering_warning_count": total_warnings,
        "best_hhv_feedstock": {"name": best_hhv[1], "hhv_db_mj_kg": round(best_hhv[0], 3)} if best_hhv else None,
        "best_cge_feedstock": (
            {"name": best_cge[1], "cge_lhv_pct": round(best_cge[0] * 100.0, 2)} if best_cge else None
        ),
        "optimal_conditions": optimal_conditions,
        "primary_twin_run_id": primary_twin_run_id,
        "ml_models_evaluated": len(ml_cards),
        "provenance_note": (
            "All numerical outputs are computed directly from PYROVERSE verified physics models (M1–M6, M8) "
            "and trained open-data ML baselines (M7). Estimated values and ML predictions are explicitly labelled."
        ),
    }
    return comparison, summary


def run_workflow_pipeline_job(params: BaseModel, ctx: Any) -> dict[str, Any]:
    """RQ worker entrypoint for the central M0–M8 orchestrator."""
    assert isinstance(params, WorkflowPipelineParams)
    wf_id = params.workflow_id
    retry_set = set(params.retry_modules) if params.retry_modules else None

    with ctx.session_factory() as db:
        wf = db.get(WorkflowRun, wf_id)
        if wf is None:
            raise RuntimeError(f"Workflow {wf_id} not found")
        wf.status = "running"
        wf.started_at = wf.started_at or _now()
        db.commit()
        wf_name = wf.name
        cfg = WorkflowConfigIn.model_validate((wf.config or {}).get("operating") or {})
        accepted_entries: list[dict[str, Any]] = list((wf.config or {}).get("accepted_samples") or [])
        dataset_summary = dict(wf.dataset_summary or {})
        statuses = list(wf.module_statuses or _initial_module_statuses())
        existing_results = dict(wf.results or {})

    # Preserve previously completed feedstock entries on partial retry
    existing_by_idx: dict[int, dict[str, Any]] = {
        int(item["index"]): dict(item) for item in (existing_results.get("feedstocks") or []) if "index" in item
    }
    feedstock_results: list[dict[str, Any]] = []
    for i, entry in enumerate(accepted_entries):
        prev = existing_by_idx.get(i, {})
        feedstock_results.append(
            {
                "index": i,
                "line": entry["line"],
                "name": entry["name"],
                "feedstock_type": (entry.get("sample") or {}).get("feedstock_type"),
                "hhv_label": entry.get("hhv_label", "—"),
                "unit_conversions": entry.get("unit_conversions") or [],
                "estimated_fields": entry.get("estimated_fields") or [],
                "warnings": entry.get("warnings") or [],
                "issues": entry.get("issues") or [],
                "module_eligibility": entry.get("module_eligibility") or [],
                "m1": prev.get("m1"),
                "m2": prev.get("m2"),
                "m3": prev.get("m3"),
                "m4": prev.get("m4"),
                "m5": prev.get("m5"),
                "m6": prev.get("m6"),
                "m7": prev.get("m7"),
                "m8": prev.get("m8"),
            }
        )

    def should_run(mod: str, existing_block: dict[str, Any] | None) -> bool:
        if retry_set is not None:
            return mod in retry_set or existing_block is None
        return existing_block is None or existing_block.get("status") in ("failed", "pending", None)

    sim_limit = min(len(feedstock_results), cfg.max_simulation_feedstocks)
    total_fs = len(feedstock_results)

    # ---- STAGE M1: Biomass Characterization (safe 500-row batches) ----
    t_m1 = time.monotonic()
    _set_module_status(statuses, "M1", "running", f"Characterizing {total_fs} feedstock(s)...")
    _persist_progress(ctx.session_factory, wf_id, stage="M1", progress=0.12, statuses=statuses)
    ctx.report(0.12, f"M1: Characterizing {total_fs} feedstock(s)")
    m1_run_ids: list[str] = []
    m1_failed = 0
    m1_batches_ok = 0
    m1_failed_batches = 0
    for b_start in range(0, total_fs, BATCH_CHUNK_SIZE):
        b_end = min(b_start + BATCH_CHUNK_SIZE, total_fs)
        pending_indices = [
            i for i in range(b_start, b_end) if should_run("M1", feedstock_results[i].get("m1"))
        ]
        for i in range(b_start, b_end):
            if i not in pending_indices and feedstock_results[i].get("m1") and feedstock_results[i]["m1"].get("run_id"):
                m1_run_ids.append(feedstock_results[i]["m1"]["run_id"])
        if not pending_indices:
            continue
        batch_had_failure = False
        with ctx.session_factory() as db:
            saved_in_batch: list[tuple[int, Any]] = []
            try:
                for i in pending_indices:
                    sample = BiomassSampleIn.model_validate(accepted_entries[i]["sample"])
                    run = save_biomass_run(db, sample)
                    saved_in_batch.append((i, run))
                db.commit()
                for i, run in saved_in_batch:
                    m1_run_ids.append(str(run.id))
                    feedstock_results[i]["m1"] = {
                        "status": "completed",
                        "run_id": str(run.id),
                        "inputs": run.inputs,
                        "characterization": run.outputs,
                    }
                m1_batches_ok += 1
            except Exception:
                db.rollback()
                batch_had_failure = True
        if batch_had_failure:
            m1_failed_batches += 1
            for i in pending_indices:
                sample = BiomassSampleIn.model_validate(accepted_entries[i]["sample"])
                with ctx.session_factory() as db:
                    try:
                        run = save_biomass_run(db, sample)
                        db.commit()
                        m1_run_ids.append(str(run.id))
                        feedstock_results[i]["m1"] = {
                            "status": "completed",
                            "run_id": str(run.id),
                            "inputs": run.inputs,
                            "characterization": run.outputs,
                        }
                    except Exception as exc:
                        db.rollback()
                        m1_failed += 1
                        feedstock_results[i]["m1"] = {"status": "failed", "error": str(exc)}
    _set_module_status(
        statuses,
        "M1",
        "completed" if m1_failed == 0 else ("warning" if m1_run_ids else "failed"),
        f"Characterized and persisted {len(m1_run_ids)}/{total_fs} feedstock(s) in "
        f"{max(1, m1_batches_ok + m1_failed_batches)} batch(es) ({m1_failed_batches} failed batch).",
        run_ids=m1_run_ids,
        elapsed_s=time.monotonic() - t_m1,
    )

    # ---- STAGE M2: Pyrolysis Simulation ----
    t_m2 = time.monotonic()
    _set_module_status(statuses, "M2", "running", f"Running pyrolysis kinetics on {sim_limit} feedstock(s)...")
    _persist_progress(ctx.session_factory, wf_id, stage="M2", progress=0.25, statuses=statuses)
    ctx.report(0.25, f"M2: Simulating pyrolysis ({sim_limit} feedstock(s))")
    m2_run_ids: list[str] = []
    m2_failed = 0
    for i, fs in enumerate(feedstock_results):
        if i >= sim_limit:
            fs["m2"] = {
                "status": "not_applicable",
                "message": f"Skipped process simulation beyond max_simulation_feedstocks={sim_limit}.",
            }
            continue
        if not should_run("M2", fs.get("m2")):
            if fs["m2"] and fs["m2"].get("run_id"):
                m2_run_ids.append(fs["m2"]["run_id"])
            continue
        m1 = fs.get("m1") or {}
        if m1.get("status") != "completed" or not m1.get("run_id"):
            fs["m2"] = {"status": "blocked", "message": "Blocked: M1 biomass characterization did not complete."}
            continue
        sample = BiomassSampleIn.model_validate(accepted_entries[i]["sample"])
        feed_rate = sample.feed_rate_kg_h or cfg.feed_rate_kg_h
        feed_basis = "ar" if sample.moisture_ar is not None else "db"
        with ctx.session_factory() as db:
            try:
                p_in = PyrolysisIn(
                    name=f"{fs['name']} — Pyrolysis ({cfg.pyrolysis_tf_c:g} °C)"[:200],
                    feed_run_id=uuid.UUID(m1["run_id"]),
                    programme=TemperatureProgrammeIn(
                        t0_c=cfg.pyrolysis_t0_c,
                        tf_c=cfg.pyrolysis_tf_c,
                        heating_rate_k_min=cfg.pyrolysis_heating_rate_k_min,
                        hold_min=cfg.pyrolysis_hold_min,
                    ),
                    feed_rate_kg_h=feed_rate,
                    feed_rate_basis=feed_basis,  # type: ignore[arg-type]
                    particle_size_mm=sample.particle_size_mm,
                )
                run = save_pyrolysis_run(db, p_in)
                db.commit()
                m2_run_ids.append(str(run.id))
                out = dict(run.outputs)
                fs["m2"] = {
                    "status": "completed",
                    "run_id": str(run.id),
                    "message": "Primary pyrolysis kinetics solved and mass balance verified.",
                    "inputs": run.inputs,
                    **out,
                }
            except (PyrolysisError, CharacterizationError, Exception) as exc:
                db.rollback()
                m2_failed += 1
                fs["m2"] = {"status": "failed", "message": str(exc)}
    _set_module_status(
        statuses,
        "M2",
        "completed" if (m2_run_ids and m2_failed == 0) else ("warning" if m2_run_ids else "failed"),
        f"Pyrolysis completed for {len(m2_run_ids)}/{sim_limit} feedstock(s)"
        + (f" ({total_fs - sim_limit} deferred by batch cap)." if total_fs > sim_limit else "."),
        run_ids=m2_run_ids,
        elapsed_s=time.monotonic() - t_m2,
    )

    # ---- STAGE M4: Gasification Simulation ----
    t_m4 = time.monotonic()
    _set_module_status(statuses, "M4", "running", "Running 0-D Gibbs equilibrium gasification...")
    _persist_progress(ctx.session_factory, wf_id, stage="M4", progress=0.40, statuses=statuses)
    ctx.report(0.40, "M4: Simulating gasification equilibrium")
    m4_run_ids: list[str] = []
    m4_blocked = 0
    m4_failed = 0
    m4_warnings = 0
    gas_kw = _build_gasifier_kwargs(cfg)
    for i, fs in enumerate(feedstock_results):
        if i >= sim_limit:
            fs["m4"] = {
                "status": "not_applicable",
                "message": f"Skipped process simulation beyond max_simulation_feedstocks={sim_limit}.",
            }
            continue
        if not should_run("M4", fs.get("m4")):
            if fs["m4"] and fs["m4"].get("run_id"):
                m4_run_ids.append(fs["m4"]["run_id"])
            continue
        m1 = fs.get("m1") or {}
        char = m1.get("characterization") or {}
        if m1.get("status") != "completed" or not m1.get("run_id"):
            m4_blocked += 1
            fs["m4"] = {"status": "blocked", "message": "Blocked: M1 biomass characterization did not complete."}
            continue
        if not char.get("ultimate"):
            m4_blocked += 1
            fs["m4"] = {
                "status": "blocked",
                "message": "Blocked: gasification equilibrium requires ultimate analysis (C, H, ultimate basis).",
            }
            continue
        sample = BiomassSampleIn.model_validate(accepted_entries[i]["sample"])
        feed_rate = sample.feed_rate_kg_h or cfg.feed_rate_kg_h
        feed_basis = "ar" if sample.moisture_ar is not None else "db"
        with ctx.session_factory() as db:
            try:
                g_in = GasificationIn(
                    name=(
                        f"{fs['name']} — {cfg.gasification_agent} gasification "
                        f"({cfg.gasification_temperature_c:g} °C)"
                    )[:200],
                    feed_run_id=uuid.UUID(m1["run_id"]),
                    feed_rate_kg_h=feed_rate,
                    feed_rate_basis=feed_basis,  # type: ignore[arg-type]
                    **gas_kw,
                )
                run = save_gasification_run(db, g_in)
                db.commit()
                m4_run_ids.append(str(run.id))
                out = dict(run.outputs)
                has_cge = out.get("cold_gas_efficiency_lhv") is not None
                if not has_cge:
                    m4_warnings += 1
                fs["m4"] = {
                    "status": "completed" if has_cge else "warning",
                    "run_id": str(run.id),
                    "agent": cfg.gasification_agent,
                    "equivalence_ratio": gas_kw.get("equivalence_ratio"),
                    "steam_to_biomass": gas_kw.get("steam_to_biomass"),
                    "message": (
                        "0-D Gibbs equilibrium solved with full syngas composition and CGE."
                        if has_cge
                        else "Equilibrium syngas solved; CGE unavailable because feedstock HHV was not provided."
                    ),
                    "inputs": run.inputs,
                    **out,
                }
            except (CharacterizationError, Exception) as exc:
                db.rollback()
                m4_failed += 1
                fs["m4"] = {"status": "failed", "message": str(exc)}

    if m4_run_ids and m4_blocked == 0 and m4_failed == 0 and m4_warnings == 0:
        m4_st, m4_msg = "completed", f"Gasification completed for {len(m4_run_ids)}/{sim_limit} feedstock(s)."
    elif m4_run_ids:
        m4_st = "warning"
        m4_msg = (
            f"Gasification completed for {len(m4_run_ids)} feedstock(s); "
            f"{m4_blocked} blocked (missing ultimate), {m4_failed} failed."
        )
    elif m4_blocked > 0 and m4_failed == 0:
        m4_st = "blocked"
        m4_msg = "Blocked: dataset has no ultimate analysis (C, H) required for gasification equilibrium."
    else:
        m4_st = "failed"
        m4_msg = f"Gasification failed for {m4_failed} feedstock(s)."
    _set_module_status(statuses, "M4", m4_st, m4_msg, run_ids=m4_run_ids, elapsed_s=time.monotonic() - t_m4)

    # ---- STAGE M3: Process Engineering & Flowsheet ----
    t_m3 = time.monotonic()
    _set_module_status(statuses, "M3", "running", "Solving integrated process flowsheets...")
    _persist_progress(ctx.session_factory, wf_id, stage="M3", progress=0.52, statuses=statuses)
    ctx.report(0.52, "M3: Solving integrated process flowsheets")
    m3_run_ids: list[str] = []
    m3_failed = 0
    m3_route_b_only = 0
    for i, fs in enumerate(feedstock_results):
        if i >= sim_limit:
            fs["m3"] = {
                "status": "not_applicable",
                "message": f"Skipped process simulation beyond max_simulation_feedstocks={sim_limit}.",
            }
            continue
        if not should_run("M3", fs.get("m3")):
            if fs["m3"] and fs["m3"].get("run_id"):
                m3_run_ids.append(fs["m3"]["run_id"])
            continue
        m1 = fs.get("m1") or {}
        if m1.get("status") != "completed" or not m1.get("run_id"):
            fs["m3"] = {"status": "blocked", "message": "Blocked: M1 biomass characterization did not complete."}
            continue
        sample = BiomassSampleIn.model_validate(accepted_entries[i]["sample"])
        feed_rate = sample.feed_rate_kg_h or cfg.feed_rate_kg_h
        feed_basis = "ar" if sample.moisture_ar is not None else "db"
        can_route_a = (fs.get("m4") or {}).get("status") in ("completed", "warning")
        route: str = "A" if can_route_a else "B"
        if route == "B":
            m3_route_b_only += 1
        with ctx.session_factory() as db:
            try:
                if route == "A":
                    f_in = FlowsheetIn(
                        name=f"{fs['name']} — Flowsheet Route A (Gasification)"[:200],
                        feed_run_id=uuid.UUID(m1["run_id"]),
                        route="A",
                        feed_rate_kg_h=feed_rate,
                        feed_rate_basis=feed_basis,  # type: ignore[arg-type]
                        gasifier=GasifierConditionsIn(**gas_kw),
                    )
                else:
                    f_in = FlowsheetIn(
                        name=f"{fs['name']} — Flowsheet Route B (Pyrolysis)"[:200],
                        feed_run_id=uuid.UUID(m1["run_id"]),
                        route="B",
                        feed_rate_kg_h=feed_rate,
                        feed_rate_basis=feed_basis,  # type: ignore[arg-type]
                        programme=TemperatureProgrammeIn(
                            t0_c=cfg.pyrolysis_t0_c,
                            tf_c=cfg.pyrolysis_tf_c,
                            heating_rate_k_min=cfg.pyrolysis_heating_rate_k_min,
                            hold_min=cfg.pyrolysis_hold_min,
                        ),
                        particle_size_mm=sample.particle_size_mm,
                    )
                run = save_flowsheet_run(db, f_in)
                db.commit()
                m3_run_ids.append(str(run.id))
                out = dict(run.outputs)
                fs["m3"] = {
                    "status": "completed" if out.get("checks_passed") else "warning",
                    "run_id": str(run.id),
                    "message": (
                        f"Route {route} solved with mass and energy balance verification."
                        if out.get("checks_passed")
                        else f"Route {route} solved with balance or missing-property warnings."
                    ),
                    "inputs": run.inputs,
                    **out,
                }
            except Exception as exc:
                db.rollback()
                m3_failed += 1
                fs["m3"] = {"status": "failed", "message": str(exc)}
    _set_module_status(
        statuses,
        "M3",
        "completed"
        if (m3_run_ids and m3_failed == 0 and m3_route_b_only == 0)
        else ("warning" if m3_run_ids else "failed"),
        f"Flowsheets solved for {len(m3_run_ids)}/{sim_limit} feedstock(s)"
        + (
            f" ({m3_route_b_only} used Route B pyrolysis due to missing ultimate analysis)." if m3_route_b_only else "."
        ),
        run_ids=m3_run_ids,
        elapsed_s=time.monotonic() - t_m3,
    )

    # ---- STAGE M5: Engineering Validation (Balance Audits + Physics Anomaly Checks) ----
    t_m5 = time.monotonic()
    _set_module_status(statuses, "M5", "running", "Running balance audits and physics anomaly checks...")
    _persist_progress(ctx.session_factory, wf_id, stage="M5", progress=0.64, statuses=statuses)
    ctx.report(0.64, "M5: Running balance audits and physics anomaly checks")
    m5_ok = 0
    m5_warn = 0
    m5_fail = 0
    for i, fs in enumerate(feedstock_results):
        if i >= sim_limit:
            fs["m5"] = {"status": "not_applicable", "message": "Deferred by batch simulation cap."}
            continue
        if not should_run("M5", fs.get("m5")):
            if (fs.get("m5") or {}).get("status") == "completed":
                m5_ok += 1
            continue
        audits_out: list[dict[str, Any]] = []
        anomalies_out: list[dict[str, Any]] = []
        with ctx.session_factory() as db:
            # Check M1 biomass anomalies
            m1_id = (fs.get("m1") or {}).get("run_id")
            if m1_id:
                try:
                    anomalies_out.append(
                        check_run_anomalies(db, AnomalyIn(run_id=uuid.UUID(m1_id))).model_dump(mode="json")
                    )
                except Exception as exc:
                    anomalies_out.append({"run_id": m1_id, "status": "warning", "error": str(exc), "findings": []})

            # Audit + anomaly check on M3 flowsheet, M4 gasification, M2 pyrolysis
            for mod_key in ("m3", "m4", "m2"):
                rid = (fs.get(mod_key) or {}).get("run_id")
                if not rid:
                    continue
                try:
                    a_out = audit_run(db, AuditIn(run_id=uuid.UUID(rid)))
                    audits_out.append(
                        {
                            "module": mod_key.upper(),
                            "run_id": rid,
                            "run_kind": a_out.run_kind,
                            "route": a_out.route,
                            "checks_passed": a_out.checks_passed,
                            "consistent": a_out.consistent,
                            "reproduced": a_out.reproduced,
                            "overall": a_out.overall.model_dump(mode="json"),
                            "units": [u.model_dump(mode="json") for u in a_out.units],
                            "notes": a_out.notes,
                            "model_warnings": a_out.model_warnings,
                        }
                    )
                    anomalies_out.append(
                        check_run_anomalies(db, AnomalyIn(run_id=uuid.UUID(rid))).model_dump(mode="json")
                    )
                except (CalcError, Exception) as exc:
                    audits_out.append(
                        {"module": mod_key.upper(), "run_id": rid, "checks_passed": False, "error": str(exc)}
                    )

        all_closed = bool(audits_out) and all(a.get("checks_passed") for a in audits_out)
        anom_statuses = [a.get("status", "normal") for a in anomalies_out]
        overall_anom = (
            "anomaly" if "anomaly" in anom_statuses else ("warning" if "warning" in anom_statuses else "normal")
        )
        findings_cnt = sum(len(a.get("findings") or []) for a in anomalies_out)

        if not audits_out:
            m5_fail += 1
            st_m5 = "blocked"
            msg_m5 = "No completed process runs available to audit."
        elif not all_closed or overall_anom == "anomaly":
            m5_warn += 1
            st_m5 = "warning"
            msg_m5 = (
                f"Audited {len(audits_out)} run(s); {findings_cnt} diagnostic finding(s) require engineering review."
            )
        elif overall_anom == "warning":
            m5_warn += 1
            st_m5 = "warning"
            msg_m5 = f"All {len(audits_out)} balance closures passed; {findings_cnt} physics warning(s) noted."
        else:
            m5_ok += 1
            st_m5 = "completed"
            msg_m5 = f"All {len(audits_out)} balance closures passed with no physics anomalies."

        fs["m5"] = {
            "status": st_m5,
            "message": msg_m5,
            "all_closures_passed": all_closed,
            "anomaly_status": overall_anom,
            "findings_count": findings_cnt,
            "audits": audits_out,
            "anomalies": anomalies_out,
        }
    _set_module_status(
        statuses,
        "M5",
        "completed"
        if (m5_ok > 0 and m5_warn == 0 and m5_fail == 0)
        else ("warning" if (m5_ok + m5_warn) > 0 else "failed"),
        f"Audited {m5_ok + m5_warn}/{sim_limit} feedstock(s) ({m5_ok} clean, {m5_warn} with warnings).",
        elapsed_s=time.monotonic() - t_m5,
    )

    # ---- STAGE M7: AI/ML Predictions (Real Trained Baselines) ----
    t_m7 = time.monotonic()
    _set_module_status(statuses, "M7", "running", "Running trained ML HHV baselines & model cards...")
    _persist_progress(ctx.session_factory, wf_id, stage="M7", progress=0.74, statuses=statuses)
    ctx.report(0.74, "M7: Computing ML HHV predictions & evaluation metrics")
    ml_cards: list[dict[str, Any]] = []
    m7_ok = 0
    m7_failed = 0
    try:
        ml_service._wait_for_models()
        for task_id, mod in ml_service.TASKS.items():
            trained = mod.train()
            card = dict(trained.card)
            ml_cards.append(
                {
                    "task_id": task_id,
                    "model_id": card.get("model_id"),
                    "model_version": card.get("model_version"),
                    "dataset": card.get("dataset"),
                    "dataset_sha256": card.get("dataset_sha256"),
                    "selected_algorithm": card.get("selected_algorithm"),
                    "n_rows": card.get("n_rows"),
                    "n_groups": card.get("n_groups"),
                    "test_metrics": card.get("test_metrics"),
                    "conformal_90": card.get("conformal_90"),
                    "limitations": card.get("limitations"),
                }
            )
    except Exception as exc:
        log.warning("ML model card fetch failed", extra={"error": str(exc)})

    for fs in feedstock_results:
        if not should_run("M7", fs.get("m7")):
            if (fs.get("m7") or {}).get("status") in ("completed", "warning"):
                m7_ok += 1
            continue
        m1 = fs.get("m1") or {}
        m1_id = m1.get("run_id")
        if not m1_id:
            fs["m7"] = {"status": "blocked", "message": "Blocked: M1 run unavailable."}
            continue
        ult_pred: dict[str, Any] | None = None
        prox_pred: dict[str, Any] | None = None
        notes: list[str] = []
        with ctx.session_factory() as db:
            try:
                prox_pred = ml_service.predict_hhv_proximate(
                    db, HhvProximatePredictIn(feed_run_id=uuid.UUID(m1_id))
                ).model_dump(mode="json")
            except Exception as exc:
                notes.append(f"Proximate ML unavailable: {exc}")
            if (m1.get("characterization") or {}).get("ultimate"):
                try:
                    ult_pred = ml_service.predict_hhv(db, HhvPredictIn(feed_run_id=uuid.UUID(m1_id))).model_dump(
                        mode="json"
                    )
                except Exception as exc:
                    notes.append(f"Ultimate ML unavailable: {exc}")
            else:
                notes.append("Ultimate HHV ML skipped: feedstock has no ultimate analysis (C, H, O).")

        hv = (m1.get("characterization") or {}).get("heating_value") or {}
        measured_hhv = (
            _qval((hv.get("hhv_constant_volume") or {}).get("db")) if hv.get("method") == "measured" else None
        )
        corr_hhv = (
            _qval((hv.get("hhv_constant_volume") or {}).get("db"))
            if hv.get("method") == "channiwala_parikh_2002"
            else _qval(hv.get("estimate_comparison"))
        )
        if ult_pred or prox_pred:
            m7_ok += 1
            fs["m7"] = {
                "status": "completed" if (ult_pred and prox_pred) else "warning",
                "message": (
                    "Both ultimate and proximate ML HHV predictions computed with 90% conformal intervals."
                    if (ult_pred and prox_pred)
                    else "Proximate ML HHV prediction computed (ultimate ML requires C/H/O)."
                ),
                "hhv_ultimate": ult_pred,
                "hhv_proximate": prox_pred,
                "measured_hhv_db_mj_kg": measured_hhv,
                "correlation_hhv_db_mj_kg": corr_hhv,
                "notes": notes,
                "limitations": (
                    "ML predictions carry provenance 'ml_prediction', never replace measured HHV, "
                "and are not fed into physics models. "
                    "Gasification and pyrolysis ML models remain pending multi-study open experimental data."
                ),
            }
        else:
            m7_failed += 1
            fs["m7"] = {"status": "failed", "message": "; ".join(notes) or "ML prediction failed."}

    _set_module_status(
        statuses,
        "M7",
        "completed" if (m7_ok == total_fs and m7_failed == 0) else ("warning" if m7_ok > 0 else "failed"),
        f"ML HHV predictions computed for {m7_ok}/{total_fs} feedstock(s) "
        f"using {len(ml_cards)} trained baseline model(s).",
        elapsed_s=time.monotonic() - t_m7,
    )

    # ---- STAGE M8: NSGA-II Multi-Objective Optimization ----
    t_m8 = time.monotonic()
    _set_module_status(statuses, "M8", "running", "Running NSGA-II gasification optimization...")
    _persist_progress(ctx.session_factory, wf_id, stage="M8", progress=0.82, statuses=statuses)
    ctx.report(0.82, "M8: Running NSGA-II multi-objective optimization")
    m8_study_ids: list[str] = []
    m8_blocked = 0
    m8_failed = 0
    opt_ran = 0

    if not cfg.run_optimization:
        for fs in feedstock_results:
            fs["m8"] = {"status": "not_applicable", "message": "Optimization disabled in workflow configuration."}
        _set_module_status(
            statuses,
            "M8",
            "not_applicable",
            "Optimization disabled by workflow configuration.",
            elapsed_s=time.monotonic() - t_m8,
        )
    else:
        for fs in feedstock_results:
            if not should_run("M8", fs.get("m8")):
                if (fs.get("m8") or {}).get("study_id"):
                    m8_study_ids.append(fs["m8"]["study_id"])
                    opt_ran += 1
                continue
            m1 = fs.get("m1") or {}
            char = m1.get("characterization") or {}
            hv = char.get("heating_value") or {}
            has_ult = bool(char.get("ultimate"))
            has_hhv = hv.get("method") is not None
            if not has_ult or not has_hhv:
                m8_blocked += 1
                fs["m8"] = {
                    "status": "blocked",
                    "message": (
                        "Blocked: M8 G1 optimization requires ultimate analysis (C, H) and feedstock HHV "
                        "(measured or Channiwala–Parikh estimate)."
                    ),
                }
                continue
            if opt_ran >= cfg.max_optimization_feedstocks:
                fs["m8"] = {
                    "status": "not_applicable",
                    "message": (
                        f"Deferred: optimization cap reached ({cfg.max_optimization_feedstocks} primary feedstock(s)). "
                        "Launch additional studies from Scenario Comparison (/scenarios)."
                    ),
                }
                continue

            opt_ran += 1
            study_id_str: str | None = None
            try:
                with ctx.session_factory() as db:
                    s_in = StudyCreateIn(
                        name=f"{fs['name']} — G1 {cfg.optimization_agent} optimization"[:200],
                        study_type="G1",
                        feed_run_id=uuid.UUID(m1["run_id"]),
                        agent=cfg.optimization_agent,
                        algorithm=AlgorithmIn(
                            pop_size=cfg.optimization_pop_size,
                            n_gen=cfg.optimization_n_gen,
                            repeats=1,
                            grid_check_side=5,
                        ),
                    )
                    study, opt_job_id = opt_service.create_study(
                        db,
                        s_in,
                        enqueue=lambda jid: None,  # execute inline inside this worker below
                    )
                    study_id_str = str(study.id)

                # Execute the real M8 optimization job synchronously within this worker
                from app.jobs.runner import execute_job

                execute_job(str(opt_job_id), session_factory=ctx.session_factory)

                with ctx.session_factory() as db:
                    done_study = db.get(OptimizationStudy, uuid.UUID(study_id_str))
                    cands = (
                        db.execute(
                            select(OptimizationCandidate)
                            .where(OptimizationCandidate.study_id == uuid.UUID(study_id_str))
                            .where(OptimizationCandidate.on_front.is_(True))
                            .order_by(OptimizationCandidate.ordinal.asc())
                        )
                        .scalars()
                        .all()
                    )
                    pareto_rows: list[dict[str, Any]] = []
                    for c in cands:
                        objs = c.objectives or {}
                        rep = c.reported or {}
                        vars_ = c.variables or {}
                        pareto_rows.append(
                            {
                                "candidate_id": str(c.id),
                                "ordinal": c.ordinal,
                                "temperature_c": vars_.get("temperature_c"),
                                "equivalence_ratio": vars_.get("equivalence_ratio"),
                                "cge": (objs.get("cge") or {}).get("value"),
                                "q_plus": (objs.get("q_plus") or {}).get("value"),
                                "gas_lhv_mj_nm3": (rep.get("gas_lhv_mj_nm3") or {}).get("value"),
                                "carbon_conversion": (rep.get("carbon_conversion") or {}).get("value"),
                                "dry_gas_nm3_per_kg": (rep.get("dry_gas_nm3_per_kg") or {}).get("value"),
                                "verified": c.verified,
                                "flags": c.flags or [],
                                "run_id": str(c.run_id) if c.run_id else None,
                            }
                        )
                    # Pick verified candidate with highest CGE among near-autothermal/low Q+ trade-off (balanced knee)
                    verified_rows = [p for p in pareto_rows if p.get("verified") is True and p.get("cge") is not None]
                    pool = verified_rows or [p for p in pareto_rows if p.get("cge") is not None]
                    recommended = None
                    if pool:
                        cge_vals = [float(p["cge"]) for p in pool]
                        q_vals = [float(p["q_plus"] or 0.0) for p in pool]
                        c_min, c_max = min(cge_vals), max(cge_vals)
                        q_min, q_max = min(q_vals), max(q_vals)

                        def _knee_score(
                            p: dict[str, Any],
                            *,
                            _cmin: float = c_min,
                            _cmax: float = c_max,
                            _qmin: float = q_min,
                            _qmax: float = q_max,
                        ) -> float:
                            cn = (float(p["cge"]) - _cmin) / (_cmax - _cmin) if _cmax > _cmin else 1.0
                            qn = (float(p["q_plus"] or 0.0) - _qmin) / (_qmax - _qmin) if _qmax > _qmin else 0.0
                            return cn - 0.5 * qn

                        recommended = max(pool, key=_knee_score)

                    m8_study_ids.append(study_id_str)
                    fs["m8"] = {
                        "status": "completed" if (done_study and done_study.status == "completed") else "warning",
                        "study_id": study_id_str,
                        "agent": cfg.optimization_agent,
                        "message": (
                            f"NSGA-II verified {len(verified_rows)}/{len(pareto_rows)} Pareto-optimal operating points "
                            f"from {done_study.n_evaluations if done_study else 0} evaluations."
                        ),
                        "study_status": done_study.status if done_study else "unknown",
                        "n_evaluations": done_study.n_evaluations if done_study else 0,
                        "n_feasible": done_study.n_feasible if done_study else 0,
                        "n_front": len(pareto_rows),
                        "verified_count": len(verified_rows),
                        "hypervolume_history": (done_study.hypervolume_history if done_study else []) or [],
                        "summary": done_study.summary if done_study else {},
                        "pareto_candidates": pareto_rows,
                        "recommended_candidate": recommended,
                    }
            except Exception as exc:
                m8_failed += 1
                fs["m8"] = {"status": "failed", "study_id": study_id_str, "message": str(exc)}

        if m8_study_ids and m8_failed == 0:
            m8_st = "completed" if m8_blocked == 0 else "warning"
            m8_msg = f"Completed {len(m8_study_ids)} NSGA-II G1 optimization study(ies) with Pareto verification."
        elif m8_blocked > 0 and m8_failed == 0 and not m8_study_ids:
            m8_st = "blocked"
            m8_msg = "Blocked: no feedstock had both ultimate analysis and HHV required for M8 G1 optimization."
        else:
            m8_st = "failed"
            m8_msg = f"Optimization failed ({m8_failed} failure(s))."
        _set_module_status(statuses, "M8", m8_st, m8_msg, run_ids=m8_study_ids, elapsed_s=time.monotonic() - t_m8)

    # ---- STAGE M6: 3D Digital Twin State ----
    t_m6 = time.monotonic()
    _set_module_status(statuses, "M6", "running", "Building 3D Digital Twin states from simulation outputs...")
    _persist_progress(ctx.session_factory, wf_id, stage="M6", progress=0.92, statuses=statuses)
    ctx.report(0.92, "M6: Preparing 3D Digital Twin states")
    m6_run_ids: list[str] = []
    primary_twin_run_id: str | None = None
    for i, fs in enumerate(feedstock_results):
        if i >= sim_limit:
            fs["m6"] = {"status": "not_applicable", "message": "Deferred by batch simulation cap."}
            continue
        # Prefer M3 flowsheet run (contains complete route), then M4 gasification, then M2 pyrolysis
        twin_rid = (
            (fs.get("m3") or {}).get("run_id")
            or (fs.get("m4") or {}).get("run_id")
            or (fs.get("m2") or {}).get("run_id")
        )
        if not twin_rid:
            fs["m6"] = {"status": "blocked", "message": "Blocked: no M2/M3/M4 process run available for 3D Twin."}
            continue
        with ctx.session_factory() as db:
            try:
                tw = twin_state(db, uuid.UUID(twin_rid))
                m6_run_ids.append(twin_rid)
                if primary_twin_run_id is None:
                    primary_twin_run_id = twin_rid
                fs["m6"] = {
                    "status": "completed",
                    "twin_run_id": twin_rid,
                    "run_kind": tw.run_kind,
                    "route": tw.route,
                    "checks_passed": tw.checks_passed,
                    "has_timeline": tw.timeline is not None,
                    "message": f"3D Digital Twin bound to saved {tw.run_kind} run (Route {tw.route}).",
                    "units_summary": [
                        {
                            "id": u.id,
                            "name": u.name,
                            "kind": u.kind,
                            "temperature_c": u.temperature_c,
                            "heat_kw": u.heat_kw,
                            "passed": u.passed,
                        }
                        for u in tw.units
                    ],
                    "totals": tw.totals.model_dump(mode="json"),
                }
            except Exception as exc:
                fs["m6"] = {"status": "failed", "message": str(exc)}
    _set_module_status(
        statuses,
        "M6",
        "completed" if m6_run_ids else "blocked",
        f"3D Digital Twin ready for {len(m6_run_ids)} feedstock simulation run(s).",
        run_ids=m6_run_ids,
        elapsed_s=time.monotonic() - t_m6,
    )

    # ---- FINAL REPORT SUMMARY ----
    comparison, final_summary = _build_final_summary(
        wf_name, dataset_summary, statuses, feedstock_results, ml_cards, primary_twin_run_id
    )
    results_payload = {
        "feedstocks": feedstock_results,
        "comparison_table": comparison,
        "ml_model_cards": ml_cards,
        "primary_twin_run_id": primary_twin_run_id,
        "final_summary": final_summary,
    }

    has_issues = any(m["status"] in ("warning", "blocked", "failed") for m in statuses)
    final_wf_status = "completed_with_warnings" if has_issues else "completed"
    _persist_progress(
        ctx.session_factory,
        wf_id,
        stage="done",
        progress=1.0,
        statuses=statuses,
        results=results_payload,
        status=final_wf_status,
    )
    ctx.report(1.0, f"Workflow finished ({final_wf_status})")
    return {
        "workflow_id": str(wf_id),
        "status": final_wf_status,
        "accepted_feedstocks": len(feedstock_results),
        "primary_twin_run_id": primary_twin_run_id,
    }
