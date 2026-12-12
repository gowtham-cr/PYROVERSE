from typing import Annotated

from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from app.api.deps import get_db
from app.api.v1.flowsheets import as_validation_error
from app.schemas.calc import AnomalyCheckOut, AnomalyIn, AuditIn, AuditOut, OperationIn, OperationOut
from app.services.calc import audit_run, check_run_anomalies, operate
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


@router.post("/calc/anomaly", response_model=AnomalyCheckOut)
def anomaly_check(body: AnomalyIn, db: Db) -> AnomalyCheckOut:
    """Physics-based diagnostic anomaly checks on a saved M1, M2, M3 or M4 run (decision A-2)."""
    try:
        return check_run_anomalies(db, body)
    except (CharacterizationError, PyrolysisError) as e:
        raise as_validation_error(e) from e
