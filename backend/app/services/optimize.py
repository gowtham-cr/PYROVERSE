"""Multi-objective optimization service and job handler (M8, MSD docs/methodology/optimization.md §12–§14).

Import discipline (D-OP-27, §14.2): this module MUST NOT import ``app.jobs.runner`` or ``app.jobs.registry`` so that
registering ``optimization_study`` in ``app.jobs.registry`` creates no import cycle. Enqueueing is injected by the
API layer through ``get_enqueuer``.
"""

from __future__ import annotations

import logging
import time
import uuid
from collections import Counter
from collections.abc import Callable
from datetime import UTC, datetime, timedelta
from typing import Any

from pydantic import BaseModel
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.config import code_version, get_settings
from app.db.models import Job, OptimizationCandidate, OptimizationStudy, SimulationRun
from app.db.models.optimization import STUDY_TERMINAL
from app.schemas.biomass import BiomassSampleIn
from app.schemas.gasification import GasificationIn
from app.schemas.optimize import (
    CandidateOut,
    CandidatePageOut,
    OptimizeCatalogOut,
    SaveCandidateRunIn,
    StudyCreateIn,
    StudyOut,
)
from app.services.biomass import physics_results
from app.services.feedstocks import differing_fields, get_record
from app.services.gasification import save_gasification_run
from pyroverse_opt import __version__ as OPT_VERSION
from pyroverse_opt.evaluate import FixedInputs, StudyFeed, evaluate
from pyroverse_opt.pareto import (
    HV_REF_MARGIN,
    non_dominated_indices,
    non_dominated_ranks,
    normalized_hypervolume_history,
)
from pyroverse_opt.problems import (
    ABORT_BATCH_SHARE,
    ABORT_TOTAL_SHARE,
    DEFAULT_BOUNDS,
    FIXED_CV,
    MODEL_LIMITS,
    OBJECTIVES,
    SCALES,
    SCANNED_FEEDS,
    Constraints,
    G1Problem,
    StudyError,
    study_labels,
)
from pyroverse_opt.search import (
    DEFAULT_MARGIN_S,
    DEFAULT_N_GEN,
    DEFAULT_POP_SIZE,
    DEFAULT_REPEATS,
    DEFAULT_SEED,
    DEFAULT_T_STUDY_MAX_S,
    DEFAULT_VARIANCE_FACTOR,
    GEN_MAX,
    GEN_MIN,
    N_MAX,
    POP_MAX,
    POP_MIN,
    REPEATS_MAX,
    REPEATS_MIN,
    CandidateRecord,
    SearchConfig,
    derive_time_budget,
    pymoo_defaults,
    run_nsga2,
)
from pyroverse_opt.verify import (
    BOUND_TOL_FRAC,
    CONSTRAINT_TOL_FRAC,
    NEIGHBOUR_DELTA_FRAC,
    verify_pareto,
)
from pyroverse_sim import calc as sim_calc
from pyroverse_sim.biomass import CharacterizationError
from pyroverse_sim.flowsheet import engine as fs_engine
from pyroverse_sim.gasification import equilibrium as geq

log = logging.getLogger("pyroverse.optimize")

#: Lost-worker reconciliation defaults (D-OP-21, §14.7; provisional, no source).
LOST_WORKER_MULTIPLIER = 10.0
LOST_WORKER_FLOOR_S = 300.0


def _now() -> datetime:
    return datetime.now(UTC)


def _as_utc(dt: datetime | None) -> datetime | None:
    if dt is None:
        return None
    return dt if dt.tzinfo is not None else dt.replace(tzinfo=UTC)


class OptimizationStudyParams(BaseModel):
    """Parameters of the ``optimization_study`` job kind (D-OP-27)."""

    study_id: uuid.UUID


def get_catalog() -> OptimizeCatalogOut:
    """Return the M8 v1 optimization catalogue (MSD §12)."""
    settings = get_settings()
    defaults = pymoo_defaults()
    max_budget = derive_time_budget(settings.job_timeout_s, DEFAULT_MARGIN_S)
    return OptimizeCatalogOut(
        study_types=[
            {
                "id": "G1",
                "name": "Gasifier, specified temperature",
                "status": "enabled",
                "model_path": "M4 direct; M3 route A + M5 balance audit cross-check",
                "variables": ["temperature_c", "equivalence_ratio"],
                "note": "Primary v1 study (PD-2): two objectives, air or oxygen, 101.325 kPa, agent at 25 °C.",
            },
            {
                "id": "G2",
                "name": "Gasifier, autothermal (adiabatic, Q = 0)",
                "status": "not_enabled",
                "note": (
                    "Conditional, disabled in v1 (PD-3) until G2 robustness scan "
                    "and steam-only relevance are approved."
                ),
            },
            {
                "id": "P1",
                "name": "Pyrolysis temperature programme",
                "status": "not_enabled",
                "note": "Deferred from M8 v1 (PD-4).",
            },
        ],
        agents=[
            {"id": "air", "label": "Air (21 % O₂ / 79 % N₂)", "status": "enabled"},
            {
                "id": "oxygen",
                "label": "Oxygen",
                "status": "enabled",
                "note": "The energy to produce the oxygen is not counted (D-OP-28).",
            },
            {"id": "steam", "label": "Steam", "status": "not_enabled", "note": "Not offered in v1 (D-OP-28)."},
            {
                "id": "air_steam",
                "label": "Air + steam",
                "status": "not_enabled",
                "note": "Not offered in v1 (D-OP-28).",
            },
        ],
        fixed_inputs={"pressure_kpa": 101.325, "agent_temperature_c": 25.0, "feed_basis": "per kg dry fuel (M4)"},
        variables=[
            {
                "id": "temperature_c",
                "label": "Equilibrium temperature",
                "unit": "°C",
                "bound_kind": "validated (thermodynamic data vs NIST-JANAF)",
                "model_limits": list(MODEL_LIMITS["temperature_c"]),
                "default_bounds": list(DEFAULT_BOUNDS["temperature_c"]),
            },
            {
                "id": "equivalence_ratio",
                "label": "Equivalence ratio (ER)",
                "unit": "1",
                "bound_kind": "model-accepted, verified by 119,790-point robustness scan",
                "model_limits": list(MODEL_LIMITS["equivalence_ratio"]),
                "default_bounds": list(DEFAULT_BOUNDS["equivalence_ratio"]),
            },
        ],
        objectives=[
            {
                "id": o.id,
                "key": o.key,
                "sense": o.sense,
                "label": o.label,
                "unit": o.unit,
                "depends_on_hhv": True,
                "approved": True,
            }
            for o in OBJECTIVES
        ],
        constraints=[
            {
                "id": "C-G1",
                "field": "min_carbon_conversion",
                "label": "Minimum carbon conversion (X_C,min)",
                "unit": "1",
                "scale": SCALES["C-G1"],
                "default": None,
            },
            {
                "id": "C-G2",
                "field": "max_heat_mj_per_kg",
                "label": "Maximum external heat demand (Q_max ≥ 0)",
                "unit": "MJ/kg dry fuel",
                "scale": SCALES["C-G2"],
                "default": None,
            },
            {
                "id": "C-G2 (lower)",
                "field": "min_heat_mj_per_kg",
                "label": "Minimum signed heat duty (Q_min, limits heat rejection)",
                "unit": "MJ/kg dry fuel",
                "scale": SCALES["C-G2"],
                "default": None,
            },
            {
                "id": "C-G3",
                "field": "min_gas_lhv_mj_nm3",
                "label": "Minimum dry-gas LHV (LHV_min)",
                "unit": "MJ/Nm³",
                "scale": SCALES["C-G3"],
                "default": None,
            },
        ],
        algorithm={
            **defaults,
            "defaults": {
                "pop_size": DEFAULT_POP_SIZE,
                "n_gen": DEFAULT_N_GEN,
                "seed": DEFAULT_SEED,
                "repeats": DEFAULT_REPEATS,
                "hypervolume_margin": HV_REF_MARGIN,
            },
            "limits": {
                "pop_size": [POP_MIN, POP_MAX],
                "n_gen": [GEN_MIN, GEN_MAX],
                "repeats": [REPEATS_MIN, REPEATS_MAX],
                "max_evaluations": N_MAX,
                "fixed_cv": FIXED_CV,
                "abort_batch_share": ABORT_BATCH_SHARE,
                "abort_total_share": ABORT_TOTAL_SHARE,
                "bound_tol_frac": BOUND_TOL_FRAC,
                "constraint_tol_frac": CONSTRAINT_TOL_FRAC,
                "neighbour_delta_frac": NEIGHBOUR_DELTA_FRAC,
            },
        },
        budget={
            "job_timeout_s": settings.job_timeout_s,
            "margin_s": DEFAULT_MARGIN_S,
            "max_study_budget_s": max_budget,
            "target_budget_s": DEFAULT_T_STUDY_MAX_S,
            "variance_factor": DEFAULT_VARIANCE_FACTOR,
            "lost_worker_multiplier": LOST_WORKER_MULTIPLIER,
            "lost_worker_floor_s": LOST_WORKER_FLOOR_S,
            "estimated_eval_ms_reference": 50.0,
        },
        scan_feeds=list(SCANNED_FEEDS),
        notes=[
            (
                "Every optimum is an optimum of the 0-D equilibrium gasifier model "
                "under its stated assumptions; not experimentally validated."
            ),
            "Thresholds without evidence have no default (D-OP-29): all constraints are off unless entered.",
            "An estimated feed HHV (Channiwala & Parikh 2002) is allowed and labelled throughout (PD-5, Rule 2).",
        ],
    )


def _feed_from_run(db: Session, feed_run_id: uuid.UUID) -> tuple[SimulationRun, StudyFeed, str | None]:
    run_row = db.get(SimulationRun, feed_run_id)
    if run_row is None or run_row.kind != "biomass_characterization":
        raise StudyError("feed_run_id", "no saved biomass characterization run with this id")
    sample = BiomassSampleIn(**run_row.inputs)
    char, hv = physics_results(sample)
    if "db" not in char.ultimate or "carbon" not in char.ultimate["db"] or "hydrogen" not in char.ultimate["db"]:
        raise StudyError("feed_run_id", "the feed characterization run has no ultimate analysis")
    try:
        feed = StudyFeed(char, hv)
    except ValueError as e:
        raise StudyError("feed_run_id", str(e)) from e

    # Determine whether the feed exactly matches one of the 5 scanned library records.
    fid = sample.feedstock_id
    scanned_id: str | None = None
    if fid and fid in SCANNED_FEEDS:
        rec = get_record(fid)
        if rec is not None and not differing_fields(rec, sample.model_dump()):
            scanned_id = fid
    return run_row, feed, scanned_id


def _build_problem_and_config(
    body: StudyCreateIn,
    feed: StudyFeed,
    *,
    job_timeout_s: float,
) -> tuple[G1Problem, SearchConfig]:
    fixed = FixedInputs(
        agent=body.agent,
        pressure_kpa=101.325,
        agent_temperature_c=25.0,
        ash_cp_kj_kg_k=body.ash_cp_kj_kg_k,
    )
    constraints = Constraints(
        min_carbon_conversion=body.constraints.min_carbon_conversion,
        max_heat_mj_per_kg=body.constraints.max_heat_mj_per_kg,
        min_heat_mj_per_kg=body.constraints.min_heat_mj_per_kg,
        min_gas_lhv_mj_nm3=body.constraints.min_gas_lhv_mj_nm3,
    )
    problem = G1Problem(
        fixed=fixed,
        bounds={
            "temperature_c": tuple(body.bounds.temperature_c),
            "equivalence_ratio": tuple(body.bounds.equivalence_ratio),
        },
        constraints=constraints,
    )
    max_budget = derive_time_budget(job_timeout_s, DEFAULT_MARGIN_S)
    req_budget = body.algorithm.time_budget_s if body.algorithm.time_budget_s is not None else max_budget
    if req_budget > max_budget:
        raise StudyError(
            "algorithm.time_budget_s",
            f"cannot exceed derived study budget {max_budget:g} s "
            f"(job_timeout_s {job_timeout_s:g} s − margin {DEFAULT_MARGIN_S:g} s)",
        )
    cfg = SearchConfig(
        pop_size=body.algorithm.pop_size,
        n_gen=body.algorithm.n_gen,
        seed=body.algorithm.seed,
        repeats=body.algorithm.repeats,
        max_evaluations=body.algorithm.max_evaluations,
        time_budget_s=req_budget,
        margin_s=DEFAULT_MARGIN_S,
        variance_factor=DEFAULT_VARIANCE_FACTOR,
        grid_check_side=body.algorithm.grid_check_side,
    )
    return problem, cfg


def create_study(
    db: Session,
    body: StudyCreateIn,
    enqueue: Callable[[str], None],
) -> tuple[OptimizationStudy, uuid.UUID]:
    """Validate and persist a queued study and its job, then enqueue. Marks BOTH failed on 503 (R-17)."""
    settings = get_settings()
    feed_row, feed, scanned_id = _feed_from_run(db, body.feed_run_id)
    problem, cfg = _build_problem_and_config(body, feed, job_timeout_s=settings.job_timeout_s)
    defaults = pymoo_defaults()
    labels = study_labels(feed, problem.fixed, scanned_id)
    hhv_prov = "estimated_correlation" if feed.hhv_estimated else "measured"
    cver = code_version()

    study_id = uuid.uuid4()
    job = Job(
        kind="optimization_study",
        status="queued",
        progress=0.0,
        params={"study_id": str(study_id)},
        code_version=cver,
    )
    db.add(job)
    db.flush()

    study = OptimizationStudy(
        id=study_id,
        name=body.name,
        study_type=body.study_type,
        status="queued",
        feed_run_id=feed_row.id,
        hhv_provenance=hhv_prov,
        config={
            "feed_name": feed_row.name,
            "feed_moisture_reported": feed.moisture_reported,
            "feed_basis": "per kg dry fuel (M4; moisture included)"
            if feed.moisture_reported
            else "per kg dry fuel (treated as dry; moisture not reported)",
            "scanned_feed_id": scanned_id,
            "agent": problem.fixed.agent,
            "pressure_kpa": problem.fixed.pressure_kpa,
            "agent_temperature_c": problem.fixed.agent_temperature_c,
            "ash_cp_kj_kg_k": problem.fixed.ash_cp_kj_kg_k,
            "bounds": {
                "temperature_c": list(problem.bounds["temperature_c"]),
                "equivalence_ratio": list(problem.bounds["equivalence_ratio"]),
            },
            "objectives": [
                {
                    "id": o.id,
                    "key": o.key,
                    "sense": o.sense,
                    "label": o.label,
                    "unit": o.unit,
                    "provenance": hhv_prov
                    if o.key in ("cge", "q_plus") and feed.hhv_estimated
                    else "engineering_calculation",
                }
                for o in OBJECTIVES
            ],
            "constraints": {
                "min_carbon_conversion": body.constraints.min_carbon_conversion,
                "max_heat_mj_per_kg": body.constraints.max_heat_mj_per_kg,
                "min_heat_mj_per_kg": body.constraints.min_heat_mj_per_kg,
                "min_gas_lhv_mj_nm3": body.constraints.min_gas_lhv_mj_nm3,
                "scales": dict(SCALES),
            },
            "labels": labels,
        },
        algorithm={
            "method": defaults["method"],
            "sampling": defaults["sampling"],
            "eliminate_duplicates": defaults["eliminate_duplicates"],
            "crossover": defaults["crossover"],
            "mutation": defaults["mutation"],
            "pop_size": cfg.pop_size,
            "n_gen": cfg.n_gen,
            "seed": cfg.seed,
            "repeats": cfg.repeats,
            "eval_cap": cfg.eval_cap,
            "eval_ceiling": N_MAX,
            "time_budget_s": cfg.time_budget_s,
            "margin_s": cfg.margin_s,
            "variance_factor": cfg.variance_factor,
            "grid_check_side": cfg.grid_check_side,
            "hypervolume_margin": HV_REF_MARGIN,
        },
        model_versions={
            "m1": f"{feed_row.model_id} {feed_row.model_version}",
            "m3": f"{fs_engine.MODEL_ID} {fs_engine.MODEL_VERSION}",
            "m4": f"{geq.MODEL_ID} {geq.MODEL_VERSION}",
            "m5": f"{sim_calc.MODEL_ID} {sim_calc.MODEL_VERSION}",
            "m8": f"pyroverse_opt {OPT_VERSION}",
        },
        code_version=cver,
        pymoo_version=defaults["pymoo_version"],
        job_id=job.id,
        cancel_requested=False,
    )
    db.add(study)
    db.commit()
    db.refresh(study)

    try:
        enqueue(str(job.id))
    except Exception as e:
        log.error(
            "optimization queue unavailable; study and job marked failed",
            extra={"study_id": str(study.id), "job_id": str(job.id), "error": type(e).__name__},
        )
        err = {
            "type": "QueueUnavailable",
            "message": "The job queue could not be reached; the optimization study was not started.",
        }
        job.status = "failed"
        job.error = err
        job.finished_at = _now()
        study.status = "failed"
        study.termination_reason = "queue_unavailable"
        study.error = err
        study.finished_at = _now()
        db.commit()
        raise ConnectionError("The job queue is unavailable.") from e

    return study, job.id


# ---- Serialization of candidate records --------------------------------------------------------------------------


def _candidate_row(study_id: uuid.UUID, rec: CandidateRecord) -> OptimizationCandidate:
    ev = rec.evaluation
    cl = rec.classified
    evaluated = cl.outcome in ("ok", "infeasible")
    objectives = (
        {
            "cge": {"value": ev.cge, "unit": "1", "sense": "max", "provenance": ev.provenance("cge")},
            "q_plus": {
                "value": ev.q_plus,
                "unit": "MJ/kg dry fuel",
                "sense": "min",
                "provenance": ev.provenance("q_plus"),
            },
        }
        if evaluated
        else None
    )
    reported = (
        {
            "q": {"value": ev.q, "unit": "MJ/kg dry fuel", "provenance": ev.provenance("q")},
            "q_minus": {"value": ev.q_minus, "unit": "MJ/kg dry fuel", "provenance": ev.provenance("q_minus")},
            "gas_lhv_mj_nm3": {
                "value": ev.gas_lhv_mj_nm3,
                "unit": "MJ/Nm³",
                "provenance": ev.provenance("gas_lhv_mj_nm3"),
            },
            "carbon_conversion": {
                "value": ev.carbon_conversion,
                "unit": "1",
                "provenance": ev.provenance("carbon_conversion"),
            },
            "solid_carbon_kg_per_kg": {
                "value": ev.solid_carbon_kg_per_kg,
                "unit": "kg/kg dry fuel",
                "provenance": "engineering_calculation",
            },
            "dry_gas_nm3_per_kg": {
                "value": ev.dry_gas_nm3_per_kg,
                "unit": "Nm³/kg dry fuel",
                "provenance": "engineering_calculation",
            },
            "sulfur_term_mj_per_kg": {
                "value": ev.sulfur_term_mj_per_kg,
                "unit": "MJ/kg dry fuel",
                "provenance": "engineering_calculation",
            },
        }
        if evaluated
        else None
    )
    constraints = {
        "g": dict(cl.g),
        "cv": float(cl.cv),
        "scales": dict(SCALES),
    }
    failure = {"detail": ev.detail} if cl.outcome in ("refused", "failed") else None
    return OptimizationCandidate(
        study_id=study_id,
        ordinal=rec.ordinal,
        batch=rec.batch,
        source=rec.source,
        variables={"temperature_c": rec.temperature_c, "equivalence_ratio": rec.equivalence_ratio},
        objectives=objectives,
        reported=reported,
        constraints=constraints,
        outcome=cl.outcome,
        failure=failure,
        rank=None,
        on_front=False,
        flags=None,
        verified=None,
        verification=None,
    )


# ---- Worker handler (registered via one additive entry in jobs/registry.py, D-OP-27) ----------------------------


def run_optimization_study_job(
    params: BaseModel,
    ctx: Any,
    *,
    evaluator: Callable = evaluate,
) -> dict[str, Any]:
    """Execute one G1 optimization study inside the existing RQ worker (MSD §14.3–§14.8)."""
    assert isinstance(params, OptimizationStudyParams)
    study_id = params.study_id

    # ---- Guard (§14.3, R-16, D-OP-20) ----
    with ctx.session_factory() as db:
        study = db.get(OptimizationStudy, study_id)
        if study is None:
            raise RuntimeError(f"Optimization study {study_id} not found")
        if study.status != "queued":
            raise RuntimeError(
                f"Optimization study {study_id} is in status {study.status!r}, not 'queued' (re-run refused)"
            )
        if study.job_id is None:
            raise RuntimeError(f"Optimization study {study_id} has no associated job")
        linked_job = db.get(Job, study.job_id)
        if linked_job is None or linked_job.status != "running":
            raise RuntimeError(
                f"Direct job submission rejected: study {study_id} belongs to job {study.job_id}, "
                f"which is not the running job"
            )
        if study.cancel_requested:
            study.status = "cancelled"
            study.termination_reason = "cancelled_before_start"
            study.finished_at = _now()
            db.commit()
            return {"study_id": str(study_id), "study_status": "cancelled"}

        study.status = "running"
        study.started_at = _now()
        study.last_progress_at = _now()
        db.commit()

        feed_row, feed, _ = _feed_from_run(db, study.feed_run_id)
        cfg_data = dict(study.config)
        alg_data = dict(study.algorithm)
        hhv_note = " · estimated feed HHV" if feed.hhv_estimated else ""

    problem = G1Problem(
        fixed=FixedInputs(
            agent=cfg_data["agent"],
            pressure_kpa=float(cfg_data["pressure_kpa"]),
            agent_temperature_c=float(cfg_data["agent_temperature_c"]),
            ash_cp_kj_kg_k=cfg_data.get("ash_cp_kj_kg_k"),
        ),
        bounds={
            "temperature_c": tuple(cfg_data["bounds"]["temperature_c"]),
            "equivalence_ratio": tuple(cfg_data["bounds"]["equivalence_ratio"]),
        },
        constraints=Constraints(
            min_carbon_conversion=cfg_data["constraints"].get("min_carbon_conversion"),
            max_heat_mj_per_kg=cfg_data["constraints"].get("max_heat_mj_per_kg"),
            min_heat_mj_per_kg=cfg_data["constraints"].get("min_heat_mj_per_kg"),
            min_gas_lhv_mj_nm3=cfg_data["constraints"].get("min_gas_lhv_mj_nm3"),
        ),
    )
    search_cfg = SearchConfig(
        pop_size=int(alg_data["pop_size"]),
        n_gen=int(alg_data["n_gen"]),
        seed=int(alg_data["seed"]),
        repeats=int(alg_data["repeats"]),
        max_evaluations=int(alg_data["eval_cap"]),
        time_budget_s=float(alg_data["time_budget_s"]),
        margin_s=float(alg_data["margin_s"]),
        variance_factor=float(alg_data["variance_factor"]),
        grid_check_side=alg_data.get("grid_check_side"),
    )

    t_start = time.monotonic()
    deadline = t_start + search_cfg.time_budget_s
    reconciled_abort = {"flag": False}

    def should_cancel() -> bool:
        with ctx.session_factory() as db:
            st = db.get(OptimizationStudy, study_id)
            if st is None or st.status not in ("running", "verifying"):
                reconciled_abort["flag"] = True
                return True
            return bool(st.cancel_requested)

    def on_search_batch(
        batch_no: int, recs: list[CandidateRecord], elapsed_s: float, mean_c: float, front_sz: int
    ) -> None:
        with ctx.session_factory() as db:
            st = db.get(OptimizationStudy, study_id)
            # X-3: check status before every write; do not overwrite an externally reconciled failure.
            if st is None or st.status != "running":
                reconciled_abort["flag"] = True
                return
            for r in recs:
                db.add(_candidate_row(study_id, r))
            st.n_evaluations += len(recs)
            st.n_feasible += sum(r.classified.outcome == "ok" for r in recs)
            st.n_refused += sum(r.classified.outcome == "refused" for r in recs)
            st.n_failed += sum(r.classified.outcome == "failed" for r in recs)
            st.last_progress_at = _now()
            alg = dict(st.algorithm)
            alg["measured_eval_s"] = mean_c
            alg["measured_batch_s"] = mean_c * search_cfg.pop_size
            st.algorithm = alg
            db.commit()
            n_ev = st.n_evaluations
            n_feas = st.n_feasible

        prog = min(0.85, max(n_ev / max(1, search_cfg.eval_cap), elapsed_s / max(1.0, search_cfg.time_budget_s)) * 0.85)
        total_gen = search_cfg.n_gen * search_cfg.repeats
        ctx.report(
            prog,
            f"generation {batch_no} of {total_gen} · front {front_sz} · feasible {n_feas} of {n_ev}{hhv_note}",
        )

    try:
        sr = run_nsga2(
            feed,
            problem,
            search_cfg,
            evaluator=evaluator,
            should_cancel=should_cancel,
            on_batch=on_search_batch,
        )
        if reconciled_abort["flag"]:
            raise RuntimeError("study was externally reconciled while running")

        if sr.termination_reason == "aborted":
            msg = sr.abort_detail or "abort failure threshold exceeded"
            with ctx.session_factory() as db:
                st = db.get(OptimizationStudy, study_id)
                if st is not None:
                    st.status = "failed"
                    st.termination_reason = "aborted"
                    st.error = {"type": "AbortThresholdExceeded", "message": msg}
                    st.finished_at = _now()
                    db.commit()
            raise RuntimeError(msg)

        # ---- Archive non-dominated sorting & post-run 2D hypervolume (§9) ----
        feas_recs = [c for c in sr.candidates if c.obj_min is not None]
        front_ordinals: list[int] = []
        ord_to_rank: dict[int, int] = {}
        if feas_recs:
            pts = [c.obj_min for c in feas_recs]
            ranks = non_dominated_ranks(pts)
            for rec, rk in zip(feas_recs, ranks, strict=True):
                ord_to_rank[rec.ordinal] = rk
            front_local = non_dominated_indices(pts)
            front_ordinals = [feas_recs[i].ordinal for i in front_local]

        batches_map: dict[int, list[tuple[float, float]]] = {}
        for c in sr.candidates:
            batches_map.setdefault(c.batch, [])
            if c.obj_min is not None:
                batches_map[c.batch].append(c.obj_min)
        hv_hist = normalized_hypervolume_history(sorted(batches_map.items()), margin=HV_REF_MARGIN)

        # ---- Transition to verifying (§7.3, §11.2–§11.4) ----
        with ctx.session_factory() as db:
            st = db.get(OptimizationStudy, study_id)
            if st is None or st.status != "running":
                raise RuntimeError("study was externally reconciled before verification")
            st.status = "verifying"
            st.last_progress_at = _now()
            st.hypervolume_history = hv_hist
            # Write rank & on_front for archived search candidates.
            rows = list(db.scalars(select(OptimizationCandidate).where(OptimizationCandidate.study_id == study_id)))
            front_set = set(front_ordinals)
            for row in rows:
                if row.ordinal in ord_to_rank:
                    row.rank = ord_to_rank[row.ordinal]
                row.on_front = row.ordinal in front_set
            db.commit()

        ctx.report(0.88, f"verifying {len(front_ordinals)} Pareto candidates{hhv_note}")

        def on_verify_batch(phase: str, recs: list[CandidateRecord]) -> None:
            with ctx.session_factory() as db:
                st = db.get(OptimizationStudy, study_id)
                if st is None or st.status != "verifying":
                    reconciled_abort["flag"] = True
                    return
                for r in recs:
                    db.add(_candidate_row(study_id, r))
                st.last_progress_at = _now()
                db.commit()
            ctx.report(0.94, f"verifying ({phase}): +{len(recs)} evaluations{hhv_note}")

        vr = verify_pareto(
            sr.candidates,
            front_ordinals,
            feed,
            problem,
            grid_side=sr.grid_side_planned,
            repeat_fronts=sr.repeat_fronts,
            evaluator=evaluator,
            should_cancel=should_cancel,
            time_deadline=deadline,
            on_batch=on_verify_batch,
        )

        if not vr.complete:
            reason = vr.reason or "verification incomplete"
            with ctx.session_factory() as db:
                st = db.get(OptimizationStudy, study_id)
                if st is not None:
                    st.status = "failed"
                    st.termination_reason = "verification_incomplete"
                    st.error = {"type": "VerificationIncomplete", "message": reason}
                    st.finished_at = _now()
                    db.commit()
            raise RuntimeError(reason)

        # ---- Write verification outcomes & final summary ----
        verified_count = 0
        failed_ver_count = 0
        flag_counts: Counter[str] = Counter()

        final_status = (
            "cancelled"
            if sr.termination_reason == "cancelled"
            else "stopped"
            if sr.termination_reason == "budget"
            else "completed"
        )

        with ctx.session_factory() as db:
            st = db.get(OptimizationStudy, study_id)
            if st is None or st.status != "verifying":
                raise RuntimeError("study was externally reconciled during verification")
            front_rows = list(
                db.scalars(
                    select(OptimizationCandidate).where(
                        OptimizationCandidate.study_id == study_id,
                        OptimizationCandidate.on_front.is_(True),
                    )
                )
            )
            for row in front_rows:
                cv = vr.candidate_results.get(row.ordinal)
                if cv is None:
                    continue
                row.verified = cv.verified
                row.flags = list(cv.flags)
                row.verification = {
                    "max_diff": None if not (cv.max_diff < 1e300) else cv.max_diff,
                    "worst_quantity": cv.worst_quantity,
                    "reason": cv.reason,
                    "audit_passed": cv.audit_passed,
                }
                if cv.verified:
                    verified_count += 1
                    for fl in cv.flags:
                        flag_counts[fl] += 1
                else:
                    failed_ver_count += 1

            st.status = final_status
            st.termination_reason = sr.termination_reason
            st.last_progress_at = _now()
            st.finished_at = _now()
            st.summary = {
                "feasible_found": bool(feas_recs),
                "front_size": len(front_ordinals),
                "verified_count": verified_count,
                "verification_failed_count": failed_ver_count,
                "flag_counts": dict(flag_counts),
                "grid_check": vr.grid_check,
                "seed_stability": vr.seed_stability,
                "elapsed_s": time.monotonic() - t_start,
                "mean_eval_s": sr.mean_eval_s,
                "labels": list(cfg_data["labels"]),
                "status_note": "no feasible candidate" if not feas_recs else None,
            }
            db.commit()

        ctx.report(1.0, f"{final_status}: {verified_count} verified Pareto candidates{hhv_note}")
        return {
            "study_id": str(study_id),
            "study_status": final_status,
            "verified_front_size": verified_count,
            "termination_reason": sr.termination_reason,
        }

    except Exception as exc:
        # §14.5: mark study failed, keep archive written so far, and re-raise so execute_job marks the job failed.
        with ctx.session_factory() as db:
            st = db.get(OptimizationStudy, study_id)
            if st is not None and st.status not in STUDY_TERMINAL:
                st.status = "failed"
                st.termination_reason = st.termination_reason or type(exc).__name__
                st.error = {"type": type(exc).__name__, "message": str(exc)[:2000]}
                st.finished_at = _now()
                db.commit()
        raise


# ---- Read, reconciliation, cancel, and save-as-run ---------------------------------------------------------------


def reconcile_stale_study(
    db: Session,
    study: OptimizationStudy,
    *,
    now: datetime | None = None,
) -> OptimizationStudy:
    """Reconcile a study stuck in running/verifying past the lost-worker threshold (§14.7, D-OP-21).

    The ``jobs`` record is NOT modified (PD-6, §14.7).
    """
    if study.status not in ("running", "verifying"):
        return study
    ref_time = _as_utc(study.last_progress_at or study.started_at)
    if ref_time is None:
        return study
    batch_s = float((study.algorithm or {}).get("measured_batch_s") or 0.0)
    threshold_s = max(LOST_WORKER_FLOOR_S, LOST_WORKER_MULTIPLIER * batch_s)
    current = _as_utc(now) or _now()
    if current - ref_time > timedelta(seconds=threshold_s):
        study.status = "failed"
        study.termination_reason = "worker lost"
        study.error = {
            "type": "WorkerLost",
            "message": f"No heartbeat received for more than {threshold_s:.0f} s; marked failed by reconciliation.",
        }
        study.finished_at = current
        db.commit()
        db.refresh(study)
    return study


def list_studies(db: Session, limit: int = 50) -> list[OptimizationStudy]:
    studies = list(
        db.scalars(
            select(OptimizationStudy).order_by(OptimizationStudy.created_at.desc(), OptimizationStudy.id).limit(limit)
        )
    )
    return [reconcile_stale_study(db, s) for s in studies]


def get_study(db: Session, study_id: uuid.UUID) -> OptimizationStudy | None:
    study = db.get(OptimizationStudy, study_id)
    if study is None:
        return None
    return reconcile_stale_study(db, study)


def list_candidates(
    db: Session,
    study_id: uuid.UUID,
    *,
    on_front: bool | None = None,
    verified: bool | None = None,
    source: str | None = None,
    flag: str | None = None,
    batch: int | None = None,
    limit: int = 100,
    offset: int = 0,
) -> CandidatePageOut:
    stmt = select(OptimizationCandidate).where(OptimizationCandidate.study_id == study_id)
    if on_front is not None:
        stmt = stmt.where(OptimizationCandidate.on_front.is_(on_front))
    if verified is not None:
        stmt = stmt.where(OptimizationCandidate.verified.is_(verified))
    if source is not None:
        stmt = stmt.where(OptimizationCandidate.source == source)
    if batch is not None:
        stmt = stmt.where(OptimizationCandidate.batch == batch)
    stmt = stmt.order_by(OptimizationCandidate.ordinal.asc())

    if flag is not None:
        # Filter JSON flag list in Python so behavior is identical on SQLite and PostgreSQL.
        matched = [c for c in db.scalars(stmt) if c.flags and flag in c.flags]
        total = len(matched)
        page = matched[offset : offset + limit]
    else:
        total = int(db.scalar(select(func.count()).select_from(stmt.subquery())) or 0)
        page = list(db.scalars(stmt.offset(offset).limit(limit)))

    return CandidatePageOut(
        items=[CandidateOut.model_validate(c) for c in page],
        total=total,
        limit=limit,
        offset=offset,
    )


def cancel_study(db: Session, study_id: uuid.UUID) -> OptimizationStudy | None:
    """Set the cooperative cancel flag on the study (D-OP-19; ``jobs`` unchanged)."""
    study = db.get(OptimizationStudy, study_id)
    if study is None:
        return None
    if study.status not in STUDY_TERMINAL:
        study.cancel_requested = True
        db.commit()
        db.refresh(study)
    return study


def save_candidate_as_run(
    db: Session,
    study_id: uuid.UUID,
    candidate_id: uuid.UUID,
    body: SaveCandidateRunIn,
) -> SimulationRun:
    """Save a verified Pareto candidate as a normal M4 ``gasification`` run linked via ``run_id`` (D-OP-18)."""
    study = db.get(OptimizationStudy, study_id)
    if study is None:
        raise LookupError("Optimization study not found")
    cand = db.get(OptimizationCandidate, candidate_id)
    if cand is None or cand.study_id != study_id:
        raise LookupError("Optimization candidate not found")
    if cand.verified is not True or cand.outcome != "ok":
        raise StudyError(
            "candidate_id",
            "only verified feasible Pareto candidates can be saved as simulation runs",
        )
    if cand.run_id is not None:
        existing = db.get(SimulationRun, cand.run_id)
        if existing is not None:
            return existing

    t_c = float(cand.variables["temperature_c"])
    er = float(cand.variables["equivalence_ratio"])
    cfg = study.config
    default_name = f"{study.name} — candidate #{cand.ordinal} ({t_c:.1f} °C, ER {er:.3f})"
    gas_in = GasificationIn(
        name=(body.name or default_name)[:200],
        feed_run_id=study.feed_run_id,
        agent=cfg["agent"],
        temperature_mode="specified",
        temperature_c=t_c,
        equivalence_ratio=er,
        pressure_kpa=float(cfg["pressure_kpa"]),
        agent_temperature_c=float(cfg["agent_temperature_c"]),
        ash_cp_kj_kg_k=cfg.get("ash_cp_kj_kg_k"),
    )
    try:
        run_row = save_gasification_run(db, gas_in)
    except CharacterizationError as e:
        raise StudyError(e.field, e.message) from e
    cand.run_id = run_row.id
    db.commit()
    db.refresh(run_row)
    return run_row


def study_to_out(study: OptimizationStudy) -> StudyOut:
    return StudyOut.model_validate(study)
