from typing import Annotated

from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from app.api.deps import get_db
from app.api.v1.flowsheets import as_validation_error
from app.schemas.calc import AuditIn, AuditOut, OperationIn, OperationOut
from app.services.calc import audit_run, operate
from pyroverse_sim.biomass import CharacterizationError
from pyroverse_sim.pyrolysis import PyrolysisError

router = APIRouter(tags=["calculations"])
Db = Annotated[Session, Depends(get_db)]


@router.post("/calc/audit", response_model=AuditOut)
def audit(body: AuditIn, db: Db) -> AuditOut:
    """Mass, element and energy balances of a saved pyrolysis, gasification or flowsheet run (M5)."""
    try:
        return audit_run(db, body)
    except (CharacterizationError, PyrolysisError) as e:
        raise as_validation_error(e) from e


@router.post("/calc/operations", response_model=OperationOut)
def operation(body: OperationIn, db: Db) -> OperationOut:
    """Mix gas streams of saved runs (adiabatic or to a set temperature), or heat or cool one stream (M5)."""
    try:
        return operate(db, body)
    except (CharacterizationError, PyrolysisError) as e:
        raise as_validation_error(e) from e
