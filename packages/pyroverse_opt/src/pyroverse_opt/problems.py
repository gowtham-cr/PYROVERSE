"""G1 study definition (MSD docs/methodology/optimization.md §3.1, §4, §5, §8): variables, the approved objective
pair, constraints, outcome classification and the abort rules.

Thresholds without evidence get no default (§5, D-OP-29): every constraint is off unless the user enters one.
"""

from __future__ import annotations

import math
from collections.abc import Sequence
from dataclasses import dataclass, field
from typing import Literal

from pyroverse_opt.evaluate import Evaluation, FixedInputs, StudyFeed
from pyroverse_sim.gasification import equilibrium as geq

# ---- Variables (§3.0, §3.1) --------------------------------------------------------------------------------------

MODEL_LIMITS = {"temperature_c": (geq.T_MIN_C, geq.T_MAX_C), "equivalence_ratio": (0.0, 1.0)}
"""M4's own limits: T validated (thermodynamic data); 0 < ER < 1 model-accepted, open at both ends."""

DEFAULT_BOUNDS = {"temperature_c": (600.0, 1200.0), "equivalence_ratio": (0.01, 0.99)}
"""Default search bounds: the largest box, within the outer scan box of D-OP-5, in which the robustness scan
(§3.4) found no failed point and every audit closed. The scan of 2026-12-04 (reports/2026-12-04_m8_robustness_scan)
evaluated all 119,790 grid points of the outer box (5 library feeds × air and oxygen × T 600–1200 °C in 5 °C steps ×
ER 0.01–0.99 in 0.01 steps): every point was ok and every route check and audit closed, so the default bounds are
the whole outer box."""

SCANNED_FEEDS = (
    "rice-husk-paethanom-2012",
    "coconut-shell-jiang-2024",
    "coconut-shell-nunes-2021",
    "sugarcane-bagasse-nunes-2021",
    "pine-sawdust-zhang-2022",
)
"""Feeds of the robustness scan (D-OP-28). A study on another feed records that its feed was not scanned."""

# ---- Objectives (§4.1, §4.4; PD-8, D-OP-26) ----------------------------------------------------------------------


@dataclass(frozen=True)
class Objective:
    id: str
    key: str
    sense: Literal["max", "min"]
    label: str
    unit: str


OBJECTIVES = (
    Objective("O-G1", "cge", "max", "Cold gas efficiency (LHV basis)", "1"),
    Objective("O-G4", "q_plus", "min", "External heat demand Q⁺ = max(Q, 0)", "MJ/kg dry fuel"),
)
"""The approved pair (D-OP-26, 2026-12-01). No other pair is offered in v1 (approved 2026-12-04)."""

# ---- Constraints (§5; D-OP-9 scales and D-OP-14 thresholds approved 2026-12-04, provisional, no source) ----------

SCALES = {"C-G1": 0.01, "C-G2": 1.0, "C-G3": 0.1}
"""Fixed physical scales s_j: carbon conversion (1), MJ/kg dry fuel, MJ/Nm³."""

FIXED_CV: float = 2100.0
"""Constraint violation given to refused and failed candidates (G-4). The robustness scan bounds the largest violation
any admissible set of thresholds can give an evaluated candidate in the default box at 202.9 (coconut shell, Jiang
2024, oxygen; summary.json ``max_violation_all_constraints``). The value is ten times that, rounded up to the next
hundred: a safety margin without a source, so that every evaluated candidate ranks above every refused or failed one
under Deb's rules. Awaiting team confirmation (§18 D-OP-9, §22.3 G-4)."""

ABORT_BATCH_SHARE = 0.25
ABORT_TOTAL_SHARE = 0.05
"""Abort rules (§8.4, D-OP-14): more than 25 % failed in one batch, or more than 5 % of all evaluations so far.
Refused candidates do not count. Provisional, without a source; revisit against the scan's failure rate."""

PLACEHOLDER_F = (0.0, 0.0)
"""Objective values passed to the search for refused and failed candidates (§8.3). Never stored, reported or plotted;
under Deb's rules they cannot affect selection (tested, §16 item 4)."""

ClassOutcome = Literal["ok", "infeasible", "refused", "failed"]


class StudyError(ValueError):
    """A study configuration that cannot run. ``field`` names the offending input (dotted, as in M3)."""

    def __init__(self, field_name: str, message: str) -> None:
        super().__init__(f"{field_name}: {message}")
        self.field = field_name
        self.message = message


@dataclass(frozen=True)
class Constraints:
    """Optional thresholds; None means off. No defaults until D-OP-29 is decided (§5)."""

    min_carbon_conversion: float | None = None
    """C-G1: X_C,min − X_C ≤ 0."""
    max_heat_mj_per_kg: float | None = None
    """C-G2: Q − Q_max ≤ 0."""
    min_heat_mj_per_kg: float | None = None
    """C-G2, two-sided form: Q_min − Q ≤ 0 (limits heat rejection)."""
    min_gas_lhv_mj_nm3: float | None = None
    """C-G3: LHV_min − LHV_gas ≤ 0."""


@dataclass(frozen=True)
class Classified:
    outcome: ClassOutcome
    cv: float
    """Constraint violation passed to the search: 0 when ok; Σ max(0, g_j)/s_j when infeasible; FIXED_CV otherwise."""
    g: dict[str, float] = field(default_factory=dict)
    """Constraint values g_j (unscaled, ≤ 0 is satisfied) of the active constraints."""


def _finite(name: str, v: float | None) -> None:
    if v is not None and not math.isfinite(v):
        raise StudyError(name, "must be a finite number")


@dataclass(frozen=True)
class G1Problem:
    fixed: FixedInputs
    bounds: dict[str, tuple[float, float]] = field(default_factory=lambda: dict(DEFAULT_BOUNDS))
    constraints: Constraints = field(default_factory=Constraints)
    objectives: tuple[str, str] = ("cge", "q_plus")

    def __post_init__(self) -> None:
        if tuple(self.objectives) != tuple(o.key for o in OBJECTIVES):
            raise StudyError(
                "objectives",
                "v1 offers exactly one pair: maximize cold gas efficiency and minimize the external heat demand Q⁺",
            )
        if set(self.bounds) != set(DEFAULT_BOUNDS):
            raise StudyError("bounds", "give bounds for temperature_c and equivalence_ratio")
        for k, (lo, hi) in self.bounds.items():
            d_lo, d_hi = DEFAULT_BOUNDS[k]
            _finite(f"bounds.{k}", lo)
            _finite(f"bounds.{k}", hi)
            if not lo < hi:
                raise StudyError(f"bounds.{k}", "the lower bound must be below the upper bound")
            if lo < d_lo or hi > d_hi:
                raise StudyError(
                    f"bounds.{k}",
                    f"must lie within the default bounds {d_lo:g}–{d_hi:g}: these are the region the robustness scan "
                    "covered; bounds can be narrowed, not widened",
                )
        c = self.constraints
        for name in ("min_carbon_conversion", "max_heat_mj_per_kg", "min_heat_mj_per_kg", "min_gas_lhv_mj_nm3"):
            _finite(f"constraints.{name}", getattr(c, name))
        if c.min_carbon_conversion is not None and not 0 < c.min_carbon_conversion <= 1:
            raise StudyError("constraints.min_carbon_conversion", "must be greater than 0 and at most 1")
        if c.max_heat_mj_per_kg is not None and c.max_heat_mj_per_kg < 0:
            # §5, approved 2026-12-04: with Q_max < 0 every feasible candidate has Q⁺ = 0, so the second objective is
            # constant and the study reduces to one candidate.
            raise StudyError(
                "constraints.max_heat_mj_per_kg",
                "cannot be negative while Q⁺ is an objective: every feasible candidate would have Q⁺ = 0, and the "
                "study would reduce to one candidate. Use 0 to exclude external heat",
            )
        if (
            c.min_heat_mj_per_kg is not None
            and c.max_heat_mj_per_kg is not None
            and c.min_heat_mj_per_kg > c.max_heat_mj_per_kg
        ):
            raise StudyError("constraints.min_heat_mj_per_kg", "must not exceed the heat limit max_heat_mj_per_kg")
        if c.min_gas_lhv_mj_nm3 is not None and c.min_gas_lhv_mj_nm3 <= 0:
            raise StudyError("constraints.min_gas_lhv_mj_nm3", "must be greater than 0")
        # Rule 1 (§4.2): every G1 study includes the heat demand. The only v1 pair contains Q⁺ (O-G4).
        assert "q_plus" in self.objectives

    # ---- Constraints and outcomes ----------------------------------------------------------------------------------

    def constraint_values(self, ev: Evaluation) -> dict[str, float]:
        """g_j ≤ 0 is satisfied. Only active constraints appear. Needs an evaluated candidate."""
        c = self.constraints
        g: dict[str, float] = {}
        if c.min_carbon_conversion is not None:
            g["C-G1"] = c.min_carbon_conversion - ev.carbon_conversion
        if c.max_heat_mj_per_kg is not None:
            g["C-G2"] = ev.q - c.max_heat_mj_per_kg
        if c.min_heat_mj_per_kg is not None:
            g["C-G2 (lower)"] = c.min_heat_mj_per_kg - ev.q
        if c.min_gas_lhv_mj_nm3 is not None:
            g["C-G3"] = c.min_gas_lhv_mj_nm3 - ev.gas_lhv_mj_nm3
        return g

    def classify(self, ev: Evaluation) -> Classified:
        if ev.outcome != "ok":
            return Classified(ev.outcome, FIXED_CV)
        g = self.constraint_values(ev)
        cv = sum(max(0.0, v) / SCALES[k.split(" ")[0]] for k, v in g.items())
        return Classified("infeasible" if cv > 0 else "ok", cv, g)

    def search_values(self, ev: Evaluation) -> tuple[tuple[float, float], float]:
        """Objective vector in minimization form (−CGE, Q⁺) and CV, as passed to the search (§4, §8.3)."""
        cl = self.classify(ev)
        if cl.outcome in ("refused", "failed"):
            return PLACEHOLDER_F, cl.cv
        return (-ev.cge, ev.q_plus), cl.cv


# ---- Abort rules (§8.4, D-OP-14) ---------------------------------------------------------------------------------


def abort_reason(batch: Sequence[str], failed_so_far: int, evaluated_so_far: int) -> str | None:
    """After each batch (search batch or grid-check block). ``failed_so_far`` and ``evaluated_so_far`` include it."""
    if batch:
        share = sum(o == "failed" for o in batch) / len(batch)
        if share > ABORT_BATCH_SHARE:
            return f"{share:.0%} of the evaluations in the last batch failed (limit {ABORT_BATCH_SHARE:.0%})"
    if evaluated_so_far and failed_so_far / evaluated_so_far > ABORT_TOTAL_SHARE:
        return (
            f"{failed_so_far / evaluated_so_far:.1%} of all evaluations so far failed (limit {ABORT_TOTAL_SHARE:.0%})"
        )
    return None


# ---- Labels (Rule 2, PD-5; §15) ----------------------------------------------------------------------------------

MODEL_LABELS = ("optimum of the equilibrium model", "not experimentally validated")
ESTIMATED_HHV_LABEL = "estimated feed HHV (Channiwala & Parikh correlation)"
OXYGEN_LABEL = "the energy to produce the oxygen is not counted"


def study_labels(feed: StudyFeed, fixed: FixedInputs, feedstock_id: str | None = None) -> list[str]:
    """Study-level labels shown on every page and export of a study (§4.2 Rule 2, §15)."""
    labels = list(MODEL_LABELS)
    if feed.hhv_estimated:
        labels.append(ESTIMATED_HHV_LABEL)
    if fixed.agent == "oxygen":
        labels.append(OXYGEN_LABEL)
    if feedstock_id not in SCANNED_FEEDS:
        labels.append("feed not among the robustness-scan feeds (§3.4): every candidate is still checked individually")
    if not feed.moisture_reported:
        labels.append("feed moisture not reported: the feed is treated as dry (M4)")
    return labels
