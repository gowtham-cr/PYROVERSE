from typing import Annotated

from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from app.api.deps import get_db
from app.api.v1.biomass import as_validation_error
from app.db.models import SimulationRun
from app.schemas.gasification import GasificationIn, GasificationOut
from app.schemas.run import RunOut
from app.services.gasification import run_gasification, save_gasification_run
from pyroverse_sim.biomass import CharacterizationError

router = APIRouter(tags=["gasification"])
Db = Annotated[Session, Depends(get_db)]


@router.post("/gasification/simulate", response_model=GasificationOut)
def simulate_gasification(body: GasificationIn, db: Db) -> GasificationOut:
    """Equilibrium gasification of a saved biomass feed, without saving a run."""
    try:
        return run_gasification(db, body)
    except CharacterizationError as e:
        raise as_validation_error(e) from e


@router.post("/runs/gasification", response_model=RunOut, status_code=201)
def create_gasification_run(body: GasificationIn, db: Db) -> SimulationRun:
    """Simulate equilibrium gasification and store the result as a reproducible run."""
    try:
        run = save_gasification_run(db, body)
    except CharacterizationError as e:
        db.rollback()
        raise as_validation_error(e) from e
    db.commit()
    db.refresh(run)
    return run
