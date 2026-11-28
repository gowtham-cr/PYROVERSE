from fastapi import APIRouter
from fastapi.exceptions import RequestValidationError

from app.schemas.biomass import BiomassSampleIn, CharacterizationOut
from app.services.biomass import run_characterization
from pyroverse_sim.biomass import CharacterizationError

router = APIRouter(prefix="/biomass", tags=["biomass"])


def characterization_or_422(sample: BiomassSampleIn) -> CharacterizationOut:
    """Physics validation errors use the same 422 shape as request validation."""
    try:
        return run_characterization(sample)
    except CharacterizationError as e:
        raise RequestValidationError(
            [{"loc": ("body", e.field), "msg": e.message, "type": "characterization_error"}]
        ) from e


@router.post("/characterize", response_model=CharacterizationOut)
def characterize_sample(sample: BiomassSampleIn) -> CharacterizationOut:
    """Calculate bases, ratios and closure checks without saving a run."""
    return characterization_or_422(sample)
