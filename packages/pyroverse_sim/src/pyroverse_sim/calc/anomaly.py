"""Physics-based anomaly checks (decision A-2, architecture §4 & §11).

These are deterministic physical diagnostic checks over biomass characterizations and M5 balance audits — NOT machine
learning anomaly detection. Every finding cites its physical threshold or model specification rule and carries
provenance ``engineering_calculation``.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Literal

from pyroverse_sim.biomass.characterization import CharacterizationResult
from pyroverse_sim.biomass.heating_value import HeatingValueResult
from pyroverse_sim.calc import streams as st
from pyroverse_sim.calc.balance import Audit
from pyroverse_sim.flowsheet.engine import FlowsheetResult

ANOMALY_MODEL_ID = "calc.anomaly.physics_rules"
ANOMALY_MODEL_VERSION = "1.0.0"

Severity = Literal["info", "warning", "anomaly"]


@dataclass(frozen=True)
class AnomalyFinding:
    code: str
    severity: Severity
    category: Literal["closure", "thermodynamics", "composition", "validity", "reproduction"]
    message: str
    metric_value: float | None = None
    threshold: str | None = None


@dataclass
class AnomalyReport:
    status: Literal["normal", "warning", "anomaly"]
    findings: list[AnomalyFinding] = field(default_factory=list)
    checks_evaluated: int = 0
    model_id: str = ANOMALY_MODEL_ID
    model_version: str = ANOMALY_MODEL_VERSION
    provenance: str = "engineering_calculation"


def _overall_status(findings: list[AnomalyFinding]) -> Literal["normal", "warning", "anomaly"]:
    if any(f.severity == "anomaly" for f in findings):
        return "anomaly"
    if any(f.severity == "warning" for f in findings):
        return "warning"
    return "normal"


def check_biomass_anomalies(
    char: CharacterizationResult,
    hv: HeatingValueResult | None = None,
) -> AnomalyReport:
    """Physics-based diagnostic checks on a characterized biomass sample."""
    findings: list[AnomalyFinding] = []
    evaluated = 0

    # 1. Closure checks
    for chk in char.checks:
        evaluated += 1
        if not chk.passed:
            findings.append(
                AnomalyFinding(
                    code="BIO_CLOSURE_FAIL",
                    severity="anomaly",
                    category="closure",
                    message=f"{chk.name} sum {chk.total:.3f} wt% is outside 100 ± {chk.tolerance:g} wt%.",
                    metric_value=chk.total,
                    threshold=f"100 ± {chk.tolerance:g} wt%",
                )
            )

    # 2. High ash warning (mineral slagging/fouling & correlation distortion)
    ash_db = char.proximate["db"]["ash"].value
    evaluated += 1
    if ash_db > 30.0:
        findings.append(
            AnomalyFinding(
                code="BIO_EXTREME_ASH",
                severity="warning",
                category="composition",
                message=(
                    f"Dry-basis ash ({ash_db:.2f} wt%) exceeds 30 wt%: "
                    "high slagging risk and reduced fuel quality."
                ),
                metric_value=ash_db,
                threshold="≤ 30 wt% db",
            )
        )

    # 3. Molar H/C and O/C ratios outside typical solid-biomass van Krevelen envelope
    hc = char.atomic_ratios.get("H/C")
    if hc is not None:
        evaluated += 1
        if hc.value < 0.3 or hc.value > 2.5:
            findings.append(
                AnomalyFinding(
                    code="BIO_HC_OUT_OF_RANGE",
                    severity="warning",
                    category="composition",
                    message=f"Molar H/C ratio ({hc.value:.3f}) lies outside typical biomass/char range 0.3–2.5.",
                    metric_value=hc.value,
                    threshold="0.3–2.5 mol/mol",
                )
            )
    oc = char.atomic_ratios.get("O/C")
    if oc is not None:
        evaluated += 1
        if oc.value > 1.2:
            findings.append(
                AnomalyFinding(
                    code="BIO_OC_HIGH",
                    severity="warning",
                    category="composition",
                    message=(
                        f"Molar O/C ratio ({oc.value:.3f}) exceeds 1.2: "
                        "check oxygen-by-difference or ash subtraction."
                    ),
                    metric_value=oc.value,
                    threshold="≤ 1.2 mol/mol",
                )
            )

    # 4. Negative as-received LHV (excessive moisture penalty)
    if hv is not None and "ar" in hv.lhv_constant_pressure:
        evaluated += 1
        lhv_ar = hv.lhv_constant_pressure["ar"].value
        if lhv_ar <= 0:
            findings.append(
                AnomalyFinding(
                    code="BIO_NONPOSITIVE_LHV_AR",
                    severity="anomaly",
                    category="thermodynamics",
                    message=(
                        f"As-received LHV ({lhv_ar:.3f} MJ/kg) is non-positive: "
                        "moisture evaporation exceeds fuel heat."
                    ),
                    metric_value=lhv_ar,
                    threshold="> 0 MJ/kg ar",
                )
            )

    return AnomalyReport(status=_overall_status(findings), findings=findings, checks_evaluated=evaluated)


def check_process_anomalies(
    audit: Audit,
    flowsheet: FlowsheetResult,
    *,
    reproduced: bool = True,
) -> AnomalyReport:
    """Physics-based diagnostic checks on an audited M2, M3 or M4 process run."""
    findings: list[AnomalyFinding] = []
    evaluated = 0

    # 1. Reproduction check
    evaluated += 1
    if not reproduced:
        findings.append(
            AnomalyFinding(
                code="PROC_REPRODUCTION_MISMATCH",
                severity="anomaly",
                category="reproduction",
                message="Recomputed outputs do not reproduce the stored run outputs within 1e-9 relative.",
            )
        )

    # 2. Overall & unit balance closure
    evaluated += 1
    if not audit.checks_passed:
        findings.append(
            AnomalyFinding(
                code="PROC_BALANCE_CLOSURE_FAIL",
                severity="anomaly",
                category="closure",
                message="One or more mass, element or energy balances failed closure tolerance (D-FS-7).",
                metric_value=audit.overall.mass_residual,
                threshold="mass/element ≤ 1e-8, energy ≤ 1e-6",
            )
        )

    # 3. Element-flow-by-difference inconsistency (negative implied element flow)
    evaluated += 1
    if not audit.consistent:
        findings.append(
            AnomalyFinding(
                code="PROC_NEGATIVE_IMPLIED_ELEMENT",
                severity="anomaly",
                category="closure",
                message="Implied element balance by difference is negative: entered product data contradict the feed.",
            )
        )

    # 4. Unit-level thermodynamic & operating diagnostics
    for u in flowsheet.units:
        sm = u.summary
        if u.id == "R-301":
            xc = sm.get("carbon_conversion")
            if xc is not None:
                evaluated += 1
                if float(xc) < 0.99:
                    findings.append(
                        AnomalyFinding(
                            code="GAS_INCOMPLETE_CARBON_CONVERSION",
                            severity="warning",
                            category="thermodynamics",
                            message=(
                                "Gasifier R-301 equilibrium leaves solid carbon "
                                f"(X_C = {100 * float(xc):.2f} % < 99 %)."
                            ),
                            metric_value=float(xc),
                            threshold="≥ 0.99",
                        )
                    )
            cge = sm.get("cold_gas_efficiency_lhv")
            if cge is not None:
                evaluated += 1
                if float(cge) > 1.0:
                    findings.append(
                        AnomalyFinding(
                            code="GAS_ALLOTHERMAL_CGE_OVER_1",
                            severity="info",
                            category="thermodynamics",
                            message=(
                                f"Gasifier R-301 CGE ({100 * float(cge):.1f} %) exceeds 100 % because external heat is "
                                "supplied (allothermal operation; CGE counts fuel LHV only)."
                            ),
                            metric_value=float(cge),
                            threshold="≤ 1.0 (autothermal)",
                        )
                    )
        if u.id == "R-201":
            out_fit = sm.get("conversion_outside_fitted")
            if out_fit is not None:
                evaluated += 1
                if float(out_fit) > 0.05:
                    findings.append(
                        AnomalyFinding(
                            code="PYRO_EXTRAPOLATED_KINETICS",
                            severity="warning",
                            category="validity",
                            message=(
                                f"Pyrolyzer R-201 had {100 * float(out_fit):.1f} % of conversion outside the "
                                "Thurner–Mann–Beck fitted range 325–385 °C."
                            ),
                            metric_value=float(out_fit),
                            threshold="≤ 5 %",
                        )
                    )

    # 5. Gas stream dew-point margin check (water condensation risk)
    for stream in audit.streams:
        g = st.gas_properties(stream)
        if g is not None and g.dew_point_c is not None:
            evaluated += 1
            margin = stream.temperature_c - g.dew_point_c
            if margin <= 0:
                findings.append(
                    AnomalyFinding(
                        code="STREAM_BELOW_DEW_POINT",
                        severity="anomaly",
                        category="thermodynamics",
                        message=(
                            f"Gas stream {stream.id} ({stream.temperature_c:.1f} °C) is at or below its water dew "
                            f"point ({g.dew_point_c:.1f} °C)."
                        ),
                        metric_value=margin,
                        threshold="> 0 °C above dew point",
                    )
                )
            elif margin < 10.0:
                findings.append(
                    AnomalyFinding(
                        code="STREAM_NEAR_DEW_POINT",
                        severity="warning",
                        category="thermodynamics",
                        message=(
                            f"Gas stream {stream.id} is within {margin:.1f} °C of its water dew point "
                            f"({g.dew_point_c:.1f} °C)."
                        ),
                        metric_value=margin,
                        threshold="≥ 10 °C margin",
                    )
                )

    return AnomalyReport(status=_overall_status(findings), findings=findings, checks_evaluated=evaluated)
