"""Two-call evaluation of one G1 candidate (MSD docs/methodology/optimization.md §4, §8.1, §11.1).

Step 1 calls M4 directly; it supplies every objective and reported quantity. Step 2 solves the same inputs as M3
route A, built with M5's own adapter, and audits that result with M5. Step 3 checks that both calls agree. M1, M3,
M4 and M5 are called through their public functions and are not changed.

No search, constraint or threshold is applied here: those belong to the problem definition (§5) and the search (§6).
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Literal

from pyroverse_sim import calc
from pyroverse_sim.biomass.characterization import CharacterizationError, CharacterizationResult
from pyroverse_sim.biomass.heating_value import HeatingValueResult
from pyroverse_sim.calc import streams as st
from pyroverse_sim.calc.adapters import SULFUR_NOTE
from pyroverse_sim.flowsheet import run as run_flowsheet
from pyroverse_sim.gasification import GasifierInput
from pyroverse_sim.gasification import equilibrium as geq

AGREEMENT_TOL = 1e-9
"""Two-call agreement: |a − b| ≤ 1e-9 · max(1, |a|, |b|), i.e. relative or absolute 1e-9, whichever is larger (§11.1).
M4 rounds reported values to 10 decimals, so a purely relative test would fail on small values."""

G1_AGENTS = ("air", "oxygen")
"""Agents offered in v1 (D-OP-28, decided 2026-12-04)."""

HHV_DEPENDENT = ("cge", "q", "q_plus", "q_minus")
"""G1 values that depend on the feed HHV (Rule 2, §4.2): labelled estimated when the HHV is the correlation estimate."""

Outcome = Literal["ok", "refused", "failed"]


@dataclass(frozen=True)
class StudyFeed:
    """The study's fixed feed: an M1 characterization and its heating value (measured or the labelled estimate)."""

    char: CharacterizationResult
    hv: HeatingValueResult

    def __post_init__(self) -> None:
        if self.hv is None or self.hv.method is None:
            raise ValueError("a G1 study needs a feed HHV (measured, or the labelled Channiwala & Parikh estimate)")

    @property
    def hhv_estimated(self) -> bool:
        return self.hv.method == "channiwala_parikh_2002"

    @property
    def moisture_reported(self) -> bool:
        return "ar" in self.char.proximate


@dataclass(frozen=True)
class FixedInputs:
    """Fixed per study (§3.1). v1 offers 101.325 kPa and an agent at 25 °C only (D-OP-28)."""

    agent: Literal["air", "oxygen"]
    pressure_kpa: float = 101.325
    agent_temperature_c: float = 25.0
    ash_cp_kj_kg_k: float | None = None

    def __post_init__(self) -> None:
        if self.agent not in G1_AGENTS:
            raise ValueError(f"agent must be one of {', '.join(G1_AGENTS)} in v1 (D-OP-28)")

    def gasifier_input(self, temperature_c: float, equivalence_ratio: float) -> GasifierInput:
        return GasifierInput(
            agent=self.agent,
            temperature_mode="specified",
            temperature_c=temperature_c,
            equivalence_ratio=equivalence_ratio,
            pressure_kpa=self.pressure_kpa,
            agent_temperature_c=self.agent_temperature_c,
            ash_cp_kj_kg_k=self.ash_cp_kj_kg_k,
        )


@dataclass
class Evaluation:
    """One evaluated candidate. Values are per kg of dry fuel with M4's semantics; None when not evaluated."""

    temperature_c: float
    equivalence_ratio: float
    outcome: Outcome
    detail: str = ""
    """Refusal message (`field: message`), or the failing check or exception."""
    # Objectives (D-OP-26) and reported quantities (§4.4), from the direct M4 result.
    cge: float | None = None
    q_plus: float | None = None
    q: float | None = None
    q_minus: float | None = None
    gas_lhv_mj_nm3: float | None = None
    carbon_conversion: float | None = None
    solid_carbon_kg_per_kg: float | None = None
    dry_gas_nm3_per_kg: float | None = None
    sulfur_term_mj_per_kg: float | None = None
    # Integrity (§11.1).
    post_check_kj: float | None = None
    element_residual: float | None = None
    route_checks_passed: bool | None = None
    audit_passed: bool | None = None
    agreement: dict[str, float] = field(default_factory=dict)
    """Scaled difference |a − b| / max(1, |a|, |b|) between the two calls, per compared quantity."""
    hhv_estimated: bool = False
    warnings: tuple[str, ...] = ()

    @property
    def worst_agreement(self) -> tuple[str, float] | None:
        return max(self.agreement.items(), key=lambda kv: kv[1]) if self.agreement else None

    def provenance(self, name: str) -> str:
        """Rule 2: HHV-dependent values from an estimated HHV are `estimated_correlation`."""
        if name in HHV_DEPENDENT and self.hhv_estimated:
            return "estimated_correlation"
        return "engineering_calculation"


def _scaled(a: float | None, b: float | None) -> float:
    if a is None or b is None:
        return 0.0 if a is None and b is None else float("inf")
    return abs(a - b) / max(1.0, abs(a), abs(b))


def _route(feed: StudyFeed, inp: GasifierInput) -> tuple[dict[str, float | None], float, bool, bool]:
    """Route A plus the M5 audit, mapped to the quantities M4 reports (as in the M5 reproduction check)."""
    finp = calc.route_for_gasification(inp, feed.char)
    fr = run_flowsheet(feed.char, feed.hv, finp)
    streams, units = calc.flowsheet_streams(feed.char, feed.hv, finp, fr)
    audit = calc.audit(streams, units)
    by_id = {s.id: s for s in streams}
    s1, syn = by_id["S1"], by_id["S2-syngas"]
    dry = st.mass_kg_h(s1) - s1.flows_kg_h.get("moisture", 0.0)
    gasifier = next(u for u in units if u.id == "R-301")
    summary = next(u for u in fr.units if u.id == "R-301").summary
    gas = st.gas_properties(syn)
    sulfur_kw = sum(kw for label, kw in gasifier.adjustments if label == SULFUR_NOTE)
    values: dict[str, float | None] = {
        "temperature_c": summary["temperature_c"],
        "gas_lhv_mj_nm3": summary["gas_lhv_mj_nm3"],
        "gas_lhv_mj_nm3 (M5 stream)": gas.lhv_mj_nm3_dry,
        "cold_gas_efficiency_lhv": summary["cold_gas_efficiency_lhv"],
        "carbon_conversion": summary["carbon_conversion"],
        "dry_gas_nm3_per_kg": summary["dry_gas_nm3_h"] / dry,
        "heat_duty_mj_per_kg": gasifier.heat_kw * 3.6 / dry if gasifier.heat_kw is not None else None,
    }
    values |= {f"y_dry {k}": gas.y_dry.get(k, 0.0) for k in ("H2", "CO", "CO2", "CH4", "N2", "O2")}
    values["sulfur_term_mj_per_kg"] = sulfur_kw * 3.6 / dry
    return values, dry, fr.checks_passed, audit.checks_passed


def evaluate(feed: StudyFeed, fixed: FixedInputs, temperature_c: float, equivalence_ratio: float) -> Evaluation:
    """Evaluate one G1 candidate. Never raises for a candidate: refusals and failures are outcomes (§8.1)."""
    ev = Evaluation(temperature_c, equivalence_ratio, "failed", hhv_estimated=feed.hhv_estimated)
    inp = fixed.gasifier_input(temperature_c, equivalence_ratio)
    try:
        # M4's own input checks (model-accepted limits, §3.0). Only these make a candidate `refused`; anything the
        # model raises after accepting the input, such as a rejected equilibrium state, is a failure (§8.1).
        geq._validate(inp)
    except CharacterizationError as e:
        ev.outcome, ev.detail = "refused", f"{e.field}: {e.message}"
        return ev
    try:
        r = geq.simulate(feed.char, feed.hv, inp)
        route, _, route_ok, audit_ok = _route(feed, inp)
    except Exception as e:  # noqa: BLE001 — every exception is an outcome, never a crash of the study
        ev.detail = f"{type(e).__name__}: {str(e)[:300]}"
        return ev

    q = r.heat_duty_mj_per_kg.value
    ev.cge = r.cold_gas_efficiency_lhv.value
    ev.q = q
    ev.q_plus = max(q, 0.0)
    ev.q_minus = max(-q, 0.0)
    ev.gas_lhv_mj_nm3 = r.gas_lhv_mj_nm3.value
    ev.carbon_conversion = r.carbon_conversion.value
    ev.solid_carbon_kg_per_kg = r.char_kg_per_kg.value
    ev.dry_gas_nm3_per_kg = r.gas_yield_dry_nm3_per_kg.value
    ev.sulfur_term_mj_per_kg = route["sulfur_term_mj_per_kg"]
    ev.post_check_kj = r.post_check_kj
    ev.element_residual = r.element_residual
    ev.route_checks_passed = route_ok
    ev.audit_passed = audit_ok
    ev.warnings = tuple(r.warnings)

    direct: dict[str, float | None] = {
        "temperature_c": r.temperature_c.value,
        "gas_lhv_mj_nm3": r.gas_lhv_mj_nm3.value,
        "gas_lhv_mj_nm3 (M5 stream)": r.gas_lhv_mj_nm3.value,
        "cold_gas_efficiency_lhv": ev.cge,
        "carbon_conversion": ev.carbon_conversion,
        "dry_gas_nm3_per_kg": ev.dry_gas_nm3_per_kg,
        "heat_duty_mj_per_kg": q,
    }
    direct |= {f"y_dry {k}": r.composition_dry[k].value for k in ("H2", "CO", "CO2", "CH4", "N2", "O2")}
    ev.agreement = {k: _scaled(v, route[k]) for k, v in direct.items()}

    failing = [k for k, d in ev.agreement.items() if not d <= AGREEMENT_TOL]
    if not route_ok:
        ev.detail = "route A balance checks did not close (M3 checks_passed is false)"
    elif not audit_ok:
        ev.detail = "the M5 audit of route A did not close"
    elif failing:
        name, d = max(((k, ev.agreement[k]) for k in failing), key=lambda kv: kv[1])
        ev.detail = f"the two calls disagree on {name} (scaled difference {d:.3e} > {AGREEMENT_TOL:g})"
    else:
        ev.outcome = "ok"
    return ev
