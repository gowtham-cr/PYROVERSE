"""G1 study definition (MSD docs/methodology/optimization.md §5, §8; §16 items 2, 3, 4 and 11).

Evaluations built by hand below carry arbitrary test values, not model results or data.
"""

import json
from pathlib import Path
from types import SimpleNamespace

import numpy as np
import pytest

from pyroverse_opt.evaluate import Evaluation, FixedInputs, StudyFeed
from pyroverse_opt.problems import (
    DEFAULT_BOUNDS,
    ESTIMATED_HHV_LABEL,
    FIXED_CV,
    OXYGEN_LABEL,
    PLACEHOLDER_F,
    Constraints,
    G1Problem,
    StudyError,
    abort_reason,
    study_labels,
)
from pyroverse_sim.biomass.characterization import BiomassSample, characterize
from pyroverse_sim.biomass.heating_value import HeatingValueInput, heating_value

AIR = FixedInputs("air")
SCAN = Path(__file__).resolve().parents[3] / "reports" / "2026-12-04_m8_robustness_scan" / "summary.json"


def ok(**kw) -> Evaluation:
    base = dict(cge=0.85, q=0.5, q_plus=0.5, q_minus=0.0, gas_lhv_mj_nm3=5.0, carbon_conversion=0.97)
    return Evaluation(800.0, 0.3, "ok", **{**base, **kw})


# ---- Study definition --------------------------------------------------------------------------------------------


def test_the_approved_pair_is_the_only_one_and_meets_rule_1():
    p = G1Problem(AIR)
    assert p.objectives == ("cge", "q_plus") and p.bounds == DEFAULT_BOUNDS
    for other in [("cge", "gas_lhv_mj_nm3"), ("q_plus", "cge"), ("cge",)]:
        with pytest.raises(StudyError) as e:
            G1Problem(AIR, objectives=other)
        assert e.value.field == "objectives"


def test_bounds_can_be_narrowed_but_not_widened():
    G1Problem(AIR, bounds={"temperature_c": (700.0, 900.0), "equivalence_ratio": (0.2, 0.4)})
    for bounds, field in [
        ({"temperature_c": (550.0, 900.0), "equivalence_ratio": (0.2, 0.4)}, "bounds.temperature_c"),
        ({"temperature_c": (700.0, 900.0), "equivalence_ratio": (0.0, 0.4)}, "bounds.equivalence_ratio"),
        ({"temperature_c": (900.0, 700.0), "equivalence_ratio": (0.2, 0.4)}, "bounds.temperature_c"),
        ({"temperature_c": (700.0, 900.0)}, "bounds"),
    ]:
        with pytest.raises(StudyError) as e:
            G1Problem(AIR, bounds=bounds)
        assert e.value.field == field


def test_thresholds_have_no_defaults_and_are_checked():
    assert Constraints() == Constraints(None, None, None, None)
    G1Problem(AIR, constraints=Constraints(max_heat_mj_per_kg=0.0))  # Q⁺ = 0 only: allowed
    for c, field in [
        (Constraints(max_heat_mj_per_kg=-0.5), "constraints.max_heat_mj_per_kg"),
        (Constraints(max_heat_mj_per_kg=1.0, min_heat_mj_per_kg=2.0), "constraints.min_heat_mj_per_kg"),
        (Constraints(min_carbon_conversion=1.2), "constraints.min_carbon_conversion"),
        (Constraints(min_carbon_conversion=0.0), "constraints.min_carbon_conversion"),
        (Constraints(min_gas_lhv_mj_nm3=0.0), "constraints.min_gas_lhv_mj_nm3"),
        (Constraints(min_gas_lhv_mj_nm3=float("nan")), "constraints.min_gas_lhv_mj_nm3"),
    ]:
        with pytest.raises(StudyError) as e:
            G1Problem(AIR, constraints=c)
        assert e.value.field == field


def test_q_max_below_zero_is_refused_with_the_reason():
    with pytest.raises(StudyError, match="every feasible candidate would have Q⁺ = 0"):
        G1Problem(AIR, constraints=Constraints(max_heat_mj_per_kg=-0.1))


def test_default_bounds_and_fixed_cv_follow_the_robustness_scan():
    """§3.4 and G-4: the scan's record, not a chosen number, sets the default box and the fixed CV."""
    if not SCAN.exists():
        pytest.skip("robustness-scan summary not present")
    s = json.loads(SCAN.read_text(encoding="utf-8"))
    assert s["outcomes"] == {"ok": s["points"]}  # no failed or refused point: the default box is the outer box
    c = s["conditions"]
    assert DEFAULT_BOUNDS == {
        "temperature_c": tuple(c["temperature_c"][:2]),
        "equivalence_ratio": tuple(c["equivalence_ratio"][:2]),
    }
    assert all(x["route_checks_all_passed"] and x["audits_all_passed"] for x in s["combinations"].values())
    assert FIXED_CV >= 10 * s["max_violation_all_constraints"]


# ---- Constraints and outcomes ------------------------------------------------------------------------------------


def test_without_constraints_every_evaluated_candidate_is_feasible():
    cl = G1Problem(AIR).classify(ok())
    assert (cl.outcome, cl.cv, cl.g) == ("ok", 0.0, {})


def test_violation_uses_the_fixed_scales_not_the_thresholds():
    c = Constraints(min_carbon_conversion=0.99, max_heat_mj_per_kg=1.0, min_gas_lhv_mj_nm3=5.5)
    p = G1Problem(AIR, constraints=c)
    cl = p.classify(ok(q=1.5, q_plus=1.5))
    assert cl.outcome == "infeasible"
    assert cl.g == pytest.approx({"C-G1": 0.02, "C-G2": 0.5, "C-G3": 0.5})
    assert cl.cv == pytest.approx(0.02 / 0.01 + 0.5 / 1.0 + 0.5 / 0.1)
    # A threshold of zero is well defined (scales do not depend on thresholds).
    assert G1Problem(AIR, constraints=Constraints(max_heat_mj_per_kg=0.0)).classify(ok(q=0.25)).cv == 0.25


def test_the_two_sided_heat_limit_bounds_heat_rejection():
    p = G1Problem(AIR, constraints=Constraints(min_heat_mj_per_kg=-1.0))
    assert p.classify(ok(q=-0.5, q_plus=0.0, q_minus=0.5)).outcome == "ok"
    cl = p.classify(ok(q=-1.75, q_plus=0.0, q_minus=1.75))
    assert cl.outcome == "infeasible" and cl.cv == pytest.approx(0.75)


@pytest.mark.parametrize("outcome", ["refused", "failed"])
def test_refused_and_failed_candidates_get_the_fixed_cv_and_placeholders(outcome):
    p = G1Problem(AIR, constraints=Constraints(min_carbon_conversion=0.99))
    ev = Evaluation(800.0, 0.3, outcome, detail="x")
    assert p.classify(ev).cv == FIXED_CV
    assert p.search_values(ev) == (PLACEHOLDER_F, FIXED_CV)
    f, cv = p.search_values(ok())
    assert f == (-0.85, 0.5) and cv == pytest.approx(2.0)


def test_abort_rules_per_batch_and_overall_ignore_refusals():
    assert abort_reason(["failed"] * 10 + ["ok"] * 30, 10, 10_000) is None  # exactly 25 % in the batch: allowed
    assert "last batch" in abort_reason(["failed"] * 11 + ["ok"] * 29, 11, 10_000)
    assert abort_reason(["refused"] * 40, 0, 40) is None
    assert abort_reason(["ok"] * 40, 50, 1000) is None  # 5.0 % overall: not more than the limit
    assert "all evaluations so far" in abort_reason(["ok"] * 40, 51, 1000)


# ---- Labels (Rule 2, PD-5, §15) ----------------------------------------------------------------------------------


def test_study_labels():
    c = characterize(BiomassSample("t", "db", 80, 5, ultimate_basis="db", carbon=48, hydrogen=6, nitrogen=0.5))
    est = StudyFeed(c, heating_value(HeatingValueInput(estimate_method="channiwala_parikh_2002"), c))
    meas = StudyFeed(c, heating_value(HeatingValueInput(19.0), c))  # 19.0: arbitrary test input
    labels = study_labels(est, FixedInputs("oxygen"), "sugarcane-bagasse-nunes-2021")
    assert ESTIMATED_HHV_LABEL in labels and OXYGEN_LABEL in labels
    assert "optimum of the equilibrium model" in labels and "not experimentally validated" in labels
    assert not any("robustness-scan" in x for x in labels)
    labels = study_labels(meas, AIR, None)
    assert ESTIMATED_HHV_LABEL not in labels and OXYGEN_LABEL not in labels
    assert any("not among the robustness-scan feeds" in x for x in labels)
    assert any("treated as dry" in x for x in labels)


# ---- §16 item 4: placeholders cannot change selection ------------------------------------------------------------


def test_placeholder_objectives_do_not_change_nsga2_selection():
    pytest.importorskip("pymoo")
    from pymoo.algorithms.moo.nsga2 import RankAndCrowding, binary_tournament
    from pymoo.core.population import Population
    from pymoo.core.problem import Problem
    from pymoo.operators.selection.tournament import TournamentSelection

    rng = np.random.default_rng(7)
    p = G1Problem(AIR, constraints=Constraints(min_carbon_conversion=0.99))
    evs = [
        ok(cge=c, q=q, q_plus=max(q, 0.0), carbon_conversion=x)
        for c, q, x in rng.uniform([0.5, -1.0, 0.95], [1.1, 4.0, 1.0], size=(24, 3))
    ]
    evs += [Evaluation(800.0, 0.3, o, detail="x") for o in ["refused", "failed"] * 3]
    problem = Problem(n_var=2, n_obj=2, n_ieq_constr=1, xl=0.0, xu=1.0)
    X = rng.uniform(size=(len(evs), 2))
    cv = np.array([[p.classify(e).cv] for e in evs])
    assert (cv > 0).sum() > 6  # some evaluated candidates are infeasible as well

    def run(placeholder):
        F = np.array([placeholder if e.outcome in ("refused", "failed") else p.search_values(e)[0] for e in evs])
        pop = Population.new("X", X, "F", F, "G", cv, "CV", cv)  # FEAS follows from CV
        # Survival keeps all but two, so some refused and failed candidates survive; the tournaments run over the
        # whole population, so they meet refused and failed candidates too.
        survivors = RankAndCrowding().do(problem, pop, n_survive=len(evs) - 2, random_state=np.random.default_rng(1))
        assert (survivors.get("CV")[:, 0] == FIXED_CV).sum() == 4
        algo = SimpleNamespace(tournament_type="comp_by_dom_and_crowding", random_state=np.random.default_rng(2))
        sel = TournamentSelection(func_comp=binary_tournament).do(
            problem, pop, 40, n_parents=2, algorithm=algo, random_state=np.random.default_rng(3)
        )
        parents = [[np.asarray(ind.X).round(12).tolist() for ind in pair] for pair in sel]
        return survivors.get("X").round(12).tolist(), parents

    reference = run(PLACEHOLDER_F)
    for other in [(1e9, -1e9), (-1e9, 1e9), (0.5, 0.5)]:
        assert run(other) == reference
