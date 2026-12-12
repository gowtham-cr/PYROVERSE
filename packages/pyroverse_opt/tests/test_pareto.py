"""Tests for Pareto dominance, ranks, 2D hypervolume and Q7(b) scaled IGD (MSD optimization.md §9, §16)."""

from __future__ import annotations

import math

import numpy as np
import pytest

from pyroverse_opt.pareto import (
    dominates,
    hypervolume_2d,
    non_dominated_indices,
    non_dominated_ranks,
    normalized_hypervolume_history,
    scaled_igd,
)


def test_dominates_and_non_dominated_sorting():
    assert dominates((-0.9, 0.5), (-0.8, 0.5))
    assert dominates((-0.9, 0.4), (-0.9, 0.5))
    assert not dominates((-0.9, 0.5), (-0.9, 0.5))
    assert not dominates((-0.9, 0.6), (-0.8, 0.5))

    pts = [
        (-0.85, 0.0),  # front
        (-0.95, 1.0),  # front
        (-0.80, 0.5),  # dominated by 0
        (-1.05, 2.5),  # front
        (-0.90, 1.2),  # dominated by 1
        (-0.95, 1.0),  # exact tie with 1
    ]
    front = non_dominated_indices(pts)
    assert front == [3, 1, 0]
    ranks = non_dominated_ranks(pts)
    assert ranks[0] == ranks[1] == ranks[3] == ranks[5] == 0
    assert ranks[2] == 1 and ranks[4] == 1


def test_hypervolume_2d_matches_exact_geometry():
    # Two front points (0, 1) and (1, 0) with ref (2, 2):
    # area = (2 - 0)*(2 - 1) + (2 - 1)*(1 - 0) = 2 + 1 = 3.0
    assert hypervolume_2d([(0.0, 1.0), (1.0, 0.0)], (2.0, 2.0)) == pytest.approx(3.0)
    # Adding dominated point (1.5, 1.5) leaves HV unchanged
    assert hypervolume_2d([(0.0, 1.0), (1.0, 0.0), (1.5, 1.5)], (2.0, 2.0)) == pytest.approx(3.0)
    # Empty or outside ref -> 0
    assert hypervolume_2d([], (2.0, 2.0)) == 0.0
    assert hypervolume_2d([(3.0, 0.0)], (2.0, 2.0)) == 0.0


def test_normalized_hypervolume_history_is_monotone_and_handles_infeasible():
    empty = normalized_hypervolume_history([(1, []), (2, [])])
    assert empty["feasible"] is False
    assert empty["history"] == []

    hist = normalized_hypervolume_history(
        [
            (1, [(-0.80, 1.0), (-0.90, 2.0)]),
            (2, [(-0.85, 0.5)]),
            (3, [(-1.00, 3.0), (-0.86, 0.0)]),
        ],
        margin=0.10,
    )
    assert hist["feasible"] is True
    assert len(hist["history"]) == 3
    hvs = [h["hypervolume"] for h in hist["history"]]
    assert hvs[0] <= hvs[1] <= hvs[2]
    assert hist["reference_point_physical"]["cge"] < 0.80  # worse than worst CGE
    assert hist["reference_point_physical"]["q_plus"] > 3.0  # worse than worst Q+


def test_scaled_igd_reference_resolution_rule():
    # Uniform diagonal line from (0, 1) to (1, 0) with 11 points -> spacing sqrt(2)/10
    ref = [(i / 10.0, 1.0 - i / 10.0) for i in range(11)]
    exact = scaled_igd(ref, ref)
    assert exact["igd"] == pytest.approx(0.0)
    assert exact["resolution_r"] == pytest.approx(math.sqrt(2) / 10.0)
    assert exact["passed"] is True

    # Far-away front fails
    bad = scaled_igd([(1.0, 1.0)], ref)
    assert bad["passed"] is False
    assert bad["igd"] > bad["resolution_r"]


# ---- Q7(b) as amended 2026-12-08: IGD+ <= r (MSD §16, §21.3) ------------------------------------------------------

REF = [(i / 10.0, 1.0 - i / 10.0) for i in range(11)]  # objectives already span [0, 1]; r = sqrt(2) / 10
R = math.sqrt(2) / 10.0


def test_igd_plus_is_zero_on_the_reference_and_passes():
    s = scaled_igd(REF, REF)
    assert s["igd_plus"] == pytest.approx(0.0, abs=1e-15)
    assert s["passed_igd_plus"] is True


def test_igd_plus_does_not_penalize_a_front_that_dominates_the_reference():
    # The case that motivated the amendment: every front point is strictly better than a reference point (both
    # objectives minimised), far enough that plain IGD exceeds r. IGD+ is exactly 0 and the rule passes.
    better = [(x - 0.2, y - 0.2) for x, y in REF]
    s = scaled_igd(better, REF)
    assert s["igd_plus"] == 0.0
    assert s["passed_igd_plus"] is True
    assert s["igd"] > s["resolution_r"] and s["passed"] is False
    assert s["ref_dominated_by_front"] == len(REF)


def test_igd_plus_boundary_is_inclusive_at_r():
    # A front shifted worse by a in both scaled objectives has IGD+ = IGD = a * sqrt(2). Just below r passes,
    # just above r fails (relative margin 1e-9, far above floating-point noise).
    def shifted(a: float):
        return scaled_igd([(x + a, y + a) for x, y in REF], REF)

    below = shifted(0.1 * (1 - 1e-9))
    above = shifted(0.1 * (1 + 1e-9))
    assert below["resolution_r"] == pytest.approx(R, rel=1e-12)
    assert below["igd_plus"] == pytest.approx(below["igd"], rel=1e-12)
    assert below["igd_plus"] < R and below["passed_igd_plus"] is True
    assert above["igd_plus"] > R and above["passed_igd_plus"] is False


def test_igd_plus_counts_only_the_shortfall_and_never_exceeds_igd():
    # Worse by 0.3 in the first objective, better by 0.4 in the second: plain IGD is the full distance 0.5,
    # IGD+ only the shortfall 0.3 (single reference point, so the scaling span is 1 and nothing else is nearer).
    s = scaled_igd([(0.8, 0.1)], [(0.5, 0.5)])
    assert s["igd"] == pytest.approx(0.5, rel=1e-12)
    assert s["igd_plus"] == pytest.approx(0.3, rel=1e-12)
    assert s["passed_igd_plus"] is False  # r = 0 for a single reference point
    # A gap: one reference point far from every front point is penalised (coverage is still tested).
    gapped = scaled_igd(REF[:5], REF)
    assert gapped["igd_plus"] > R and gapped["passed_igd_plus"] is False
    # IGD+ <= IGD for any front (per reference point, ||max(d, 0)|| <= ||d||).
    rng = np.random.default_rng(20261208)
    for _ in range(200):
        front = [tuple(p) for p in rng.uniform(-0.5, 1.5, size=(int(rng.integers(1, 15)), 2))]
        s = scaled_igd(front, REF)
        assert s["igd_plus"] <= s["igd"] + 1e-15


def test_igd_plus_edge_cases():
    # Empty front: fails both rules.
    empty = scaled_igd([], REF)
    assert empty["igd_plus"] == math.inf and empty["passed_igd_plus"] is False
    # Empty reference: nothing to compare against, never a pass.
    none = scaled_igd(REF, [])
    assert none["igd_plus"] is None and none["passed_igd_plus"] is False
    # Single-point reference: r = 0, so only a front that reaches or dominates that point passes.
    one = [(0.5, 0.5)]
    assert scaled_igd([(0.5, 0.5)], one)["passed_igd_plus"] is True
    assert scaled_igd([(0.4, 0.5)], one)["passed_igd_plus"] is True
    assert scaled_igd([(0.5, 0.6)], one)["passed_igd_plus"] is False
