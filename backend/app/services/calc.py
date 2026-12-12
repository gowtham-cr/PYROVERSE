"""Bridges the engineering calculation engine (M5) and the saved runs of M1–M4.

A saved run is re-solved from its stored inputs (M2 runs as flowsheet route B, M4 runs as route A, D-EC-10), the
recomputed key outputs are compared with the stored outputs, and the engine audits the streams.
"""

from __future__ import annotations

import math
import uuid
from dataclasses import dataclass

from sqlalchemy.orm import Session

from app.core.config import code_version
from app.db.models import SimulationRun
from app.schemas.biomass import BiomassSampleIn
from app.schemas.calc import (
    AdjustmentOut,
    AnomalyCheckOut,
    AnomalyFindingOut,
    AnomalyIn,
    AuditIn,
    AuditOut,
    ComponentOut,
    ElementRowOut,
    EngineStreamOut,
    GasPropertiesOut,
    ImpliedOut,
    MethodDifferenceOut,
    OperationIn,
    OperationOut,
    ReproductionOut,
    UnitBalanceOut,
)
from app.schemas.flowsheet import FlowsheetIn
from app.schemas.gasification import GasificationIn
from app.schemas.pyrolysis import PyrolysisIn
from app.services.biomass import physics_results
from app.services.flowsheet import flowsheet_input
from pyroverse_sim import calc
from pyroverse_sim.calc import streams as st
from pyroverse_sim.calc.balance import Balance
from pyroverse_sim.calc.properties import IAPWS_REFERENCE, METHOD_LABEL, CalcError
from pyroverse_sim.flowsheet import FlowsheetResult, run
from pyroverse_sim.gasification import GasifierInput
from pyroverse_sim.pyrolysis import ProductData, PyrolyzerInput, TemperatureProgramme

TOLERANCES = {
    "mass_relative": calc.MASS_TOL,
    "energy_relative": calc.ENERGY_TOL,
    "cross_check_relative": calc.CROSS_CHECK_TOL,
    "reproduction_relative": 1e-9,
}
ASSUMPTIONS = [
    "Streams are rebuilt from the run's stored inputs with the current code; key outputs are compared with the "
    "stored outputs (D-EC-10).",
    "Each stream is evaluated with the property method of the model that produced it: "
    f"NASA = {METHOD_LABEL['nasa']}; GRI = {METHOD_LABEL['gri']} (D-EC-3).",
    "Energy relative to the complete-combustion products at 25 °C: chemical (HHV) + sensible and latent (D-EC-2).",
    "Missing properties are never estimated; exclusions inherited from the unit models are listed (D-EC-6).",
    "Element flows of unknown-composition products are derived by balance, not measured (D-EC-8).",
]
OP_ASSUMPTIONS = [
    "Ideal-gas mixture; enthalpy independent of pressure; no phase change (D-EC-5).",
    "All inlets evaluated with NASA Glenn data (as M4); differences from another method are listed (D-EC-3).",
    f"Water dew point from the vapour pressure of {IAPWS_REFERENCE}",
]


@dataclass
class Solved:
    run: SimulationRun
    feed: SimulationRun
    char: object
    hv: object
    inp: object
    result: FlowsheetResult
    basis_note: str | None


def _feed(db: Session, feed_run_id: uuid.UUID) -> tuple[SimulationRun, object, object]:
    feed = db.get(SimulationRun, feed_run_id)
    if feed is None or feed.kind != "biomass_characterization":
        raise CalcError("run_id", "the run's feed characterization run no longer exists")
    char, hv = physics_results(BiomassSampleIn(**feed.inputs))
    return feed, char, hv


def solve_run(db: Session, run_id: uuid.UUID) -> Solved:
    row = db.get(SimulationRun, run_id)
    if row is None:
        raise CalcError("run_id", "no saved run with this id")
    note = None
    if row.kind == "flowsheet":
        feed, char, hv, inp = flowsheet_input(db, FlowsheetIn(**row.inputs))
    elif row.kind == "pyrolysis":
        body = PyrolysisIn(**row.inputs)
        feed, char, hv = _feed(db, body.feed_run_id)
        p = body.programme
        pin = PyrolyzerInput(
            programme=TemperatureProgramme(p.t0_c, p.tf_c, p.heating_rate_k_min, p.hold_min),
            feed_rate_kg_h=body.feed_rate_kg_h,
            feed_rate_basis=body.feed_rate_basis,
            pressure_kpa=body.pressure_kpa,
            particle_size_mm=body.particle_size_mm,
            products=ProductData(**body.products.model_dump()),
        )
        inp = calc.route_for_pyrolysis(pin)
    elif row.kind == "gasification":
        body = GasificationIn(**row.inputs)
        feed, char, hv = _feed(db, body.feed_run_id)
        gin = GasifierInput(**body.model_dump(exclude={"name", "feed_run_id"}))
        inp = calc.route_for_gasification(gin, char)
        if gin.feed_rate_kg_h is None:
            note = "The run has no feed rate: flows are per 1 kg/h of dry fuel (with its moisture, as in M4)."
    else:
        raise CalcError("run_id", "the engine audits pyrolysis, gasification and flowsheet runs")
    return Solved(row, feed, char, hv, inp, run(char, hv, inp), note)


# ---- Output mapping ----------------------------------------------------------------------------------------------


def _balance_out(b: Balance) -> UnitBalanceOut:
    return UnitBalanceOut(
        id=b.id,
        name=b.name,
        inlets=b.inlets,
        outlets=b.outlets,
        heat_kw=b.heat_kw,
        heat_note=b.heat_note,
        adjustments=[AdjustmentOut(label=label, kw=v) for label, v in b.adjustments],
        mass_in_kg_h=b.mass_in_kg_h,
        mass_out_kg_h=b.mass_out_kg_h,
        closure_kg_h=b.closure_kg_h,
        mass_residual=b.mass_residual,
        elements=[ElementRowOut(**vars(r)) for r in b.elements] if b.elements else None,
        element_residual=b.element_residual,
        element_note=b.element_note,
        implied=ImpliedOut(**vars(b.implied)) if b.implied else None,
        energy_in_kw=b.energy_in_kw,
        energy_out_kw=b.energy_out_kw,
        energy_residual=b.energy_residual,
        energy_note=b.energy_note,
        passed=b.passed(),
    )


def _stream_out(s: st.Stream, e_ref: float | None, cross_check: bool = True) -> EngineStreamOut:
    """cross_check: compare with the energy the producing model reported (audits; not for operation streams)."""
    el = st.elements(s)
    en = st.energy(s)
    g = st.gas_properties(s)
    ok, why = calc.operable(s)
    rep = s.reported_energy_kw
    diff = abs(en.total_kw - rep) / (e_ref or 1.0) if en.total_kw is not None and rep is not None else None
    agrees = (en.total_kw is None) == (rep is None) and (diff is None or diff <= calc.CROSS_CHECK_TOL)
    if not cross_check:
        agrees = True
    comps = [
        ComponentOut(
            name=name,
            kind=s.components[name].kind,
            method=s.components[name].method,
            mass_kg_h=kg,
            composition_known=st.composition(s.components[name]) is not None,
            provenance=dict(s.components[name].provenance),
        )
        for name, kg in s.flows_kg_h.items()
        if kg > 0
    ]
    return EngineStreamOut(
        id=s.id,
        name=s.name,
        source=s.source,
        target=s.target,
        phase=s.phase,
        temperature_c=s.temperature_c,
        pressure_kpa=s.pressure_kpa,
        mass_kg_h=st.mass_kg_h(s),
        components=comps,
        elements_kg_h=el.flows_kg_h,
        unresolved_kg_h=el.unresolved,
        closure_kg_h=el.closure_kg_h,
        energy_kw=en.total_kw,
        chemical_kw=en.chemical_kw,
        sensible_kw=en.sensible_kw,
        energy_missing=en.missing,
        excluded=en.excluded,
        reported_energy_kw=rep,
        cross_check=diff,
        cross_check_agrees=agrees,
        gas=GasPropertiesOut(**{k: v for k, v in vars(g).items() if k != "mol_h"}) if g else None,
        operable=ok,
        operable_note=why,
    )


# ---- Reproduction of the stored outputs ------------------------------------------------------------------------------


def _close(a: float | None, b: float | None) -> tuple[float | None, bool]:
    """Relative difference; values the API rounded to 10 decimals also pass within 1e-9 absolute."""
    if a is None or b is None:
        return None, a is None and b is None
    d = abs(a - b)
    rel = d / max(abs(a), abs(b)) if max(abs(a), abs(b)) > 0 else 0.0
    return rel, rel <= TOLERANCES["reproduction_relative"] or d <= 1e-9


def _row(name: str, stored: float | None, recomputed: float | None) -> ReproductionOut:
    rel, ok = _close(stored, recomputed)
    return ReproductionOut(quantity=name, stored=stored, recomputed=recomputed, difference=rel, passed=ok)


def _val(q) -> float | None:
    return q["value"] if isinstance(q, dict) else None


def reproduction(s: Solved, streams: list[st.Stream], units: list[calc.UnitSpec]) -> list[ReproductionOut]:
    out = s.run.outputs or {}
    r = s.result
    rows: list[ReproductionOut] = []
    if s.run.kind == "flowsheet":
        now = {x.id: x for x in r.streams}
        for x in out.get("streams", []):
            y = now.get(x["id"])
            rows.append(_row(f"{x['id']} mass flow (kg/h)", x["mass_kg_h"], y.mass_kg_h if y else None))
            rows.append(_row(f"{x['id']} energy (kW)", x["energy_kw"], y.energy_kw if y else None))
    elif s.run.kind == "pyrolysis":
        comp = {**next(x for x in r.streams if x.id == "S4").components_kg_h}
        comp |= next(x for x in r.streams if x.id == "S5").components_kg_h
        keys = {"gas": "pyrolysis gas", "tar": "tar", "char": "char", "unconverted": "unconverted feed"}
        keys |= {"ash": "ash", "water_vapour": "water vapour"}
        for k, name in keys.items():
            rows.append(_row(f"{name} flow (kg/h)", _val(out.get("flows_kg_h", {}).get(k)), comp.get(name)))
        q = next(u for u in units if u.id == "R-201").heat_kw
        rows.append(_row("pyrolyzer heat duty (kW)", _val((out.get("energy") or {}).get("total_kw")), q))
    else:
        syn = next(x for x in streams if x.id == "S2-syngas")
        g = st.gas_properties(syn)
        for k, q in (out.get("composition_dry") or {}).items():
            rows.append(_row(f"{k} dry mole fraction", _val(q), g.y_dry.get(k, 0.0)))
        rows.append(_row("dry gas LHV (MJ/Nm³)", _val(out.get("gas_lhv_mj_nm3")), g.lhv_mj_nm3_dry))
        feed = next(x for x in streams if x.id == "S1")
        dry = st.mass_kg_h(feed) - feed.flows_kg_h.get("moisture", 0.0)
        rows.append(
            _row("dry gas yield (Nm³/kg dry fuel)", _val(out.get("gas_yield_dry_nm3_per_kg")), g.nm3_h_dry / dry)
        )
        q = next(u for u in units if u.id == "R-301").heat_kw
        stored_q = _val(out.get("heat_duty_mj_per_kg"))
        rows.append(_row("gasifier heat duty (MJ/kg dry fuel)", stored_q, q * 3.6 / dry if q is not None else None))
    return rows


# ---- Public API ------------------------------------------------------------------------------------------------------


def audit_run(db: Session, body: AuditIn) -> AuditOut:
    s = solve_run(db, body.run_id)
    streams, units = calc.flowsheet_streams(s.char, s.hv, s.inp, s.result)
    a = calc.audit(streams, units)
    rep = reproduction(s, streams, units)
    reproduced = all(x.passed for x in rep)
    return AuditOut(
        model_id=calc.MODEL_ID,
        model_version=calc.MODEL_VERSION,
        run_id=s.run.id,
        run_kind=s.run.kind,
        run_name=s.run.name,
        run_code_version=s.run.code_version,
        code_version=code_version(),
        feed_name=s.feed.name,
        route=s.result.route,
        basis_note=s.basis_note,
        streams=[_stream_out(x, a.reference_energy_kw) for x in a.streams],
        units=[_balance_out(b) for b in a.units],
        overall=_balance_out(a.overall),
        reference_energy_kw=a.reference_energy_kw,
        reproduction=rep,
        reproduced=reproduced,
        checks_passed=a.checks_passed and reproduced,
        consistent=a.consistent,
        notes=a.notes,
        model_warnings=s.result.warnings,
        tolerances=TOLERANCES,
        assumptions=ASSUMPTIONS,
    )


def operate(db: Session, body: OperationIn) -> OperationOut:
    refs = [(r.run_id, r.stream_id) for r in body.sources]
    if len(set(refs)) != len(refs):
        raise CalcError("sources", "the same stream is chosen twice")
    solved: dict[uuid.UUID, list[st.Stream]] = {}
    inlets: list[st.Stream] = []
    for ref in body.sources:
        if ref.run_id not in solved:
            s = solve_run(db, ref.run_id)
            solved[ref.run_id] = calc.flowsheet_streams(s.char, s.hv, s.inp, s.result)[0]
        found = next((x for x in solved[ref.run_id] if x.id == ref.stream_id), None)
        if found is None:
            raise CalcError("sources", f"run {str(ref.run_id)[:8]} has no stream {ref.stream_id}")
        found.id = f"{str(ref.run_id)[:8]}/{found.id}"
        inlets.append(found)
    if body.operation == "heat":
        if len(inlets) != 1:
            raise CalcError("sources", "heating or cooling takes exactly one stream")
        if body.outlet_temperature_c is None or not math.isfinite(body.outlet_temperature_c):
            raise CalcError("outlet_temperature_c", "enter the outlet temperature")
        r = calc.heat_exchange(inlets[0], body.outlet_temperature_c, body.outlet_pressure_kpa)
    else:
        r = calc.mix(inlets, body.outlet_temperature_c, body.outlet_pressure_kpa)
    ref_e = r.reference_energy_kw
    return OperationOut(
        model_id=calc.MODEL_ID,
        model_version=calc.MODEL_VERSION,
        operation=r.operation,
        label=r.balance.name,
        inlets=[_stream_out(x, ref_e, cross_check=False) for x in r.inlets],
        outlet=_stream_out(r.outlet, ref_e, cross_check=False),
        heat_kw=r.heat_kw,
        balance=_balance_out(r.balance),
        method_differences=[
            MethodDifferenceOut(
                stream=d.stream,
                method=d.method,
                reported_kw=d.reported_kw,
                nasa_kw=d.nasa_kw,
                difference_kw=d.difference_kw,
            )
            for d in r.method_differences
        ],
        reference_energy_kw=ref_e,
        checks_passed=r.checks_passed,
        warnings=r.warnings,
        tolerances={"mass_relative": calc.MASS_TOL, "energy_relative": calc.ENERGY_TOL},
        assumptions=OP_ASSUMPTIONS,
    )


ANOMALY_NOTE = (
    "Physics-based diagnostic checks only (decision A-2): conservation, thermodynamic and validity bounds, "
    "not ML anomaly detection."
)


def check_run_anomalies(db: Session, body: AnomalyIn) -> AnomalyCheckOut:
    """Run deterministic physics-based anomaly checks on any saved M1, M2, M3 or M4 run."""
    row = db.get(SimulationRun, body.run_id)
    if row is None:
        raise CalcError("run_id", "no saved run with this id")
    if row.kind == "biomass_characterization":
        char, hv = physics_results(BiomassSampleIn(**row.inputs))
        rep = calc.check_biomass_anomalies(char, hv)
    else:
        s = solve_run(db, body.run_id)
        streams, units = calc.flowsheet_streams(s.char, s.hv, s.inp, s.result)
        a = calc.audit(streams, units)
        repro = reproduction(s, streams, units)
        rep = calc.check_process_anomalies(a, s.result, reproduced=all(x.passed for x in repro))
    return AnomalyCheckOut(
        model_id=rep.model_id,
        model_version=rep.model_version,
        provenance="engineering_calculation",
        run_id=row.id,
        run_kind=row.kind,
        run_name=row.name,
        status=rep.status,
        checks_evaluated=rep.checks_evaluated,
        findings=[AnomalyFindingOut(**vars(f)) for f in rep.findings],
        note=ANOMALY_NOTE,
    )
