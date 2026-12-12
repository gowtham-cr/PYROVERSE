"""Multi-objective optimization API (M8, MSD docs/methodology/optimization.md §12)."""

from __future__ import annotations

import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.exceptions import RequestValidationError
from sqlalchemy.orm import Session

from app.api.deps import get_db
from app.api.v1.jobs import get_enqueuer
from app.jobs.runner import Enqueuer
from app.schemas.optimize import (
    CandidatePageOut,
    OptimizeCatalogOut,
    SaveCandidateRunIn,
    StudyCreateIn,
    StudyCreateOut,
    StudyOut,
    StudySummaryOut,
)
from app.schemas.run import RunOut
from app.services import optimize as opt_svc
from pyroverse_opt.problems import StudyError
from pyroverse_sim.biomass import CharacterizationError

router = APIRouter(prefix="/optimize", tags=["optimization"])
Db = Annotated[Session, Depends(get_db)]


def _study_validation_error(e: StudyError | CharacterizationError) -> RequestValidationError:
    """Preserve dotted field names (e.g. 'bounds.temperature_c') in RFC 9457 errors."""
    return RequestValidationError([{"loc": ("body", e.field), "msg": e.message, "type": "optimization_error"}])


@router.get("/catalog", response_model=OptimizeCatalogOut)
def catalog() -> OptimizeCatalogOut:
    """Study types, agents, bounds, approved objective pair, constraint scales and algorithm defaults (M8)."""
    return opt_svc.get_catalog()


@router.post("/studies", response_model=StudyCreateOut, status_code=202)
def create_study(
    body: StudyCreateIn,
    db: Db,
    enqueue: Annotated[Enqueuer, Depends(get_enqueuer)],
) -> StudyCreateOut:
    """Validate configuration, create study and background job, and enqueue (returns 503 if queue is down)."""
    try:
        study, job_id = opt_svc.create_study(db, body, enqueue)
    except (StudyError, CharacterizationError) as e:
        raise _study_validation_error(e) from e
    except ConnectionError as e:
        raise HTTPException(
            503,
            "The job queue is unavailable. The study and its job were recorded as failed and not started.",
        ) from e
    return StudyCreateOut(study=opt_svc.study_to_out(study), job_id=job_id)


@router.get("/studies", response_model=list[StudySummaryOut])
def list_studies(db: Db, limit: Annotated[int, Query(ge=1, le=200)] = 50) -> list[StudySummaryOut]:
    return [StudySummaryOut.model_validate(s) for s in opt_svc.list_studies(db, limit=limit)]


@router.get("/studies/{study_id}", response_model=StudyOut)
def get_study(study_id: uuid.UUID, db: Db) -> StudyOut:
    study = opt_svc.get_study(db, study_id)
    if study is None:
        raise HTTPException(404, "Optimization study not found")
    return opt_svc.study_to_out(study)


@router.get("/studies/{study_id}/candidates", response_model=CandidatePageOut)
def list_candidates(
    study_id: uuid.UUID,
    db: Db,
    on_front: bool | None = None,
    verified: bool | None = None,
    source: str | None = None,
    flag: str | None = None,
    batch: int | None = None,
    limit: Annotated[int, Query(ge=1, le=500)] = 100,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> CandidatePageOut:
    if opt_svc.get_study(db, study_id) is None:
        raise HTTPException(404, "Optimization study not found")
    return opt_svc.list_candidates(
        db,
        study_id,
        on_front=on_front,
        verified=verified,
        source=source,
        flag=flag,
        batch=batch,
        limit=limit,
        offset=offset,
    )


@router.post("/studies/{study_id}/candidates/{candidate_id}/run", response_model=RunOut, status_code=201)
def save_candidate_run(
    study_id: uuid.UUID,
    candidate_id: uuid.UUID,
    db: Db,
    body: SaveCandidateRunIn | None = None,
) -> RunOut:
    """Save a verified Pareto candidate as a normal M4 gasification simulation run (D-OP-18)."""
    try:
        run_row = opt_svc.save_candidate_as_run(db, study_id, candidate_id, body or SaveCandidateRunIn())
    except LookupError as e:
        raise HTTPException(404, str(e)) from e
    except (StudyError, CharacterizationError) as e:
        raise _study_validation_error(e) from e
    return RunOut.model_validate(run_row)


@router.post("/studies/{study_id}/cancel", response_model=StudyOut)
def cancel_study(study_id: uuid.UUID, db: Db) -> StudyOut:
    """Request cooperative cancellation of a queued or running optimization study (D-OP-19)."""
    study = opt_svc.cancel_study(db, study_id)
    if study is None:
        raise HTTPException(404, "Optimization study not found")
    return opt_svc.study_to_out(study)
