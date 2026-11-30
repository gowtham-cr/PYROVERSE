"""API integration of the AI models (M7; MSD docs/methodology/ml-baseline.md).

These tests check registry, protocol outputs, labelling and separation; they do not assert an accuracy target.
"""

import pathlib

import pytest
from tests.test_flowsheet import FEED, feed_run

from app.services import ml as ml_service


@pytest.fixture(scope="module")
def ready():
    ml_service.ensure_training().join(ml_service.TRAIN_TIMEOUT_S)


def test_dataset_registry_lists_sources_licences_and_curation(client):
    r = client.get("/api/v1/ml/datasets")
    assert r.status_code == 200, r.text
    d = r.json()
    used = [x for x in d["datasets"] if x["status"] == "used"]
    assert len(used) == 1 and used[0]["licence"] == "MIT" and used[0]["doi"] == "10.17632/t8x96g88p3.2"
    assert {c["id"] for c in used[0]["compilations"]} == {"qian2016", "nhuchhen2017", "ghugare2014"}
    assert any(x["status"] == "insufficient" and "zenodo" in x["url"] for x in d["datasets"])
    assert all(x["status"] == "excluded" for x in d["datasets"] if x["data_origin"].startswith("simulated"))
    c = d["curation"]
    assert c["rows_kept"] == sum(v["kept"] for v in c["by_source"].values())
    assert c["rows_read"] - c["rows_kept"] == sum(c["exclusions_by_reason"].values())


def test_model_card_reports_validation_test_and_external_checks(client, ready):
    r = client.get("/api/v1/ml/models")
    assert r.status_code == 200, r.text
    m = r.json()
    assert m["state"] == "ready"
    tasks = {t["id"]: t for t in m["tasks"]}
    assert tasks["gasification_composition"]["status"] == "pending" and tasks["pyrolysis_yields"]["status"] == "pending"
    card = m["card"]
    assert card["provenance"] == "ml_prediction"
    assert set(card["validation"]) == set(card["test"]) == {"linear", "random_forest", "gradient_boosting"}
    assert card["selected"] == min(card["validation"], key=lambda k: card["validation"][k]["mae_mean"])
    assert {x["held_out_source"] for x in card["leave_one_compilation_out"]} == {
        "qian2016",
        "nhuchhen2017",
        "ghugare2014",
    }
    assert 0 < card["interval"]["test_coverage"] <= 1
    assert len(m["test_points"]) == card["split"]["n_test"]


def test_prediction_is_labelled_ml_with_interval_and_reference(client, ready):
    b = {"carbon": 47.3, "hydrogen": 6.56, "oxygen": 44.0, "nitrogen": 0.6, "sulfur": 0.0}
    r = client.post("/api/v1/ml/hhv/predict", json=b)
    assert r.status_code == 200, r.text
    p = r.json()
    assert p["provenance"] == "ml_prediction" and p["level"] == pytest.approx(0.9)
    assert p["lower_mj_kg"] < p["hhv_mj_kg"] < p["upper_mj_kg"] and p["in_domain"]
    assert p["measured_hhv_mj_kg_db"] is None and p["source"] == "entered composition"
    assert any("not used by any engineering model" in w for w in p["warnings"])


def test_prediction_from_a_saved_run_uses_its_dry_basis_analysis(client, ready):
    run_id = feed_run(client)
    r = client.post("/api/v1/ml/hhv/predict", json={"feed_run_id": run_id})
    assert r.status_code == 200, r.text
    p = r.json()
    assert p["inputs_wt_pct_db"]["C"] == pytest.approx(FEED["carbon"])
    assert p["measured_hhv_mj_kg_db"] == pytest.approx(FEED["hhv_measured_mj_kg"])
    assert any("not independent" in w for w in p["warnings"])


def test_invalid_inputs_are_refused(client, ready):
    r = client.post("/api/v1/ml/hhv/predict", json={"carbon": 50})
    assert r.status_code == 422
    r = client.post(
        "/api/v1/ml/hhv/predict", json={"carbon": 60, "hydrogen": 10, "oxygen": 40, "nitrogen": 1, "sulfur": 0}
    )
    assert r.status_code == 422 and "exceed" in r.text
    r = client.post("/api/v1/ml/hhv/predict", json={"feed_run_id": "00000000-0000-0000-0000-000000000000"})
    assert r.status_code == 422 and r.json()["errors"][0]["field"] == "feed_run_id"


def test_engineering_services_do_not_use_ml():
    services = pathlib.Path(__file__).resolve().parents[1] / "app" / "services"
    users = sorted(p.name for p in services.glob("*.py") if "pyroverse_ml" in p.read_text(encoding="utf-8"))
    assert users == ["ml.py"]
