"""Bridges the pyrolysis API and the physics library (M2)."""

from sqlalchemy.orm import Session

from app.core.config import code_version
from app.db.models import SimulationRun
from app.schemas.biomass import BiomassSampleIn
from app.schemas.envelope import QuantityOut
from app.schemas.pyrolysis import EnergyOut, KineticSetOut, PyrolysisIn, PyrolysisOut, ReactionOut, SeriesOut
from app.services.biomass import physics_results
from pyroverse_sim.pyrolysis import ProductData, PyrolysisError, PyrolyzerInput, TemperatureProgramme, simulate


def _q(q):
    return QuantityOut.from_quantity(q) if q is not None else None


def run_pyrolysis(db: Session, body: PyrolysisIn) -> PyrolysisOut:
    """Raises PyrolysisError or CharacterizationError on invalid input."""
    feed = db.get(SimulationRun, body.feed_run_id)
    if feed is None or feed.kind != "biomass_characterization":
        raise PyrolysisError("feed_run_id", "no saved biomass characterization run with this id")
    sample = BiomassSampleIn(**feed.inputs)
    char, hv = physics_results(sample)

    p = body.programme
    r = simulate(
        char,
        hv,
        PyrolyzerInput(
            programme=TemperatureProgramme(p.t0_c, p.tf_c, p.heating_rate_k_min, p.hold_min),
            feed_rate_kg_h=body.feed_rate_kg_h,
            feed_rate_basis=body.feed_rate_basis,
            pressure_kpa=body.pressure_kpa,
            particle_size_mm=body.particle_size_mm,
            products=ProductData(**body.products.model_dump()),
        ),
    )
    k = r.kinetic_set
    e = r.energy
    return PyrolysisOut(
        model_id=r.model_id,
        model_version=r.model_version,
        feed_run_id=feed.id,
        feed_name=feed.name,
        series=SeriesOut(t_min=[t / 60 for t in r.t_s], temperature_c=r.temperature_c, **r.fractions),
        yields_daf={key: QuantityOut.from_quantity(q) for key, q in r.yields_daf.items()},
        flows_kg_h={key: QuantityOut.from_quantity(q) for key, q in r.flows_kg_h.items()},
        mass_balance_residual_kg_h=r.mass_balance_residual_kg_h,
        energy=EnergyOut(
            drying_kw=_q(e.drying_kw),
            reaction_25c_kw=_q(e.reaction_25c_kw),
            reaction_25c_mj_per_kg_converted=_q(e.reaction_25c_mj_per_kg_converted),
            sensible_kw=_q(e.sensible_kw),
            total_kw=_q(e.total_kw),
            gas_hhv_mj_kg=_q(e.gas_hhv_mj_kg),
            missing=e.missing,
        ),
        conversion_outside_fitted=r.conversion_outside_fitted,
        kinetics=KineticSetOut(
            id=k.id,
            version=k.version,
            label=k.label,
            citation=k.citation,
            location=k.location,
            material=k.material,
            fitted_range_c=k.fitted_range_c,
            investigated_range_c=k.investigated_range_c,
            kinetic_control_below_c=k.kinetic_control_below_c,
            reactions=[
                ReactionOut(
                    product=x.product,
                    a_printed=x.a_printed,
                    a_unit_printed=x.a_unit_printed,
                    a_per_s=x.a_per_s,
                    e_kj_mol=x.e_kj_mol,
                    e_ci90_kj_mol=x.e_ci90_kj_mol,
                )
                for x in k.reactions
            ],
        ),
        feed_heating_value_method=hv.method,
        warnings=r.warnings,
        assumptions=r.assumptions,
        references=r.references,
    )


def save_pyrolysis_run(db: Session, body: PyrolysisIn) -> SimulationRun:
    """Simulate and store. Raises on invalid input (nothing is saved)."""
    result = run_pyrolysis(db, body)
    run = SimulationRun(
        kind="pyrolysis",
        name=body.name,
        status="completed",
        model_id=result.model_id,
        model_version=result.model_version,
        code_version=code_version(),
        inputs=body.model_dump(mode="json"),
        outputs=result.model_dump(mode="json"),
    )
    db.add(run)
    db.flush()
    return run
