from typing import Annotated

from fastapi import APIRouter, Depends
from fastapi.exceptions import RequestValidationError
from sqlalchemy.orm import Session

from app.api.deps import get_db
from app.db.models import SimulationRun
from app.schemas.flowsheet import FlowsheetIn, FlowsheetOut
from app.schemas.run import RunOut
from app.services.flowsheet import run_flowsheet, save_flowsheet_run
from pyroverse_sim.biomass import CharacterizationError
from pyroverse_sim.pyrolysis import PyrolysisError

router = APIRouter(tags=["flowsheets"])
Db = Annotated[Session, Depends(get_db)]


def as_validation_error(e: CharacterizationError | PyrolysisError) -> RequestValidationError:
    """Unit errors carry dotted fields (e.g. 'gasifier.temperature_c'); they become nested 422 locations."""
    return RequestValidationError([{"loc": ("body", *e.field.split(".")), "msg": e.message, "type": "flowsheet_error"}])


@router.post("/flowsheets/solve", response_model=FlowsheetOut)
def solve_flowsheet(body: FlowsheetIn, db: Db) -> FlowsheetOut:
    """Solve a template route (A–D) for a saved biomass feed, without saving a run."""
    try:
        return run_flowsheet(db, body)
    except (CharacterizationError, PyrolysisError) as e:
        raise as_validation_error(e) from e


@router.post("/runs/flowsheet", response_model=RunOut, status_code=201)
def create_flowsheet_run(body: FlowsheetIn, db: Db) -> SimulationRun:
    """Solve a template route and store it as a reproducible run."""
    try:
        run = save_flowsheet_run(db, body)
    except (CharacterizationError, PyrolysisError) as e:
        db.rollback()
        raise as_validation_error(e) from e
    db.commit()
    db.refresh(run)
    return run
