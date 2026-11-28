"""Persisting runs. Shared by the synchronous API and background jobs."""

from sqlalchemy.orm import Session

from app.core.config import code_version
from app.db.models import SimulationRun
from app.schemas.biomass import BiomassSampleIn
from app.services.biomass import run_characterization


def save_biomass_run(db: Session, sample: BiomassSampleIn) -> SimulationRun:
    """Characterize and store. Raises CharacterizationError on invalid input (nothing is saved)."""
    result = run_characterization(sample)
    run = SimulationRun(
        kind="biomass_characterization",
        name=sample.name,
        status="completed",
        model_id=result.model_id,
        model_version=result.model_version,
        code_version=code_version(),
        inputs=sample.model_dump(mode="json"),
        outputs=result.model_dump(mode="json"),
    )
    db.add(run)
    db.flush()
    return run
