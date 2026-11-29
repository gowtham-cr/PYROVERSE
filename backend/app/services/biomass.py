"""Bridges the API schemas and the physics library."""

from dataclasses import asdict

from app.schemas.biomass import BiomassSampleIn, CharacterizationOut, ClosureCheckOut, HeatingValueOut
from app.schemas.envelope import QuantityOut
from app.services.feedstocks import differing_fields, get_record
from pyroverse_sim.biomass import (
    BiomassSample,
    CharacterizationError,
    CharacterizationResult,
    HeatingValueInput,
    HeatingValueResult,
    characterize,
    heating_value,
)

PHYSICS_FIELDS = {
    "name",
    "proximate_basis",
    "moisture_ar",
    "volatile_matter",
    "fixed_carbon",
    "ash",
    "ultimate_basis",
    "carbon",
    "hydrogen",
    "nitrogen",
    "sulfur",
    "oxygen",
    "closure_tolerance",
}


def physics_results(sample: BiomassSampleIn) -> tuple[CharacterizationResult, HeatingValueResult]:
    """Characterization and heating value of a sample (physics objects, for downstream units)."""
    r = characterize(BiomassSample(**sample.model_dump(include=PHYSICS_FIELDS)))
    hv = heating_value(
        HeatingValueInput(
            hhv_measured=sample.hhv_measured_mj_kg,
            hhv_basis=sample.hhv_basis,
            hhv_condition=sample.hhv_condition,
            estimate_method=sample.hhv_estimate_method,
        ),
        r,
    )
    return r, hv


def run_characterization(sample: BiomassSampleIn) -> CharacterizationOut:
    """Raises pyroverse_sim.biomass.CharacterizationError on invalid input."""
    library_notes: list[str] = []
    library_warnings: list[str] = []
    if sample.feedstock_id is not None:
        record = get_record(sample.feedstock_id)
        if record is None:
            raise CharacterizationError("feedstock_id", f"no feedstock library record '{sample.feedstock_id}'")
        changed = differing_fields(record, sample.model_dump())
        library_notes.append(
            f"Composition loaded from library record '{record.id}' ({record.reference.key}, {record.location})."
        )
        if changed:
            library_warnings.append(
                f"Inputs differ from library record '{record.label}' in: {', '.join(changed)}. "
                "This result is not the published composition."
            )

    r, hv = physics_results(sample)

    def section(d):
        return {b: {k: QuantityOut.from_quantity(q) for k, q in vals.items()} for b, vals in d.items()}

    def by_basis(d):
        return {b: QuantityOut.from_quantity(q) for b, q in d.items()}

    hv_notes = [f"HHV source: {sample.hhv_source}"] if sample.hhv_source and hv.method == "measured" else []

    return CharacterizationOut(
        model_id=r.model_id,
        model_version=r.model_version,
        proximate=section(r.proximate),
        ultimate=section(r.ultimate),
        atomic_ratios={k: QuantityOut.from_quantity(q) for k, q in r.atomic_ratios.items()},
        empirical_formula=r.empirical_formula,
        checks=[ClosureCheckOut(**asdict(c)) for c in r.checks],
        warnings=library_warnings + r.warnings,
        assumptions=r.assumptions + library_notes,
        references=r.references,
        heating_value=HeatingValueOut(
            method=hv.method,
            hhv_constant_volume=by_basis(hv.hhv_constant_volume),
            hhv_constant_pressure=by_basis(hv.hhv_constant_pressure),
            lhv_constant_pressure=by_basis(hv.lhv_constant_pressure),
            estimate_comparison=QuantityOut.from_quantity(hv.estimate_comparison) if hv.estimate_comparison else None,
            published_error=hv.published_error,
            models=hv.models,
            warnings=hv.warnings,
            notes=hv_notes + hv.notes,
            assumptions=hv.assumptions,
            references=hv.references,
        ),
    )
