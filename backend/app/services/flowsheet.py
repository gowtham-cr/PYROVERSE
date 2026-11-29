"""Bridges the flowsheet API and the physics library (M3)."""

from dataclasses import asdict

from sqlalchemy.orm import Session

from app.core.config import code_version
from app.db.models import SimulationRun
from app.schemas.biomass import BiomassSampleIn
from app.schemas.flowsheet import FlowsheetIn, FlowsheetOut, StreamOut, UnitOut
from app.services.biomass import physics_results
from pyroverse_sim.biomass import CharacterizationError
from pyroverse_sim.flowsheet import CharProperties, FlowsheetInput, run
from pyroverse_sim.flowsheet.engine import ENERGY_TOL, MASS_TOL, MODEL_ID
from pyroverse_sim.gasification import GasifierInput
from pyroverse_sim.pyrolysis import ProductData, TemperatureProgramme


def flowsheet_input(db: Session, body: FlowsheetIn):
    """The feed run, its M1 results and the physics input of a flowsheet request (shared with the M5 audit)."""
    feed = db.get(SimulationRun, body.feed_run_id)
    if feed is None or feed.kind != "biomass_characterization":
        raise CharacterizationError("feed_run_id", "no saved biomass characterization run with this id")
    char, hv = physics_results(BiomassSampleIn(**feed.inputs))
    p = body.programme
    inp = FlowsheetInput(
        route=body.route,
        feed_rate_kg_h=body.feed_rate_kg_h,
        feed_rate_basis=body.feed_rate_basis,
        split_to_gasifier=body.split_to_gasifier,
        programme=TemperatureProgramme(p.t0_c, p.tf_c, p.heating_rate_k_min, p.hold_min) if p else None,
        pyrolysis_pressure_kpa=body.pyrolysis_pressure_kpa,
        particle_size_mm=body.particle_size_mm,
        products=ProductData(**body.products.model_dump()),
        gasifier=GasifierInput(**body.gasifier.model_dump()) if body.gasifier else None,
        char=CharProperties(**body.char.model_dump()) if body.char else None,
    )
    return feed, char, hv, inp


def run_flowsheet(db: Session, body: FlowsheetIn) -> FlowsheetOut:
    """Raises CharacterizationError (field may be dotted, e.g. 'gasifier.temperature_c') on invalid input."""
    feed, char, hv, inp = flowsheet_input(db, body)
    r = run(char, hv, inp)
    return FlowsheetOut(
        model_id=r.model_id,
        model_version=r.model_version,
        feed_run_id=feed.id,
        feed_name=feed.name,
        route=r.route,
        description=r.description,
        streams=[StreamOut(**{**asdict(s), "provenance": str(s.provenance)}) for s in r.streams],
        units=[UnitOut(**asdict(u)) for u in r.units],
        mass_in_kg_h=r.mass_in_kg_h,
        mass_out_kg_h=r.mass_out_kg_h,
        mass_residual=r.mass_residual,
        energy_in_kw=r.energy_in_kw,
        energy_out_kw=r.energy_out_kw,
        heat_total_kw=r.heat_total_kw,
        energy_residual=r.energy_residual,
        energy_missing=r.energy_missing,
        sankey_mass=r.sankey_mass,
        sankey_energy=r.sankey_energy,
        checks_passed=r.checks_passed,
        tolerances={"mass_relative": MASS_TOL, "energy_relative_to_feed": ENERGY_TOL},
        warnings=r.warnings,
        assumptions=r.assumptions,
    )


def save_flowsheet_run(db: Session, body: FlowsheetIn) -> SimulationRun:
    """Solve and store. Raises on invalid input (nothing is saved)."""
    result = run_flowsheet(db, body)
    run_row = SimulationRun(
        kind="flowsheet",
        name=body.name,
        status="completed",
        model_id=MODEL_ID,
        model_version=result.model_version,
        code_version=code_version(),
        inputs=body.model_dump(mode="json"),
        outputs=result.model_dump(mode="json"),
    )
    db.add(run_row)
    db.flush()
    return run_row
