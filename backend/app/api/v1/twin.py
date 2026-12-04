import uuid
from typing import Annotated

from fastapi import APIRouter, Depends
from fastapi.exceptions import RequestValidationError
from sqlalchemy.orm import Session

from app.api.deps import get_db
from app.api.v1.flowsheets import as_validation_error
from app.schemas.flowsheet import FlowsheetIn
from app.schemas.twin import G1StateIn, G1StateOut, SensitivityIn, SensitivityOut, TwinOut, TwinWhatIfOut
from app.services.twin import twin_state, what_if_state
from app.services.twin_analysis import SensitivityError, g1_state, sensitivity
from pyroverse_opt.problems import StudyError
from pyroverse_sim.biomass import CharacterizationError
from pyroverse_sim.pyrolysis import PyrolysisError

router = APIRouter(tags=["twin"])
Db = Annotated[Session, Depends(get_db)]


def _nested(e: CharacterizationError | PyrolysisError, prefix: str) -> RequestValidationError:
    """Errors of a request nested under ``prefix`` in the body (e.g. 'request.gasifier.temperature_c')."""
    return RequestValidationError(
        [{"loc": ("body", prefix, *e.field.split(".")), "msg": e.message, "type": "flowsheet_error"}]
    )


def _study_error(e: StudyError | SensitivityError) -> RequestValidationError:
    return RequestValidationError([{"loc": ("body", *e.field.split(".")), "msg": e.message, "type": "study_error"}])


@router.get("/twin/{run_id}", response_model=TwinOut)
def twin(run_id: uuid.UUID, db: Db) -> TwinOut:
    """Stored, recomputed state of a saved pyrolysis, gasification or flowsheet run for the 3D twin (M6)."""
    try:
        return twin_state(db, run_id)
    except (CharacterizationError, PyrolysisError) as e:
        raise as_validation_error(e) from e


@router.post("/twin/what-if", response_model=TwinWhatIfOut)
def twin_what_if(body: FlowsheetIn, db: Db) -> TwinWhatIfOut:
    """State of an unsaved flowsheet request, solved by M3 and audited by M5, for the 3D twin. Nothing is stored."""
    try:
        return what_if_state(db, body)
    except (CharacterizationError, PyrolysisError) as e:
        raise as_validation_error(e) from e


@router.post("/twin/sensitivity", response_model=SensitivityOut)
def twin_sensitivity(body: SensitivityIn, db: Db) -> SensitivityOut:
    """One-variable sweep around a request: one M3 solve per value (at most 25). Nothing is stored."""
    try:
        return sensitivity(db, body)
    except SensitivityError as e:
        raise _study_error(e) from e
    except (CharacterizationError, PyrolysisError) as e:
        raise _nested(e, "request") from e


@router.post("/twin/objectives", response_model=G1StateOut)
def twin_objectives(body: G1StateIn, db: Db) -> G1StateOut:
    """G1 objectives and optional constraints of one gasifier state (M8 evaluator). No search is run."""
    try:
        return g1_state(db, body)
    except StudyError as e:
        raise _study_error(e) from e
    except (CharacterizationError, PyrolysisError) as e:
        raise _nested(e, "request") from e
