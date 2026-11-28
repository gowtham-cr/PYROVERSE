import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.api.deps import get_db
from app.api.v1.biomass import characterization_or_422
from app.core.config import code_version
from app.db.models import SimulationRun
from app.schemas.biomass import BiomassSampleIn
from app.schemas.run import OverviewOut, RunOut, RunSummary

router = APIRouter(tags=["runs"])
Db = Annotated[Session, Depends(get_db)]


@router.post("/runs/biomass", response_model=RunOut, status_code=201)
def create_biomass_run(sample: BiomassSampleIn, db: Db) -> SimulationRun:
    """Calculate a biomass characterization and store it as a reproducible run."""
    result = characterization_or_422(sample)
    run = SimulationRun(
        kind="biomass_characterization",
        name=sample.name,
        status="completed",
        model_id=result.model_id,
        model_version=result.model_version,
        code_version=code_version(),
        inputs=sample.model_dump(mode="json"),
        outputs=result.model_dump(mode="json"),
    )
    db.add(run)
    db.commit()
    db.refresh(run)
    return run


@router.get("/runs", response_model=list[RunSummary])
def list_runs(db: Db, kind: str | None = None, limit: Annotated[int, Query(ge=1, le=500)] = 100) -> list[SimulationRun]:
    stmt = select(SimulationRun).order_by(SimulationRun.created_at.desc(), SimulationRun.id).limit(limit)
    if kind:
        stmt = stmt.where(SimulationRun.kind == kind)
    return list(db.scalars(stmt))


@router.get("/runs/full", response_model=list[RunOut])
def list_runs_full(
    db: Db, kind: str | None = None, limit: Annotated[int, Query(ge=1, le=200)] = 50
) -> list[SimulationRun]:
    """Runs with inputs and outputs, for analytics and comparison."""
    stmt = select(SimulationRun).order_by(SimulationRun.created_at.desc(), SimulationRun.id).limit(limit)
    if kind:
        stmt = stmt.where(SimulationRun.kind == kind)
    return list(db.scalars(stmt))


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
