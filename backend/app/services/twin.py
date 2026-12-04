"""Digital Twin (M6): assembles the recomputed state of a saved run, or of an unsaved what-if request, for 3D
playback.

No physics here (architecture §8; MSD docs/methodology/digital-twin.md): a saved run is re-solved from its stored
inputs with the verified models (M5 D-EC-10); a what-if request is solved by M3 exactly as the flowsheet page solves it
(D-DT-9). Both are audited by the M5 engine, and the pyrolyzer's M2 time series is attached.
"""

from __future__ import annotations

import uuid
from dataclasses import asdict, replace

from sqlalchemy.orm import Session

from app.core.config import code_version
from app.schemas.flowsheet import FlowsheetIn, GasifierConditionsIn, SankeyOut
from app.schemas.twin import (
    RepresentationNote,
    TwinMetric,
    TwinOut,
    TwinStream,
    TwinTimeline,
    TwinTotals,
    TwinUnit,
    TwinWhatIfOut,
)
from app.services.calc import Solved, reproduction, solve_run
from app.services.flowsheet import flowsheet_input
from pyroverse_sim import calc
from pyroverse_sim.calc.properties import T_MAX_C, T_MIN_C
from pyroverse_sim.flowsheet import FlowsheetInput, run
from pyroverse_sim.pyrolysis import PyrolyzerInput
from pyroverse_sim.pyrolysis import simulate as simulate_pyrolyzer

MODEL_ID = "twin.virtual"
MODEL_VERSION = "1.1.0"  # 1.1.0 (2026-12-04): what-if states, request, totals and Sankey fields (D-DT-9)
KIND = {"M-102": "splitter", "R-201": "pyrolyzer", "S-202": "separator", "C-205": "transfer", "R-301": "gasifier"}
CONCEPTUAL = "conceptual representation (0-D, drawn uniformly)"
REPRESENTATION = [
    RepresentationNote(
        element="Units",
        badge="Conceptual 0-D units",
        text="Each unit is drawn uniformly at its computed outlet temperature (0-D, well mixed). No spatial field is "
        "computed; the 'simulated spatial result' badge needs the 1-D zone model.",
    ),
    RepresentationNote(
        element="Geometry",
        badge="Conceptual geometry · not to scale",
        text="No scale-up model exists yet (D-6): shapes and sizes carry no meaning.",
    ),
    RepresentationNote(
        element="Gasifier zones",
        badge="Zones conceptual · not simulated",
        text="Drying, pyrolysis, oxidation and reduction zones are an outline only; the 0-D equilibrium has no zones.",
    ),
    RepresentationNote(
        element="Particles",
        badge="Particle density ∝ computed mass flow",
        text="Particle count follows each stream's mass flow relative to the largest; speed is not physical "
        "(velocities need geometry).",
    ),
    RepresentationNote(
        element="Colour",
        badge=f"Temperature scale {T_MIN_C:g}–{T_MAX_C:g} °C",
        text="Fixed scale (matplotlib inferno 0.2–1.0) so runs are comparable.",
    ),
]
ASSUMPTIONS = [
    "The run is re-solved from its stored inputs with the current code and checked against the stored outputs "
    "(M5 D-EC-10); the frontend only plays back this state.",
    "Unit closure (mass, elements, energy) is from the M5 engine audit.",
    "Playback is the M2 kinetic solution along the temperature programme (residence time since entry); the rest of "
    "the plant is steady state.",
]
WHAT_IF_ASSUMPTIONS = [
    "Unsaved what-if state: the request is solved by M3 with the current code, as the process page solves it, and is "
    "never stored (D-DT-9). It is a model result, not a measurement or a live plant reading.",
    *ASSUMPTIONS[1:],
]


def _pct(v) -> float | None:
    return 100.0 * float(v) if v is not None else None


def _metrics(uid: str, u, s, by_id) -> list[TwinMetric]:
    sm = u.summary
    if uid == "R-301":
        g = s.inp.gasifier
        out = [
            TwinMetric(label="Agent", text=g.agent.replace("_", " + ")),
            TwinMetric(label="Equilibrium temperature", value=float(sm["temperature_c"]), unit="°C"),
        ]
        if g.equivalence_ratio is not None:
            out.append(TwinMetric(label="Equivalence ratio", value=g.equivalence_ratio))
        if g.steam_to_biomass is not None:
            out.append(TwinMetric(label="Steam-to-biomass", value=g.steam_to_biomass, unit="kg/kg dry"))
        out += [
            TwinMetric(label="H₂ (dry)", value=_pct(sm["h2_dry"]), unit="mol%"),
            TwinMetric(label="CO (dry)", value=_pct(sm["co_dry"]), unit="mol%"),
            TwinMetric(label="CO₂ (dry)", value=_pct(sm["co2_dry"]), unit="mol%"),
            TwinMetric(label="CH₄ (dry)", value=_pct(sm["ch4_dry"]), unit="mol%"),
            TwinMetric(label="Dry gas LHV", value=float(sm["gas_lhv_mj_nm3"]), unit="MJ/Nm³"),
            TwinMetric(label="Dry gas flow", value=float(sm["dry_gas_nm3_h"]), unit="Nm³/h"),
            TwinMetric(label="Carbon conversion", value=_pct(sm["carbon_conversion"]), unit="%"),
            TwinMetric(label="Cold gas efficiency (LHV)", value=_pct(sm.get("cold_gas_efficiency_lhv")), unit="%"),
        ]
        return out
    if uid == "R-201":
        p = s.inp.programme
        return [
            TwinMetric(label="Final temperature", value=p.tf_c, unit="°C"),
            TwinMetric(label="Heating rate", value=p.heating_rate_k_min, unit="K/min"),
            TwinMetric(label="Hold time", value=p.hold_min, unit="min"),
            TwinMetric(label="Conversion (daf)", value=_pct(sm["conversion"]), unit="%"),
            TwinMetric(label="Gas", value=float(sm["gas_kg_h"]), unit="kg/h"),
            TwinMetric(label="Tar (incl. reaction water)", value=float(sm["tar_kg_h"]), unit="kg/h"),
            TwinMetric(label="Char", value=float(sm["char_kg_h"]), unit="kg/h"),
        ]
    if uid == "S-202":
        return [TwinMetric(label=by_id[o].name, value=by_id[o].mass_kg_h, unit="kg/h") for o in u.outlets]
    if uid == "C-205":
        i, o = by_id[u.inlets[0]], by_id[u.outlets[0]]
        return [
            TwinMetric(label="Inlet temperature", value=float(i.temperature_c), unit="°C"),
            TwinMetric(label="Outlet temperature", value=float(o.temperature_c), unit="°C"),
        ]
    if uid == "M-102":
        return [TwinMetric(label="Fraction to gasifier", value=float(sm["fraction_to_gasifier"]))]
    return []


def _timeline(s) -> tuple[TwinTimeline | None, str | None]:
    inp = s.inp
    if inp.programme is None:
        return None, "No computed time series: the equilibrium gasifier (M4) is time-independent."
    rate = inp.feed_rate_kg_h * (1 - inp.split_to_gasifier) if inp.route == "D" else inp.feed_rate_kg_h
    products = inp.products if inp.route != "C" else replace(inp.products, char_hhv_mj_kg=inp.char.hhv_mj_kg)
    r = simulate_pyrolyzer(
        s.char,
        s.hv,
        PyrolyzerInput(
            inp.programme, rate, inp.feed_rate_basis, inp.pyrolysis_pressure_kpa, inp.particle_size_mm, products
        ),
    )
    pyro = next(u for u in s.result.units if u.id == "R-201")
    final = {k: r.flows_kg_h[k].value for k in ("gas", "tar", "char")}
    flowsheet = {k: float(pyro.summary[f"{k}_kg_h"]) for k in ("gas", "tar", "char")}
    consistent = all(abs(final[k] - flowsheet[k]) <= 1e-9 * max(abs(flowsheet[k]), 1e-12) for k in final)
    return (
        TwinTimeline(
            unit_id="R-201",
            source=f"{r.model_id} {r.model_version}: {r.kinetic_set.label}",
            t_min=[t / 60.0 for t in r.t_s],
            temperature_c=list(map(float, r.temperature_c)),
            fractions={k: list(map(float, v)) for k, v in r.fractions.items()},
            consistent=consistent,
            note="Residence time since the feed entered the pyrolyzer, from the M2 kinetic solution "
            f"({len(r.t_s)} computed points); values between points are interpolated for display only.",
        ),
        None,
    )


def request_from_input(name: str, feed_run_id: uuid.UUID, inp: FlowsheetInput) -> FlowsheetIn:
    """The flowsheet request that M3 solves to this input (an M4 run as route A, an M2 run as route B, D-EC-10)."""
    g = inp.gasifier
    return FlowsheetIn(
        name=name,
        feed_run_id=feed_run_id,
        route=inp.route,
        feed_rate_kg_h=inp.feed_rate_kg_h,
        feed_rate_basis=inp.feed_rate_basis,
        split_to_gasifier=inp.split_to_gasifier,
        programme=asdict(inp.programme) if inp.programme else None,
        pyrolysis_pressure_kpa=inp.pyrolysis_pressure_kpa,
        particle_size_mm=inp.particle_size_mm,
        products=asdict(inp.products),
        gasifier={k: v for k, v in asdict(g).items() if k in GasifierConditionsIn.model_fields} if g else None,
        char=asdict(inp.char) if inp.char else None,
    )


def _assemble(s: Solved) -> tuple[dict, list, list]:
    """Fields shared by saved and what-if states, and the M5 streams and specs (for the reproduction check)."""
    streams, specs = calc.flowsheet_streams(s.char, s.hv, s.inp, s.result)
    a = calc.audit(streams, specs)
    r = s.result
    by_id = {x.id: x for x in r.streams}
    bal = {b.id: b for b in a.units}
    units = []
    for u in r.units:
        outs = {float(by_id[o].temperature_c) for o in u.outlets}
        t = outs.pop() if len(outs) == 1 else None
        b = bal[u.id]
        units.append(
            TwinUnit(
                id=u.id,
                name=u.name,
                kind=KIND.get(u.id, "unit"),
                temperature_c=t,
                temperature_note="outlet temperature (0-D, well mixed)" if t is not None else "outlets differ",
                heat_kw=float(u.heat_kw) if u.heat_kw is not None else None,
                inlets=list(u.inlets),
                outlets=list(u.outlets),
                metrics=_metrics(u.id, u, s, by_id),
                mass_residual=b.mass_residual,
                element_residual=b.element_residual,
                energy_residual=b.energy_residual,
                passed=b.passed(),
                representation=CONCEPTUAL,
            )
        )
    twin_streams = [
        TwinStream(
            id=x.id,
            name=x.name,
            source=x.source,
            target=x.target,
            kind=x.kind,
            mass_kg_h=float(x.mass_kg_h),
            temperature_c=float(x.temperature_c),
            energy_kw=float(x.energy_kw) if x.energy_kw is not None else None,
            components_kg_h={
                k: float(v) for k, v in sorted(x.components_kg_h.items(), key=lambda kv: -kv[1])[:6] if v > 0
            },
        )
        for x in r.streams
    ]
    timeline, t_note = _timeline(s)
    fields = {
        "model_id": MODEL_ID,
        "model_version": MODEL_VERSION,
        "route": r.route,
        "description": r.description,
        "feed_name": s.feed.name,
        "code_version": code_version(),
        "checks_passed": a.checks_passed and (timeline is None or timeline.consistent),
        "units": units,
        "streams": twin_streams,
        "timeline": timeline,
        "timeline_note": t_note,
        "temperature_scale_c": (T_MIN_C, T_MAX_C),
        "representation": REPRESENTATION,
        "warnings": r.warnings,
        "totals": TwinTotals(
            mass_in_kg_h=r.mass_in_kg_h,
            mass_out_kg_h=r.mass_out_kg_h,
            mass_residual=r.mass_residual,
            energy_in_kw=r.energy_in_kw,
            energy_out_kw=r.energy_out_kw,
            heat_total_kw=r.heat_total_kw,
            energy_residual=r.energy_residual,
            energy_missing=list(r.energy_missing),
        ),
        "sankey_mass": SankeyOut(**r.sankey_mass),
        "sankey_energy": SankeyOut(**r.sankey_energy) if r.sankey_energy else None,
    }
    return fields, streams, specs


def twin_state(db: Session, run_id: uuid.UUID) -> TwinOut:
    s = solve_run(db, run_id)
    fields, streams, specs = _assemble(s)
    reproduced = all(x.passed for x in reproduction(s, streams, specs))
    request = (
        FlowsheetIn(**s.run.inputs) if s.run.kind == "flowsheet" else request_from_input(s.run.name, s.feed.id, s.inp)
    )
    return TwinOut(
        **{**fields, "checks_passed": fields["checks_passed"] and reproduced},
        run_id=s.run.id,
        run_kind=s.run.kind,
        run_name=s.run.name,
        run_code_version=s.run.code_version,
        basis_note=s.basis_note,
        reproduced=reproduced,
        assumptions=ASSUMPTIONS,
        request=request,
    )


def what_if_state(db: Session, body: FlowsheetIn) -> TwinWhatIfOut:
    """Solve an unsaved request (D-DT-9). Raises CharacterizationError or PyrolysisError on invalid input."""
    feed, char, hv, inp = flowsheet_input(db, body)
    s = Solved(None, feed, char, hv, inp, run(char, hv, inp), None)  # type: ignore[arg-type]  # no saved run
    fields, _, _ = _assemble(s)
    return TwinWhatIfOut(**fields, assumptions=WHAT_IF_ASSUMPTIONS, request=body, feed_run_id=feed.id)
