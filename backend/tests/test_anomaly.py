"""Tests for physics-based anomaly checks (decision A-2; POST /api/v1/calc/anomaly)."""

from __future__ import annotations

from tests.test_flowsheet import FEED, feed_run


def test_normal_biomass_and_gasification_runs_report_no_anomalies(client):
    fid = feed_run(client)
    r_bio = client.post("/api/v1/calc/anomaly", json={"run_id": fid})
    assert r_bio.status_code == 200, r_bio.text
    d = r_bio.json()
    assert d["provenance"] == "engineering_calculation"
    assert d["status"] == "normal"
    assert d["checks_evaluated"] >= 3
    assert d["findings"] == []

    gas = client.post(
        "/api/v1/runs/gasification",
        json={
            "name": "Air 800C ER 0.3",
            "feed_run_id": fid,
            "agent": "air",
            "temperature_mode": "specified",
            "temperature_c": 800.0,
            "equivalence_ratio": 0.3,
        },
    )
    assert gas.status_code == 201, gas.text
    r_gas = client.post("/api/v1/calc/anomaly", json={"run_id": gas.json()["id"]})
    assert r_gas.status_code == 200, r_gas.text
    dg = r_gas.json()
    assert dg["provenance"] == "engineering_calculation"
    assert dg["status"] == "normal"


def test_biomass_negative_ar_lhv_and_high_ash_flagged(client):
    wet = {
        **FEED,
        "name": "Ultra-wet high-ash residue",
        "moisture_ar": 90.0,
        "ash": 35.0,
        "volatile_matter": 50.0,
        "fixed_carbon": 15.0,
        "carbon": 30.0,
        "hydrogen": 4.0,
        "nitrogen": 0.5,
        "sulfur": 0.05,
        "oxygen": None,
        "hhv_measured_mj_kg": 12.0,
        "hhv_basis": "db",
    }
    saved = client.post("/api/v1/runs/biomass", json=wet)
    assert saved.status_code == 201, saved.text
    r = client.post("/api/v1/calc/anomaly", json={"run_id": saved.json()["id"]})
    assert r.status_code == 200, r.text
    d = r.json()
    assert d["status"] == "anomaly"
    codes = {f["code"] for f in d["findings"]}
    assert "BIO_NONPOSITIVE_LHV_AR" in codes
    assert "BIO_EXTREME_ASH" in codes


def test_gasification_carbon_and_allothermal_findings_and_unknown_run_refusal(client):
    fid = feed_run(client)
    # Low ER -> solid carbon remains; steam -> allothermal CGE > 1
    gas_low_er = client.post(
        "/api/v1/runs/gasification",
        json={
            "name": "Low ER air 650C",
            "feed_run_id": fid,
            "agent": "air",
            "temperature_mode": "specified",
            "temperature_c": 650.0,
            "equivalence_ratio": 0.08,
        },
    ).json()
    r = client.post("/api/v1/calc/anomaly", json={"run_id": gas_low_er["id"]})
    assert r.status_code == 200, r.text
    assert any(f["code"] == "GAS_INCOMPLETE_CARBON_CONVERSION" for f in r.json()["findings"])

    bad = client.post("/api/v1/calc/anomaly", json={"run_id": "00000000-0000-0000-0000-000000000000"})
    assert bad.status_code == 422
    assert bad.json()["errors"][0]["field"] == "run_id"
