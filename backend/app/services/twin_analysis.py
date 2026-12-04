"""Digital Twin analyses of one state (MSD docs/methodology/digital-twin.md D-DT-10, D-DT-11): a one-variable
sensitivity sweep, each point a separate M3 solve, and the G1 objectives and constraints of a gasifier state from the
M8 evaluator (two-call evaluation, MSD optimization.md §11.1). No physics and no search here.
"""

from __future__ import annotations

import math
from dataclasses import replace

from sqlalchemy.orm import Session

from app.schemas.flowsheet import FlowsheetIn
from app.schemas.twin import (
    G1Constraint,
    G1Objective,
    G1StateIn,
    G1StateOut,
    SensitivityIn,
    SensitivityOut,
    SensitivityOutput,
    SensitivityPoint,
)
from app.services.feedstocks import differing_fields, get_record
from app.services.flowsheet import flowsheet_input
from pyroverse_opt.evaluate import G1_AGENTS, FixedInputs, StudyFeed, evaluate
from pyroverse_opt.problems import DEFAULT_BOUNDS, OBJECTIVES, SCALES, Constraints, G1Problem, StudyError, study_labels
from pyroverse_sim.biomass import CharacterizationError
from pyroverse_sim.flowsheet import FlowsheetInput, run
from pyroverse_sim.pyrolysis import PyrolysisError

# ---- Sensitivity (D-DT-10) ---------------------------------------------------------------------------------------

VARIABLES: dict[str, tuple[str, str]] = {
    "gasifier.temperature_c": ("Gasifier temperature", "°C"),
    "gasifier.equivalence_ratio": ("Equivalence ratio", ""),
    "gasifier.steam_to_biomass": ("Steam-to-biomass ratio", "kg/kg dry"),
    "programme.tf_c": ("Pyrolysis final temperature", "°C"),
    "programme.heating_rate_k_min": ("Pyrolysis heating rate", "K/min"),
    "programme.hold_min": ("Pyrolysis hold time", "min"),
    "feed_rate_kg_h": ("Feed rate", "kg/h"),
    "split_to_gasifier": ("Fraction of feed to the gasifier", ""),
}
PERCENT = {"h2_dry", "co_dry", "co2_dry", "ch4_dry", "carbon_conversion", "cold_gas_efficiency_lhv", "conversion"}
OUTPUTS: list[SensitivityOutput] = [
    SensitivityOutput(id="R-301.temperature_c", label="Gasifier temperature", unit="°C", unit_id="R-301"),
    SensitivityOutput(id="R-301.h2_dry", label="H₂ (dry)", unit="mol%", unit_id="R-301"),
    SensitivityOutput(id="R-301.co_dry", label="CO (dry)", unit="mol%", unit_id="R-301"),
    SensitivityOutput(id="R-301.co2_dry", label="CO₂ (dry)", unit="mol%", unit_id="R-301"),
    SensitivityOutput(id="R-301.ch4_dry", label="CH₄ (dry)", unit="mol%", unit_id="R-301"),
    SensitivityOutput(id="R-301.gas_lhv_mj_nm3", label="Dry gas LHV", unit="MJ/Nm³", unit_id="R-301"),
    SensitivityOutput(id="R-301.dry_gas_nm3_h", label="Dry gas flow", unit="Nm³/h", unit_id="R-301"),
    SensitivityOutput(id="R-301.carbon_conversion", label="Carbon conversion", unit="%", unit_id="R-301"),
    SensitivityOutput(id="R-301.cold_gas_efficiency_lhv", label="Cold gas efficiency (LHV)", unit="%", unit_id="R-301"),
    SensitivityOutput(id="R-301.heat_kw", label="Gasifier heat duty", unit="kW", unit_id="R-301"),
    SensitivityOutput(id="R-201.conversion", label="Pyrolysis conversion (daf)", unit="%", unit_id="R-201"),
    SensitivityOutput(id="R-201.gas_kg_h", label="Pyrolysis gas", unit="kg/h", unit_id="R-201"),
    SensitivityOutput(id="R-201.tar_kg_h", label="Tar (incl. reaction water)", unit="kg/h", unit_id="R-201"),
    SensitivityOutput(id="R-201.char_kg_h", label="Char", unit="kg/h", unit_id="R-201"),
    SensitivityOutput(id="R-201.heat_kw", label="Pyrolyzer heat duty", unit="kW", unit_id="R-201"),
    SensitivityOutput(id="plant.heat_total_kw", label="Total external heat", unit="kW", unit_id=None),
]
SENSITIVITY_NOTES = [
    "Each point is a separate steady-state solve by M3 (with M2 and M4 inside it) with every other input held at the "
    "request's value; values between points are not computed.",
    "A point the models refuse (outside their validated or accepted range) is shown as refused with the model's "
    "reason; it is never extrapolated.",
    "Model results, not measurements: the equilibrium gasifier (M4) gives the thermodynamic limit, and M2 uses one "
    "literature kinetic set (D-7: not experimentally validated in PYROVERSE).",
]


class SensitivityError(ValueError):
    def __init__(self, field: str, message: str) -> None:
        super().__init__(f"{field}: {message}")
        self.field = field
        self.message = message


def _apply(inp: FlowsheetInput, variable: str, value: float) -> FlowsheetInput:
    section, _, name = variable.rpartition(".")
    if not section:
        return replace(inp, **{name: value})
    return replace(inp, **{section: replace(getattr(inp, section), **{name: value})})


def _base_value(body: FlowsheetIn, variable: str) -> float | None:
    section, _, name = variable.rpartition(".")
    obj = getattr(body, section) if section else body
    return getattr(obj, name) if obj is not None else None


def _check_variable(body: FlowsheetIn, variable: str) -> None:
    section, _, name = variable.rpartition(".")
    if section == "gasifier" and body.gasifier is None:
        raise SensitivityError("variable", f"route {body.route} has no gasifier")
    if section == "programme" and body.programme is None:
        raise SensitivityError("variable", f"route {body.route} has no pyrolyzer temperature programme")
    if variable == "split_to_gasifier" and body.route != "D":
        raise SensitivityError("variable", "the split fraction exists only on route D")
    g = body.gasifier
    if variable == "gasifier.temperature_c" and g is not None and g.temperature_mode != "specified":
        raise SensitivityError("variable", "the gasifier temperature is computed in adiabatic mode, not an input")
    if variable == "gasifier.equivalence_ratio" and g is not None and g.agent == "steam":
        raise SensitivityError("variable", "steam gasification has no equivalence ratio")
    if variable == "gasifier.steam_to_biomass" and g is not None and g.agent in ("air", "oxygen"):
        raise SensitivityError("variable", f"{g.agent} gasification has no steam-to-biomass ratio")


def _outputs(result, catalogue: list[SensitivityOutput]) -> dict[str, float | None]:
    units = {u.id: u for u in result.units}
    out: dict[str, float | None] = {}
    for o in catalogue:
        if o.unit_id is None:
            out[o.id] = float(result.heat_total_kw) if result.heat_total_kw is not None else None
            continue
        u = units[o.unit_id]
        key = o.id.split(".", 1)[1]
        v = u.heat_kw if key == "heat_kw" else u.summary.get(key)
        out[o.id] = None if v is None else float(v) * (100.0 if key in PERCENT else 1.0)
    return out


def sensitivity(db: Session, body: SensitivityIn) -> SensitivityOut:
    """Raises SensitivityError, CharacterizationError or PyrolysisError when the sweep itself cannot run."""
    req = body.request
    _check_variable(req, body.variable)
    for i, v in enumerate(body.values):
        if not math.isfinite(v):
            raise SensitivityError(f"values.{i}", "must be a finite number")
    _, char, hv, inp = flowsheet_input(db, req)
    base = run(char, hv, inp)  # the request itself must solve: a sweep is around a valid state
    present = {u.id for u in base.units}
    catalogue = [o for o in OUTPUTS if o.unit_id is None or o.unit_id in present]
    points = []
    for v in body.values:
        try:
            r = run(char, hv, _apply(inp, body.variable, v))
        except (CharacterizationError, PyrolysisError) as e:
            points.append(SensitivityPoint(value=v, outcome="refused", detail=f"{e.field}: {e.message}"))
            continue
        except Exception as e:  # noqa: BLE001 — reported per point, never hidden
            points.append(SensitivityPoint(value=v, outcome="failed", detail=f"{type(e).__name__}: {e}"))
            continue
        points.append(
            SensitivityPoint(value=v, outcome="ok", checks_passed=r.checks_passed, outputs=_outputs(r, catalogue))
        )
    label, unit = VARIABLES[body.variable]
    notes = list(SENSITIVITY_NOTES)
    if hv is not None and hv.method == "channiwala_parikh_2002":
        notes.append(
            "The feed HHV is the Channiwala & Parikh estimate: energy results (LHV-based efficiency, heat duties) "
            "inherit its uncertainty."
        )
    return SensitivityOut(
        variable=body.variable,
        label=label,
        unit=unit,
        base_value=_base_value(req, body.variable),
        model=f"{base.model_id} {base.model_version}",
        outputs=catalogue,
        points=points,
        notes=notes,
    )


# ---- G1 objectives and constraints of one state (D-DT-11) --------------------------------------------------------

G1_NOTES = [
    "Objectives and constraints of this one state only, from the M8 G1 evaluator (M4 direct, M3 route A and the M5 "
    "audit must agree). No optimization search is run: the search settings are not yet approved (MSD optimization.md "
    "§6, §7).",
    "Constraint thresholds have no defaults (D-OP-29): only the ones entered are checked. Violations are scaled by the "
    "fixed scales of §5.",
]
CONSTRAINT_INFO = {
    "C-G1": ("Carbon conversion at least", "1", "carbon_conversion", "min_carbon_conversion"),
    "C-G2": ("External heat demand Q at most", "MJ/kg dry fuel", "q", "max_heat_mj_per_kg"),
    "C-G2 (lower)": ("External heat demand Q at least", "MJ/kg dry fuel", "q", "min_heat_mj_per_kg"),
    "C-G3": ("Dry gas LHV at least", "MJ/Nm³", "gas_lhv_mj_nm3", "min_gas_lhv_mj_nm3"),
}


def _scanned_feed(feed_inputs: dict) -> str | None:
    """The library record id if the feed is a robustness-scan feed exactly as published (§3.4), else None."""
    rid = feed_inputs.get("feedstock_id")
    record = get_record(rid) if rid else None
    if record is None or differing_fields(record, feed_inputs):
        return None
    return rid


def g1_state(db: Session, body: G1StateIn) -> G1StateOut:
    """Raises StudyError (field dotted from the body) when the state is not a G1 state."""
    req = body.request
    g = req.gasifier
    if req.route != "A" or g is None:
        raise StudyError("request.route", "the G1 study is the gasifier alone (route A, or a saved gasification run)")
    if g.temperature_mode != "specified":
        raise StudyError("request.gasifier.temperature_mode", "G1 varies a specified gasifier temperature (§3.1)")
    if g.agent not in G1_AGENTS:
        raise StudyError("request.gasifier.agent", f"G1 v1 uses {' or '.join(G1_AGENTS)} only (D-OP-28)")
    if g.pressure_kpa != 101.325 or g.agent_temperature_c != 25.0:
        raise StudyError("request.gasifier", "G1 v1 is fixed at 101.325 kPa with the agent at 25 °C (D-OP-28)")
    if g.temperature_c is None or g.equivalence_ratio is None:
        raise StudyError("request.gasifier", "give the gasifier temperature and equivalence ratio")
    feed_run, char, hv, _ = flowsheet_input(db, req)
    try:
        feed = StudyFeed(char, hv)
    except ValueError as e:
        raise StudyError("request.feed_run_id", str(e)) from e
    fixed = FixedInputs(g.agent, g.pressure_kpa, g.agent_temperature_c, g.ash_cp_kj_kg_k)
    c = body.constraints
    problem = G1Problem(fixed, constraints=Constraints(**c.model_dump()))  # StudyError fields match the body
    t, er = float(g.temperature_c), float(g.equivalence_ratio)
    ev = evaluate(feed, fixed, t, er)
    cl = problem.classify(ev)
    evaluated = ev.outcome == "ok"
    objectives = [
        G1Objective(
            id=o.id,
            label=o.label,
            sense=o.sense,
            value=getattr(ev, o.key) if evaluated else None,
            unit=o.unit,
            provenance=ev.provenance(o.key),
        )
        for o in OBJECTIVES
    ]
    constraints = []
    for cid, gv in cl.g.items():
        label, unit, key, field = CONSTRAINT_INFO[cid]
        constraints.append(
            G1Constraint(
                id=cid,
                label=label,
                threshold=getattr(c, field),
                value=getattr(ev, key),
                g=gv,
                scale=SCALES[cid.split(" ")[0]],
                satisfied=gv <= 0,
                unit=unit,
            )
        )
    within = all(lo <= v <= hi for v, (lo, hi) in zip((t, er), DEFAULT_BOUNDS.values(), strict=True))
    return G1StateOut(
        study="G1: gasifier, specified temperature; maximize cold gas efficiency, minimize external heat Q⁺",
        agent=g.agent,
        temperature_c=t,
        equivalence_ratio=er,
        outcome=cl.outcome,
        detail=ev.detail or None,
        within_default_bounds=within,
        default_bounds=DEFAULT_BOUNDS,
        objectives=objectives,
        constraints=constraints,
        cv=cl.cv if evaluated else None,
        route_checks_passed=ev.route_checks_passed,
        audit_passed=ev.audit_passed,
        worst_agreement=ev.worst_agreement,
        labels=study_labels(feed, fixed, _scanned_feed(feed_run.inputs)),
        notes=G1_NOTES,
    )
