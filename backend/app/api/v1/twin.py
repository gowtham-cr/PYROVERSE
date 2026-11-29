import uuid
from typing import Annotated

from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from app.api.deps import get_db
from app.api.v1.flowsheets import as_validation_error
from app.schemas.twin import TwinOut
from app.services.twin import twin_state
from pyroverse_sim.biomass import CharacterizationError
from pyroverse_sim.pyrolysis import PyrolysisError

router = APIRouter(tags=["twin"])
Db = Annotated[Session, Depends(get_db)]


@router.get("/twin/{run_id}", response_model=TwinOut)
def twin(run_id: uuid.UUID, db: Db) -> TwinOut:
    """Stored, recomputed state of a saved pyrolysis, gasification or flowsheet run for the 3D twin (M6)."""
    try:
        return twin_state(db, run_id)
    except (CharacterizationError, PyrolysisError) as e:
        raise as_validation_error(e) from e
