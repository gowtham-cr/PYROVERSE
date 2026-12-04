"""Tests of the evaluation report (MSD docs/methodology/ml-baseline.md §12).

They check that the report is computed from the same held-out predictions as the model card, that it changes no
model, that the bootstrap resamples feedstock groups, and that the feature experiment uses the training set only.
They assert no accuracy target.
"""

import numpy as np
import pytest

from pyroverse_ml import evaluation, hhv, hhv_proximate


@pytest.fixture(scope="module", params=["hhv_ultimate", "hhv_proximate"])
def task(request):
    module = {"hhv_ultimate": hhv, "hhv_proximate": hhv_proximate}[request.param]
    t = module.train()
    card_before = repr(t.card)
    report = evaluation.report(request.param)
    return t, report, card_before


def test_report_changes_no_model_and_matches_the_card(task):
    t, r, card_before = task
    assert repr(t.card) == card_before
    c = t.card
    y = np.array([p["measured"] for p in r["points"]])
    sel = np.array([p["predicted"] for p in r["points"]])
    ref = np.array([p["reference"] for p in r["points"]])
    assert len(y) == c["split"]["n_test"] and r["selected"] == c["selected"]
    assert hhv.metrics(y, sel)["mae"] == pytest.approx(c["test"][c["selected"]]["mae"], rel=1e-12)
    assert hhv.metrics(y, ref)["mae"] == pytest.approx(c[f"reference_{r['reference']}_test"]["mae"], rel=1e-12)
    assert [p["predicted"] for p in r["points"]] == [p["predicted"] for p in t.test_points]
    ninety = next(lv for lv in r["coverage"]["levels"] if lv["level"] == 0.9)
    assert ninety["half_width_mj_kg"] == pytest.approx(t.q90, rel=1e-12)
    assert ninety["test_coverage"] == pytest.approx(c["interval"]["test_coverage"], rel=1e-12)
    assert np.mean([p["covered"] for p in r["points"]]) == pytest.approx(c["interval"]["test_coverage"])
    assert np.mean([p["in_domain"] for p in r["points"]]) == pytest.approx(c["domain"]["test_in_domain_fraction"])


def test_bootstrap_intervals_contain_the_point_values_and_cover_every_model(task):
    t, r, _ = task
    b = r["test_bootstrap"]
    assert set(b["ci95"]) == {*t.fitted, r["reference"]}
    assert b["n_groups"] == t.card["split"]["test_groups"]
    for name, m in t.card["test"].items():
        for k in ("mae", "rmse", "r2"):
            lo, hi = b["ci95"][name][k]
            assert lo <= m[k] <= hi
    pairs = {(p["a"], p["b"]) for p in b["paired_mae"]}
    assert (r["selected"], r["reference"]) in pairs
    for p in b["paired_mae"]:
        lo, hi = p["ci95"]
        expected = "a lower" if hi < 0 else "b lower" if lo > 0 else "not distinguishable"
        assert p["conclusion"] == expected


def test_coverage_breakdowns_partition_the_test_set(task):
    t, r, _ = task
    n = t.card["split"]["n_test"]
    cov = r["coverage"]
    assert sum(v["n"] for v in cov["by_source"].values()) == n
    assert sum(v["n"] for v in cov["by_domain"].values()) == n
    widths = [lv["half_width_mj_kg"] for lv in cov["levels"]]
    assert widths == sorted(widths)
    for lv in cov["levels"]:
        lo, hi = lv["nominal_range"]
        assert lo <= lv["level"] <= hi
    assert {x["held_out_source"] for x in cov["leave_one_compilation_out"]} == {
        x["held_out_source"] for x in t.card["leave_one_compilation_out"]
    }


def test_leakage_audit_matches_across_groups_within_the_tolerance(task):
    t, r, _ = task
    L = r["leakage"]
    assert L["n_test"] == t.card["split"]["n_test"]
    assert L["without_near_identical"]["n"] == L["n_test"] - L["n_near_identical"]
    assert len(L["examples"]) == min(L["n_near_identical"], evaluation.MAX_EXAMPLES)
    for e in L["examples"]:
        assert e["max_feature_difference_wt_pct"] <= evaluation.NEAR_TOL_WT_PCT


def test_feature_experiment_is_validation_only_and_not_adopted(task):
    t, r, _ = task
    fe = r["feature_experiment"]
    assert fe["adopted"] is False and fe["features_added"] == list(t.spec.derived_names)
    for name, row in fe["candidates"].items():
        assert row["base_mae_mean"] == pytest.approx(t.card["validation"][name]["mae_mean"], rel=1e-12)
        assert len(row["fold_differences"]) == hhv.N_FOLDS
    assert t.model.n_features_in_ == len(t.spec.features)


def test_bootstrap_resamples_groups_and_is_deterministic():
    y = np.array([10.0, 10.0, 10.0, 20.0, 30.0, 25.0])
    groups = np.array(["a", "a", "a", "b", "c", "d"])
    preds = {"good": y + 0.1, "bad": y + np.array([2.0, -2.0, 2.0, -2.0, 2.0, -2.0])}
    one = evaluation.bootstrap(y, preds, groups, [("good", "bad")])
    two = evaluation.bootstrap(y, preds, groups, [("good", "bad")])
    assert one == two and one["n_groups"] == 4
    assert one["paired_mae"][0]["conclusion"] == "a lower"
    assert one["ci95"]["good"]["mae"] == pytest.approx([0.1, 0.1])


def test_atomic_ratios_are_molar():
    x = np.array([[50.0, 6.0, 43.0, 0.5, 0.5]])
    hc, oc = hhv._atomic_ratios(x)[0]
    assert hc == pytest.approx((6.0 / 1.008) / (50.0 / 12.011))
    assert oc == pytest.approx((43.0 / 15.999) / (50.0 / 12.011))


def test_unknown_task_is_refused():
    with pytest.raises(KeyError):
        evaluation.report("gasification_composition")
