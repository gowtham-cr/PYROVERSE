from typing import Annotated

from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from app.api.deps import get_db
from app.api.v1.flowsheets import as_validation_error
from app.schemas.ml import (
    DatasetsOut,
    HhvPredictIn,
    HhvPredictOut,
    HhvProximatePredictIn,
    HhvProximatePredictOut,
    ModelsOut,
)
from app.services import ml
from pyroverse_sim.biomass import CharacterizationError

router = APIRouter(tags=["ml"])
Db = Annotated[Session, Depends(get_db)]


@router.get("/ml/datasets", response_model=DatasetsOut)
def datasets() -> DatasetsOut:
    """Datasets considered for M7: source, licence, data origin and how each is used (or why not)."""
    return ml.datasets()


@router.get("/ml/models", response_model=ModelsOut)
def models() -> ModelsOut:
    """Tasks with their status; each trained model's card and evaluation report (trains on first call)."""
    return ml.models()


@router.post("/ml/hhv/predict", response_model=HhvPredictOut)
def predict_hhv(body: HhvPredictIn, db: Db) -> HhvPredictOut:
    """ML prediction of HHV (dry basis) from ultimate analysis, with a 90 % interval and a domain check."""
    try:
        return ml.predict_hhv(db, body)
    except CharacterizationError as e:
        raise as_validation_error(e) from e


@router.post("/ml/hhv-proximate/predict", response_model=HhvProximatePredictOut)
def predict_hhv_proximate(body: HhvProximatePredictIn, db: Db) -> HhvProximatePredictOut:
    """ML prediction of HHV (dry basis) from proximate analysis, with a 90 % interval and a domain check."""
    try:
        return ml.predict_hhv_proximate(db, body)
    except CharacterizationError as e:
        raise as_validation_error(e) from e
