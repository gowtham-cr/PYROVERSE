"""Tests of the M7 data pipeline and HHV baseline (MSD docs/methodology/ml-baseline.md).

They check the protocol itself (curation, leak-free splits, selection on validation only, conformal interval,
domain check, determinism) and that every output is labelled as an ML prediction. They do not assert any accuracy
target: the metrics are reported as obtained.
"""

import math

import numpy as np
import pytest

from pyroverse_ml import hhv, registry
from pyroverse_sim.biomass.heating_value import channiwala_parikh


@pytest.fixture(scope="module")
def trained():
    return hhv.train()


def test_curated_dataset_is_experimental_traceable_and_deduplicated():
    ds = hhv.load_dataset()
    cur = ds.curation
    assert cur["source_sha256"] == "ff82a9e2e9d9bb9a36e58bacc863534b3d51f9e2f5b0686facbe10db0d9a10bb"
    assert len(ds.y) == cur["rows_kept"] == cur["rows_read"] - len(cur["excluded"])
    assert sum(cur["exclusions_by_reason"].values()) == len(cur["excluded"])
    compilations = {c["id"] for c in registry.DATASETS[0]["compilations"]}
    assert set(ds.sources) == compilations
    assert np.all((ds.X >= 0) & (ds.X <= 100)) and np.all((ds.y >= 5) & (ds.y <= 40))
    assert np.all(ds.X.sum(axis=1) <= 100.5)
    keys = {tuple(np.round(np.r_[x, y], 2)) for x, y in zip(ds.X, ds.y, strict=True)}
    assert len(keys) == len(ds.y), "exact duplicates remain"
    raw = hhv._data_file("hhv_ultimate_v1.csv").read_text(encoding="utf-8").splitlines()
    assert all(line.endswith("experimental (literature compilation)") for line in raw[1:])


def test_split_is_grouped_disjoint_and_deterministic():
    ds = hhv.load_dataset()
    tr, te = hhv.split(ds)
    assert not set(ds.groups[tr]) & set(ds.groups[te])
    assert len(tr) + len(te) == len(ds.y) and not set(tr) & set(te)
    assert abs(len(set(ds.groups[te])) / len(set(ds.groups)) - hhv.TEST_FRACTION) < 0.01
    tr2, te2 = hhv.split(ds)
    assert np.array_equal(te, te2)


def test_selection_uses_validation_only_and_all_candidates_are_reported(trained):
    c = trained.card
    assert c["selected"] == min(c["validation"], key=lambda k: c["validation"][k]["mae_mean"])
    assert set(c["test"]) == set(hhv.candidates()) == set(c["validation"])
    assert all(len(v["folds"]) == hhv.N_FOLDS for v in c["validation"].values())


def test_reported_test_metrics_equal_the_held_out_predictions(trained):
    y = np.array([p["measured"] for p in trained.test_points])
    p = np.array([p["predicted"] for p in trained.test_points])
    m = hhv.metrics(y, p)
    for k in ("mae", "rmse", "r2"):
        assert m[k] == pytest.approx(trained.card["test"][trained.card["selected"]][k], rel=1e-12)
    cov = float(np.mean(np.abs(y - p) <= trained.q90))
    assert cov == pytest.approx(trained.card["interval"]["test_coverage"], rel=1e-12)


def test_conformal_half_width_is_the_grouped_out_of_fold_quantile(trained):
    ds = hhv.load_dataset()
    tr, _ = hhv.split(ds)
    oof, _ = hhv._oof(hhv.candidates()[trained.model_name], ds.X[tr], ds.y[tr], ds.groups[tr])
    res = np.sort(np.abs(ds.y[tr] - oof))
    k = math.ceil((len(res) + 1) * (1 - hhv.ALPHA))
    assert trained.q90 == pytest.approx(res[k - 1], rel=1e-12)


def test_leave_one_compilation_out_excludes_shared_feedstock_names(trained):
    loco = trained.card["leave_one_compilation_out"]
    ds = hhv.load_dataset()
    assert {r["held_out_source"] for r in loco} == set(ds.sources)
    for r in loco:
        te = ds.sources == r["held_out_source"]
        shared = np.array([g in set(ds.groups[te]) for g in ds.groups])
        assert r["n_train"] == int((~te & ~shared).sum())


def test_training_is_deterministic(trained):
    hhv.train.cache_clear()
    again = hhv.train()
    assert again.card == trained.card


def test_reference_is_the_m1_channiwala_parikh_correlation():
    x = np.array([[47.3, 6.56, 44.0, 0.6, 0.1]])
    assert hhv.cp_reference(x)[0] == pytest.approx(channiwala_parikh(47.3, 6.56, 0.1, 44.0, 0.6, 1.44), rel=1e-12)


def test_predictions_are_labelled_ml_with_interval_and_domain_check(trained):
    p = hhv.predict(47.3, 6.56, 44.0, 0.6, 0.0)
    assert p.provenance == "ml_prediction" and p.model_id == hhv.MODEL_ID
    assert p.upper - p.lower == pytest.approx(2 * trained.q90, rel=1e-12)
    assert p.in_domain and p.lower < p.hhv_mj_kg < p.upper
    far = hhv.predict(20.0, 0.5, 79.0, 0.0, 0.0)
    assert not far.in_domain and far.domain_notes
    with pytest.raises(ValueError):
        hhv.predict(60, 10, 40, 1, 0)


def test_registry_marks_unsupported_tasks_pending_and_lists_licences():
    tasks = {t["id"]: t for t in registry.TASKS}
    assert tasks["hhv_ultimate"]["status"] == "trained"
    assert (
        tasks["gasification_composition"]["status"] == "pending"
        and tasks["gasification_composition"]["model_id"] is None
    )
    assert tasks["pyrolysis_yields"]["status"] == "pending"
    for d in registry.DATASETS:
        assert d["licence"] and d["status"] in {"used", "deferred", "insufficient", "excluded"}
    simulated = [d for d in registry.DATASETS if d["data_origin"].startswith("simulated")]
    assert simulated and all(d["status"] == "excluded" for d in simulated)


def test_served_model_reproduces_the_recorded_v1_card(trained):
    """The validated v1.0.0 results (MSD §9) are preserved: a regression check, not an accuracy target."""
    c = trained.card
    assert (c["model_version"], c["selected"], c["n_rows"], c["n_groups"]) == ("1.0.0", "random_forest", 720, 579)
    assert (c["split"]["n_train"], c["split"]["n_test"]) == (576, 144)
    recorded = {
        "linear": (0.757, 0.708, 0.994, 0.860),
        "random_forest": (0.677, 0.699, 0.996, 0.859),
        "gradient_boosting": (0.778, 0.702, 0.980, 0.864),
    }
    for name, (val, mae, rmse, r2) in recorded.items():
        got = (c["validation"][name]["mae_mean"], *(c["test"][name][k] for k in ("mae", "rmse", "r2")))
        assert got == pytest.approx((val, mae, rmse, r2), abs=5e-4), name
    ref = c["reference_channiwala_parikh_test"]
    assert (ref["mae"], ref["rmse"], ref["r2"]) == pytest.approx((0.770, 1.077, 0.835), abs=5e-4)
    assert c["interval"]["half_width_mj_kg"] == pytest.approx(1.615, abs=5e-4)
    assert round(c["interval"]["test_coverage"] * 144) == 130
    assert c["reference"]["id"] == "channiwala_parikh" and "10.1016/S0016-2361(01)00131-4" in c["reference"]["citation"]
