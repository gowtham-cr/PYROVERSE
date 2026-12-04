"""Tests of the HHV-from-proximate baseline (MSD docs/methodology/ml-baseline.md §11).

As for the ultimate-analysis baseline, they check curation, leak-free splits, selection on validation only, the
reference correlation, the interval and domain check, and labelling. They assert no accuracy target.
"""

import json

import numpy as np
import pytest

from pyroverse_ml import hhv, hhv_proximate, registry


@pytest.fixture(scope="module")
def trained():
    return hhv_proximate.train()


def test_curated_dataset_is_experimental_traceable_and_deduplicated():
    ds = hhv_proximate.load_dataset()
    cur = ds.curation
    assert cur["source_sha256"] == "b0a1431910af629263ac27f6e14e3d65915a9bf0939c6f30f1f04ced166ff663"
    assert len(ds.y) == cur["rows_kept"] == cur["rows_read"] - len(cur["excluded"])
    assert sum(cur["exclusions_by_reason"].values()) == len(cur["excluded"])
    assert cur["groups"] == len(set(ds.groups))
    entry = next(d for d in registry.DATASETS if d["id"] == "kijkarncharoensin_proximate_v2")
    assert entry["status"] == "used" and entry["licence"] == "MIT"
    assert set(ds.sources) == {c["id"] for c in entry["compilations"]}
    assert "DashtiS1" in cur["sheets_not_used"] and "Proximate" in cur["sheets_not_used"]
    assert np.all((ds.X >= 0) & (ds.X <= 100)) and np.all((ds.y >= 5) & (ds.y <= 40))
    assert np.all(np.abs(ds.X.sum(axis=1) - 100) <= hhv_proximate.CLOSURE_TOL)
    keys = {tuple(np.round(np.r_[x, y], 2)) for x, y in zip(ds.X, ds.y, strict=True)}
    assert len(keys) == len(ds.y), "exact duplicates remain"
    raw = hhv._data_file("hhv_proximate_v1.csv").read_text(encoding="utf-8").splitlines()
    assert raw[0] == "source,sheet_row,name,group,VM,FC,ASH,HHV,data_origin"
    assert all(line.endswith("experimental (literature compilation)") for line in raw[1:])
    by_source = {s: int((ds.sources == s).sum()) for s in set(ds.sources)}
    assert by_source == {s: c["kept"] for s, c in cur["by_source"].items()}


def test_curation_log_names_each_excluded_row_and_its_reason():
    cur = json.loads(hhv._data_file("hhv_proximate_v1_curation.json").read_text(encoding="utf-8"))
    assert all({"source", "sheet_row", "name", "reason"} <= set(e) for e in cur["excluded"])
    assert len(cur["rules"]) >= 5 and cur["sheets_used"] == {
        "Qian2016": "qian2016",
        "NhuchhenS2": "nhuchhen2017",
        "GhugareS1": "ghugare2014",
    }


def test_split_is_grouped_and_disjoint(trained):
    ds = hhv_proximate.load_dataset()
    tr, te = trained.train_idx, trained.test_idx
    assert not set(ds.groups[tr]) & set(ds.groups[te])
    assert len(tr) + len(te) == len(ds.y) and not set(tr) & set(te)
    assert trained.card["split"]["n_test"] == len(te)


def test_selection_uses_validation_only_and_all_candidates_are_reported(trained):
    c = trained.card
    assert c["model_id"] == hhv_proximate.MODEL_ID and c["dataset"] == hhv_proximate.DATASET
    assert c["selected"] == min(c["validation"], key=lambda k: c["validation"][k]["mae_mean"])
    assert set(c["test"]) == set(hhv.candidates()) == set(c["validation"])
    assert set(c["domain"]["ranges_wt_pct"]) == set(hhv_proximate.FEATURES)


def test_reported_metrics_and_interval_equal_the_held_out_predictions(trained):
    ds = hhv_proximate.load_dataset()
    te = trained.test_idx
    p = trained.model.predict(ds.X[te])
    m = hhv.metrics(ds.y[te], p)
    for k in ("mae", "rmse", "r2"):
        assert m[k] == pytest.approx(trained.card["test"][trained.card["selected"]][k], rel=1e-12)
    ref = hhv.metrics(ds.y[te], hhv_proximate.parikh_reference(ds.X[te]))
    assert ref == pytest.approx(trained.card["reference_parikh_2005_test"], rel=1e-12)
    assert trained.q90 == pytest.approx(hhv.conformal_quantile(trained.oof_residuals, hhv.ALPHA), rel=1e-12)
    cov = float(np.mean(np.abs(ds.y[te] - p) <= trained.q90))
    assert cov == pytest.approx(trained.card["interval"]["test_coverage"], rel=1e-12)


def test_leave_one_compilation_out_excludes_shared_feedstock_names(trained):
    ds = hhv_proximate.load_dataset()
    loco = trained.card["leave_one_compilation_out"]
    assert {r["held_out_source"] for r in loco} == set(ds.sources)
    for r in loco:
        te = ds.sources == r["held_out_source"]
        shared = np.array([g in set(ds.groups[te]) for g in ds.groups])
        assert r["n_train"] == int((~te & ~shared).sum())


def test_reference_is_the_parikh_2005_correlation():
    # HHV = 0.3536 FC + 0.1559 VM − 0.0078 ash (Parikh, Channiwala & Ghosal 2005), by hand for VM 75, FC 18, ash 7
    x = np.array([[75.0, 18.0, 7.0]])
    assert hhv_proximate.parikh_reference(x)[0] == pytest.approx(0.3536 * 18 + 0.1559 * 75 - 0.0078 * 7, rel=1e-12)
    assert hhv_proximate.parikh_reference(x)[0] == pytest.approx(18.0027, abs=1e-4)
    assert "10.1016/j.fuel.2004.10.010" in hhv_proximate.SPEC.reference.citation


def test_predictions_are_labelled_ml_with_interval_and_domain_check(trained):
    p = hhv_proximate.predict(78.0, 17.0, 5.0)
    assert p.provenance == "ml_prediction" and p.model_id == hhv_proximate.MODEL_ID
    assert p.upper - p.lower == pytest.approx(2 * trained.q90, rel=1e-12)
    assert p.in_domain and p.lower < p.hhv_mj_kg < p.upper
    assert p.reference_mj_kg == pytest.approx(hhv_proximate.parikh_reference(np.array([[78.0, 17.0, 5.0]]))[0])
    far = hhv_proximate.predict(5.0, 5.0, 90.0)
    assert not far.in_domain and far.domain_notes
    with pytest.raises(ValueError, match="sum to 100"):
        hhv_proximate.predict(70.0, 10.0, 5.0)
    with pytest.raises(ValueError, match="VM"):
        hhv_proximate.predict(-1.0, 96.0, 5.0)


def test_registry_lists_the_proximate_task_as_trained():
    tasks = {t["id"]: t for t in registry.TASKS}
    assert tasks["hhv_proximate"]["status"] == "trained"
    assert tasks["hhv_proximate"]["model_id"] == hhv_proximate.MODEL_ID
    assert str(len(hhv_proximate.load_dataset().y)) in tasks["hhv_proximate"]["note"]
