"""Bridges the gasification API and the physics library (M4)."""

from sqlalchemy.orm import Session

from app.core.config import code_version
from app.db.models import SimulationRun
from app.schemas.biomass import BiomassSampleIn
from app.schemas.envelope import QuantityOut
from app.schemas.gasification import BalanceOut, GasificationIn, GasificationOut
from app.services.biomass import physics_results
from pyroverse_sim.biomass import CharacterizationError
from pyroverse_sim.gasification import T_MAX_C, T_MIN_C, GasifierInput, simulate


def _q(q):
    return QuantityOut.from_quantity(q) if q is not None else None


def _qd(d):
    return {k: QuantityOut.from_quantity(v) for k, v in d.items()}


def run_gasification(db: Session, body: GasificationIn) -> GasificationOut:
    """Raises CharacterizationError on invalid input."""
    feed = db.get(SimulationRun, body.feed_run_id)
    if feed is None or feed.kind != "biomass_characterization":
        raise CharacterizationError("feed_run_id", "no saved biomass characterization run with this id")
    char, hv = physics_results(BiomassSampleIn(**feed.inputs))
    params = body.model_dump(exclude={"name", "feed_run_id"})
    r = simulate(char, hv, GasifierInput(**params))
    return GasificationOut(
        model_id=r.model_id,
        model_version=r.model_version,
        feed_run_id=feed.id,
        feed_name=feed.name,
        temperature_c=QuantityOut.from_quantity(r.temperature_c),
        composition_wet=_qd(r.composition_wet),
        composition_dry=_qd(r.composition_dry),
        composition_dry_n2_free=_qd(r.composition_dry_n2_free),
        gas_yield_dry_nm3_per_kg=QuantityOut.from_quantity(r.gas_yield_dry_nm3_per_kg),
        gas_lhv_mj_nm3=QuantityOut.from_quantity(r.gas_lhv_mj_nm3),
        gas_hhv_mj_nm3=QuantityOut.from_quantity(r.gas_hhv_mj_nm3),
        carbon_conversion=QuantityOut.from_quantity(r.carbon_conversion),
        char_kg_per_kg=QuantityOut.from_quantity(r.char_kg_per_kg),
        cold_gas_efficiency_lhv=_q(r.cold_gas_efficiency_lhv),
        cold_gas_efficiency_hhv=_q(r.cold_gas_efficiency_hhv),
        heat_duty_mj_per_kg=_q(r.heat_duty_mj_per_kg),
        heat_duty_kw=_q(r.heat_duty_kw),
        flows=_qd(r.flows_kg_h),
        balance=BalanceOut(
            mass_in_kg_per_kg=r.mass_in_kg_per_kg,
            mass_out_kg_per_kg=r.mass_out_kg_per_kg,
            mass_residual_kg_per_kg=r.mass_residual_kg_per_kg,
            element_residual=r.element_residual,
            post_check_kj=r.post_check_kj,
        ),
        stoichiometric_o2_mol_per_kg=r.stoichiometric_o2_mol_per_kg,
        sweep=r.sweep,
        feed_heating_value_method=hv.method,
        temperature_limits_c=(T_MIN_C, T_MAX_C),
        warnings=r.warnings,
        assumptions=r.assumptions,
        missing=r.missing,
        references=r.references,
    )


def save_gasification_run(db: Session, body: GasificationIn) -> SimulationRun:
    """Simulate and store. Raises on invalid input (nothing is saved)."""
    result = run_gasification(db, body)
    run = SimulationRun(
        kind="gasification",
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
