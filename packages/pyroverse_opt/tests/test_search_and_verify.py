"""Tests for M8 NSGA-II search, analytic benchmarks, physics cross-check, reproducibility and verification
(MSD docs/methodology/optimization.md §16 items 5–8).
"""

from __future__ import annotations

import csv
import gzip
from dataclasses import replace
from pathlib import Path

import pytest

from pyroverse_opt.evaluate import Evaluation, FixedInputs, StudyFeed
from pyroverse_opt.pareto import non_dominated_indices, scaled_igd
from pyroverse_opt.problems import Constraints, G1Problem, StudyError
from pyroverse_opt.search import (
    DEFAULT_N_GEN,
    DEFAULT_POP_SIZE,
    N_MAX,
    SearchConfig,
    adaptive_reserve_s,
    derive_time_budget,
    evaluate_grid,
    pymoo_defaults,
    run_analytic_nsga2,
    run_nsga2,
)
from pyroverse_opt.verify import reevaluate_candidate, static_flags, verify_pareto
from pyroverse_sim.biomass import BiomassSample, HeatingValueInput, characterize, heating_value

SCAN_GZ = Path(__file__).resolve().parents[3] / "reports" / "2026-12-04_m8_robustness_scan" / "points.csv.gz"


@pytest.fixture(scope="module")
def bagasse_feed() -> StudyFeed:
    # Sugarcane bagasse — Nunes et al. (2021), library record
    c = characterize(
        BiomassSample(
            name="Sugarcane bagasse — Nunes et al. (2021)",
            proximate_basis="db",
            moisture_ar=3.31,
            volatile_matter=82.25,
            fixed_carbon=16.38,
            ash=1.36,
            ultimate_basis="db",
            carbon=47.30,
            hydrogen=6.56,
            nitrogen=0.601,
        )
    )
    hv = heating_value(HeatingValueInput(estimate_method="channiwala_parikh_2002"), c)
    return StudyFeed(c, hv)


# ---- Config & budget guards --------------------------------------------------------------------------------------


def test_search_config_enforces_bounds_and_ceiling():
    cfg = SearchConfig(pop_size=40, n_gen=50, seed=7)
    assert cfg.eval_cap == 2000
    assert derive_time_budget(1800.0, 300.0) == 1500.0
    assert derive_time_budget(600.0, 300.0) == 300.0
    assert adaptive_reserve_s(10, 100, 0.05, 2.0, n_var=2) == pytest.approx((10 * 5 + 100) * 0.05 * 2.0)

    with pytest.raises(StudyError):
        SearchConfig(pop_size=8, n_gen=5)  # below POP_MIN (X-7)
    with pytest.raises(StudyError):
        SearchConfig(pop_size=200, n_gen=60)  # 12,000 > N_MAX (X-6)
    with pytest.raises(StudyError):
        SearchConfig(pop_size=50, n_gen=50, repeats=5)  # 12,500 > N_MAX
    with pytest.raises(StudyError):
        SearchConfig(pop_size=40, n_gen=10, time_budget_s=2000.0)  # > 1500 s (PD-7)
    assert N_MAX == 10_000


def test_pymoo_defaults_are_introspected_and_recorded():
    d = pymoo_defaults()
    assert d["pymoo_version"].startswith("0.6.")
    assert d["method"] == "NSGA-II"
    assert d["sampling"] == "LHS"
    assert d["crossover"]["type"] == "SBX"
    assert d["mutation"]["type"] == "PM"


# ---- §16 item 5: Analytic benchmarks ZDT1 and ZDT2 (Q7b reference-resolution rule) -------------------------------


@pytest.mark.parametrize("bench", ["zdt1", "zdt2"])
def test_analytic_benchmark_nsga2_passes_q7b_igd_rule(bench):
    # ZDT1/ZDT2 have 30 continuous variables; pop 100 × 200 gen reaches the analytic Pareto front cleanly.
    res = run_analytic_nsga2(bench, pop_size=100, n_gen=200, seed=42)
    assert res["n_front"] >= 20
    # Q7(b) as amended 2026-12-08 (MSD §16, §21.3): IGD+ <= r.
    assert res["igd_plus"] <= res["resolution_r"], f"{bench}: IGD+ {res['igd_plus']:.5f} > r {res['resolution_r']:.5f}"
    assert res["passed_igd_plus"] is True


# ---- §16 item 7: Seed reproducibility on real G1 physics ---------------------------------------------------------


def test_g1_nsga2_is_reproducible_for_same_seed(bagasse_feed):
    prob = G1Problem(FixedInputs("air"))
    cfg = SearchConfig(pop_size=12, n_gen=3, seed=123, grid_check_side=0)
    r1 = run_nsga2(bagasse_feed, prob, cfg)
    r2 = run_nsga2(bagasse_feed, prob, cfg)
    assert r1.termination_reason == "generations"
    assert len(r1.candidates) == len(r2.candidates) == 36
    assert [(c.temperature_c, c.equivalence_ratio, c.evaluation.cge, c.evaluation.q_plus) for c in r1.candidates] == [
        (c.temperature_c, c.equivalence_ratio, c.evaluation.cge, c.evaluation.q_plus) for c in r2.candidates
    ]


# ---- §16 item 6: G1 physics cross-check against exhaustive scan (air and oxygen, Q7b rule) -----------------------


@pytest.mark.parametrize("agent", ["air", "oxygen"])
def test_g1_nsga2_passes_q7b_igd_against_exhaustive_grid(bagasse_feed, agent):
    prob = G1Problem(FixedInputs(agent))
    # MSD D-OP-11 defaults (pop_size=40, n_gen=50, 2,000 real two-call M4+M3+M5 evaluations).
    cfg = SearchConfig(pop_size=DEFAULT_POP_SIZE, n_gen=DEFAULT_N_GEN, seed=42, grid_check_side=0)
    res = run_nsga2(bagasse_feed, prob, cfg)
    assert res.termination_reason == "generations"
    assert res.n_failed == 0
    feas = [c.obj_min for c in res.candidates if c.obj_min is not None]
    front = [feas[i] for i in non_dominated_indices(feas)]
    assert len(front) >= 5

    # Compare against the 11,979-point scan grid (T 5 °C × ER 0.01) recorded in reports/2026-12-04_m8_robustness_scan.
    if SCAN_GZ.exists():
        ref_pts: list[tuple[float, float]] = []
        with gzip.open(SCAN_GZ, "rt", encoding="utf-8") as fh:
            for row in csv.DictReader(fh):
                if row["feed"] == "sugarcane-bagasse-nunes-2021" and row["agent"] == agent and row["outcome"] == "ok":
                    ref_pts.append((-float(row["cge"]), float(row["q_plus"])))
        ref_front = [ref_pts[i] for i in non_dominated_indices(ref_pts)]
    else:
        grid_recs, ok, _ = evaluate_grid(bagasse_feed, prob, 13, 11)
        assert ok
        g_feas = [c.obj_min for c in grid_recs if c.obj_min is not None]
        ref_front = [g_feas[i] for i in non_dominated_indices(g_feas)]

    score = scaled_igd(front, ref_front)
    print(
        f"\n[G1 {agent} 40x50] IGD={score['igd']:.5f} IGD+={score['igd_plus']:.5f} "
        f"r={score['resolution_r']:.5f} front={len(front)} ref={len(ref_front)} "
        f"ref_dom_by_nsga2={score['ref_dominated_by_front']}/{len(ref_front)} elapsed={res.elapsed_s:.1f}s"
    )
    # Q7(b) as amended 2026-12-08 (MSD §16, §21.3): the test passes when IGD+ (Ishibuchi et al. 2015) <= r. Plain IGD
    # counts grid points that the continuous search strictly dominates as error (carbon-boundary ridge); it is
    # printed above for information.
    assert score["igd_plus"] <= score["resolution_r"], (
        f"G1 {agent}: IGD+ {score['igd_plus']:.5f} > r {score['resolution_r']:.5f} "
        f"(IGD={score['igd']:.5f}, front={len(front)}, ref={len(ref_front)})"
    )


# ---- §16 item 8: Verification, tampering detection, flags, cancel, budget & abort --------------------------------


def test_verification_reproduces_front_detects_tampering_and_checks_grid(bagasse_feed):
    prob = G1Problem(FixedInputs("air"))
    cfg = SearchConfig(pop_size=12, n_gen=3, seed=9, grid_check_side=5)
    sr = run_nsga2(bagasse_feed, prob, cfg)
    feas_recs = [c for c in sr.candidates if c.obj_min is not None]
    front_local = non_dominated_indices([c.obj_min for c in feas_recs])
    front_ords = [feas_recs[i].ordinal for i in front_local]

    vr = verify_pareto(sr.candidates, front_ords, bagasse_feed, prob, grid_side=5)
    assert vr.complete is True
    assert all(vr.candidate_results[o].verified for o in front_ords)
    assert vr.grid_check["status"] in ("checked", "search_incomplete")
    assert vr.grid_check["points_evaluated"] == 25

    # Tamper with one front candidate -> verification MUST catch it.
    tampered = replace(feas_recs[front_local[0]], evaluation=replace(feas_recs[front_local[0]].evaluation, cge=0.1234))
    ver_bad = reevaluate_candidate(tampered, bagasse_feed, prob)
    assert ver_bad.verified is False
    assert "cge" in (ver_bad.reason or "")


def test_all_interpretation_flags_trigger_on_constructed_cases(bagasse_feed):
    # Synthetic deterministic evaluator so every flag (§11.3) is tested cleanly and fast.
    prob = G1Problem(
        FixedInputs("air"),
        constraints=Constraints(min_gas_lhv_mj_nm3=6.0),
    )

    def synthetic_eval(_feed, _fixed, t_c: float, er: float) -> Evaluation:
        # Fail near (900, 0.5) for failure-adjacent; dominate (650, 0.25) from +dT for locally dominated.
        if abs(t_c - 900.0) <= 7.0 and abs(er - 0.5) <= 0.015 and not (t_c == 900.0 and er == 0.5):
            return Evaluation(t_c, er, "failed", detail="injected solver error")
        cge = 0.8 + 0.0005 * (t_c - 600.0)
        q = max(0.0, 0.004 * (t_c - 700.0))
        lhv = 6.0 if abs(t_c - 750.0) < 1e-6 else 7.0
        return Evaluation(
            t_c,
            er,
            "ok",
            cge=cge,
            q=q,
            q_plus=max(q, 0.0),
            q_minus=max(-q, 0.0),
            gas_lhv_mj_nm3=lhv,
            carbon_conversion=0.995,
            solid_carbon_kg_per_kg=0.0,
            dry_gas_nm3_per_kg=2.5,
            sulfur_term_mj_per_kg=0.0,
            route_checks_passed=True,
            audit_passed=True,
        )

    from pyroverse_opt.search import CandidateRecord

    def mk(ordinal: int, t_c: float, er: float) -> CandidateRecord:
        ev = synthetic_eval(bagasse_feed, prob.fixed, t_c, er)
        return CandidateRecord(ordinal, 1, "search", t_c, er, ev, prob.classify(ev))

    c_bound = mk(1, 1200.0, 0.25)  # at upper T bound
    c_constr = mk(2, 750.0, 0.25)  # g(C-G3) = 0 -> at constraint
    c_fail_adj = mk(3, 900.0, 0.50)  # neighbour fails -> failure-adjacent
    c_loc_dom = mk(4, 650.0, 0.25)  # +dT gives higher CGE at same Q+=0 -> locally dominated

    assert "at bound" in static_flags(c_bound, prob)
    assert "at constraint" in static_flags(c_constr, prob)

    vr = verify_pareto(
        [c_bound, c_constr, c_fail_adj, c_loc_dom],
        [1, 2, 3, 4],
        bagasse_feed,
        prob,
        grid_side=0,
        evaluator=synthetic_eval,
    )
    assert vr.complete is True
    assert "at bound" in vr.candidate_results[1].flags
    assert "at constraint" in vr.candidate_results[2].flags
    assert "failure-adjacent" in vr.candidate_results[3].flags
    assert "locally dominated" in vr.candidate_results[4].flags

    # Deadline hit after re-eval triggers "not checked" on local checks.
    calls = {"n": 0}

    def fake_clock() -> float:
        calls["n"] += 1
        # Allow the 4 mandatory re-evals (calls 1..4), then exceed deadline (10.0) for grid & local checks.
        return 1.0 if calls["n"] <= 4 else 20.0

    vr_short = verify_pareto(
        [c_bound, c_constr, c_fail_adj, c_loc_dom],
        [1, 2, 3, 4],
        bagasse_feed,
        prob,
        grid_side=5,
        evaluator=synthetic_eval,
        time_deadline=10.0,
        clock=fake_clock,
    )
    assert vr_short.complete is True
    assert vr_short.grid_check["status"] == "not_checked"
    assert all("not checked" in vr_short.candidate_results[o].flags for o in (1, 2, 3, 4))

    # Deadline hit during mandatory re-evaluation -> complete=False ("verification incomplete").
    vr_incomplete = verify_pareto(
        [c_bound],
        [1],
        bagasse_feed,
        prob,
        grid_side=0,
        evaluator=synthetic_eval,
        time_deadline=0.5,
        clock=lambda: 10.0,
    )
    assert vr_incomplete.complete is False
    assert "verification incomplete" in (vr_incomplete.reason or "")


def test_search_cancel_budget_and_abort_rules(bagasse_feed):
    prob = G1Problem(FixedInputs("air"))

    # Cooperative cancel before batch 2
    batches_seen = []
    sr_cancel = run_nsga2(
        bagasse_feed,
        prob,
        SearchConfig(pop_size=12, n_gen=5, seed=1, grid_check_side=0),
        evaluator=lambda f, fx, t, er: Evaluation(
            t, er, "ok", cge=0.85, q=0.2, q_plus=0.2, q_minus=0.0, gas_lhv_mj_nm3=6.0, carbon_conversion=0.99
        ),
        should_cancel=lambda: len(batches_seen) >= 1,
        on_batch=lambda b, recs, *_: batches_seen.append(b),
    )
    assert sr_cancel.termination_reason == "cancelled"
    assert sr_cancel.batches_completed == 1

    # Abort rule (>25% failed in batch)
    sr_abort = run_nsga2(
        bagasse_feed,
        prob,
        SearchConfig(pop_size=12, n_gen=5, seed=1, grid_check_side=0),
        evaluator=lambda f, fx, t, er: Evaluation(t, er, "failed", detail="boom"),
    )
    assert sr_abort.termination_reason == "aborted"
    assert sr_abort.batches_completed == 1
    assert "last batch" in (sr_abort.abort_detail or "")
