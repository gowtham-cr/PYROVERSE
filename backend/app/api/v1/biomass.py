from fastapi import APIRouter
from fastapi.exceptions import RequestValidationError

from app.schemas.biomass import BiomassSampleIn, CharacterizationOut
from app.services.biomass import run_characterization
from pyroverse_sim.biomass import CharacterizationError

router = APIRouter(prefix="/biomass", tags=["biomass"])


def as_validation_error(e: CharacterizationError) -> RequestValidationError:
    """Physics validation errors use the same 422 problem format as request validation."""
    return RequestValidationError([{"loc": ("body", e.field), "msg": e.message, "type": "characterization_error"}])


def characterization_or_422(sample: BiomassSampleIn) -> CharacterizationOut:
    try:
        return run_characterization(sample)
    except CharacterizationError as e:
        raise as_validation_error(e) from e


@router.post("/characterize", response_model=CharacterizationOut)
def characterize_sample(sample: BiomassSampleIn) -> CharacterizationOut:
    """Calculate bases, ratios and closure checks without saving a run."""
    return characterization_or_422(sample)
