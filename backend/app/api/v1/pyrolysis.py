from typing import Annotated

from fastapi import APIRouter, Depends
from fastapi.exceptions import RequestValidationError
from sqlalchemy.orm import Session

from app.api.deps import get_db
from app.db.models import SimulationRun
from app.schemas.pyrolysis import PyrolysisIn, PyrolysisOut
from app.schemas.run import RunOut
from app.services.pyrolysis import run_pyrolysis, save_pyrolysis_run
from pyroverse_sim.biomass import CharacterizationError
from pyroverse_sim.pyrolysis import PyrolysisError

router = APIRouter(tags=["pyrolysis"])
Db = Annotated[Session, Depends(get_db)]

# Physics fields that live inside the nested programme object in the request body.
_PROGRAMME_FIELDS = {"t0_c", "tf_c", "heating_rate_k_min", "hold_min"}
_PRODUCT_FIELDS = {"gas_composition", "char_hhv_mj_kg", "tar_hhv_mj_kg", "solid_cp_kj_kg_k", "tar_enthalpy_rise_mj_kg"}


def as_validation_error(e: PyrolysisError | CharacterizationError) -> RequestValidationError:
    """Physics validation errors use the same 422 problem format as request validation."""
    if e.field in _PROGRAMME_FIELDS:
        loc = ("body", "programme", e.field)
    elif e.field in _PRODUCT_FIELDS:
        loc = ("body", "products", "gas_composition_mol_pct" if e.field == "gas_composition" else e.field)
    else:
        loc = ("body", e.field)
    return RequestValidationError([{"loc": loc, "msg": e.message, "type": "pyrolysis_error"}])


@router.post("/pyrolysis/simulate", response_model=PyrolysisOut)
def simulate_pyrolysis(body: PyrolysisIn, db: Db) -> PyrolysisOut:
    """Simulate the pyrolyzer for a saved biomass feed without saving a run."""
    try:
        return run_pyrolysis(db, body)
    except (PyrolysisError, CharacterizationError) as e:
        raise as_validation_error(e) from e


@router.post("/runs/pyrolysis", response_model=RunOut, status_code=201)
def create_pyrolysis_run(body: PyrolysisIn, db: Db) -> SimulationRun:
    """Simulate the pyrolyzer and store the result as a reproducible run."""
    try:
        run = save_pyrolysis_run(db, body)
    except (PyrolysisError, CharacterizationError) as e:
        db.rollback()
        raise as_validation_error(e) from e
    db.commit()
    db.refresh(run)
    return run
