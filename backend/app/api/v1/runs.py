import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.api.deps import get_db
from app.api.v1.biomass import as_validation_error
from app.db.models import SimulationRun
from app.schemas.biomass import BiomassSampleIn
from app.schemas.run import OverviewOut, RunOut, RunSummary
from app.services.runs import save_biomass_run
from pyroverse_sim.biomass import CharacterizationError

router = APIRouter(tags=["runs"])
Db = Annotated[Session, Depends(get_db)]


@router.post("/runs/biomass", response_model=RunOut, status_code=201)
def create_biomass_run(sample: BiomassSampleIn, db: Db) -> SimulationRun:
    """Calculate a biomass characterization and store it as a reproducible run."""
    try:
        run = save_biomass_run(db, sample)
    except CharacterizationError as e:
        db.rollback()
        raise as_validation_error(e) from e
    db.commit()
    db.refresh(run)
    return run


Offset = Annotated[int, Query(ge=0, description="Runs to skip, newest first; page with limit and offset")]


def _page(kind: str | None, limit: int, offset: int):
    # created_at then id: a total order, so consecutive pages neither repeat nor skip a run.
    stmt = select(SimulationRun).order_by(SimulationRun.created_at.desc(), SimulationRun.id).limit(limit).offset(offset)
    return stmt.where(SimulationRun.kind == kind) if kind else stmt


@router.get("/runs", response_model=list[RunSummary])
def list_runs(
    db: Db, kind: str | None = None, limit: Annotated[int, Query(ge=1, le=500)] = 100, offset: Offset = 0
) -> list[SimulationRun]:
    return list(db.scalars(_page(kind, limit, offset)))


@router.get("/runs/full", response_model=list[RunOut])
def list_runs_full(
    db: Db, kind: str | None = None, limit: Annotated[int, Query(ge=1, le=200)] = 50, offset: Offset = 0
) -> list[SimulationRun]:
    """Runs with inputs and outputs, for analytics and comparison."""
    return list(db.scalars(_page(kind, limit, offset)))


@router.get("/runs/{run_id}", response_model=RunOut)
def get_run(run_id: uuid.UUID, db: Db) -> SimulationRun:
    run = db.get(SimulationRun, run_id)
    if run is None:
        raise HTTPException(404, "Run not found")
    return run


@router.get("/overview", response_model=OverviewOut)
def overview(db: Db) -> OverviewOut:
    counts = dict(db.execute(select(SimulationRun.kind, func.count()).group_by(SimulationRun.kind)).all())
    latest = db.scalars(select(SimulationRun).order_by(SimulationRun.created_at.desc()).limit(1)).first()
    return OverviewOut(
        total_runs=sum(counts.values()),
        runs_by_kind=counts,
        latest_run=RunSummary.model_validate(latest) if latest else None,
    )
