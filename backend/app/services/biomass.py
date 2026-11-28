"""Bridges the API schemas and the physics library."""

from dataclasses import asdict

from app.schemas.biomass import BiomassSampleIn, CharacterizationOut, ClosureCheckOut
from app.schemas.envelope import QuantityOut
from pyroverse_sim.biomass import BiomassSample, characterize

PHYSICS_FIELDS = {
    "name", "proximate_basis", "moisture_ar", "volatile_matter", "fixed_carbon", "ash", "ultimate_basis",
    "carbon", "hydrogen", "nitrogen", "sulfur", "oxygen", "closure_tolerance",
}


def run_characterization(sample: BiomassSampleIn) -> CharacterizationOut:
    """Raises pyroverse_sim.biomass.CharacterizationError on invalid input."""
    r = characterize(BiomassSample(**sample.model_dump(include=PHYSICS_FIELDS)))

    def section(d):
        return {b: {k: QuantityOut.from_quantity(q) for k, q in vals.items()} for b, vals in d.items()}

    return CharacterizationOut(
        model_id=r.model_id,
        model_version=r.model_version,
        proximate=section(r.proximate),
        ultimate=section(r.ultimate),
        atomic_ratios={k: QuantityOut.from_quantity(q) for k, q in r.atomic_ratios.items()},
        empirical_formula=r.empirical_formula,
        checks=[ClosureCheckOut(**asdict(c)) for c in r.checks],
        warnings=r.warnings,
        assumptions=r.assumptions,
        references=r.references,
    )
