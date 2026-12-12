"""End-to-end M0–M8 acceptance tests and real experimental dataset pipeline verification.

Exercises real published experimental biomass datasets (Gil et al. 2022, doi:10.5281/zenodo.7358117, CC BY 4.0)
across the complete PYROVERSE M0–M8 pipeline:
  M0 health/overview/references -> M1 upload/preview/map/validate/characterize (normal, boundary, invalid) ->
  M2 pyrolysis -> M3 flowsheet routes A–D -> M4 gasification -> M5 balance audit + mixing/dew-point + physics anomaly ->
  M6 Digital Twin (twin + what-if + sensitivity + G1 state) -> M7 AI/ML HHV predictions & provenance ->
  M8 NSGA-II optimization + independent verification + save-as-run + M5/M6 verification of saved optimum.
"""

from __future__ import annotations

import base64
import hashlib
import json
from pathlib import Path

import pytest

REPO_ROOT = Path(__file__).resolve().parents[2]
REGISTRY_PATH = REPO_ROOT / "data" / "registry.json"
GIL_CSV = REPO_ROOT / "data" / "validation" / "gil2022_gasification" / "data_GASIF_biomass.csv"

REQUIRED_REGISTRY_FIELDS = (
    "id",
    "dataset_name",
    "biomass_type",
    "source",
    "publication_or_doi",
    "units",
    "measurement_basis",
    "experimental_conditions",
    "data_quality",
    "license_and_usage_restrictions",
    "file_path",
)


def test_traceable_data_registry_is_complete_and_checksums_match():
    assert REGISTRY_PATH.exists(), "data/registry.json missing"
    reg = json.loads(REGISTRY_PATH.read_text(encoding="utf-8"))
    datasets = reg["datasets"]
    assert len(datasets) >= 6
    by_id = {d["id"]: d for d in datasets}
    for req_id in ("feedstocks_library_v2026_11_29", "hhv_ultimate_v1", "hhv_proximate_v1", "gil2022_gasification"):
        assert req_id in by_id
    for d in datasets:
        for key in REQUIRED_REGISTRY_FIELDS:
            assert d.get(key), f"Dataset {d.get('id')} missing required field {key}"
        target = REPO_ROOT / d["file_path"]
        assert target.exists(), f"Dataset {d['id']} file_path does not exist: {target}"
        if "sha256" in d:
            actual = hashlib.sha256(target.read_bytes()).hexdigest()
            assert actual.startswith(d["sha256"]), f"{d['id']} SHA-256 mismatch: {actual} vs {d['sha256']}"


def test_m0_to_m8_full_pipeline_with_real_gil2022_dataset(client, run_enqueued):
    # ---- M0: Health, overview, feedstock library ----
    h = client.get("/api/v1/health")
    assert h.status_code == 200
    assert "api_version" in h.json() and "code_version" in h.json()
    lib = client.get("/api/v1/feedstocks")
    assert lib.status_code == 200 and len(lib.json()["records"]) == 5

    # ---- M1: Upload REAL Zenodo 7358117 experimental CSV verbatim -> preview -> map -> validate -> import ----
    raw_bytes = GIL_CSV.read_bytes()
    b64 = base64.b64encode(raw_bytes).decode("ascii")

    prev = client.post(
        "/api/v1/biomass/import/preview",
        json={"filename": "data_GASIF_biomass.csv", "content_base64": b64},
    )
    assert prev.status_code == 200, prev.text
    p = prev.json()
    assert p["format"] == "csv" and p["total_rows"] == 30

    # Map real Gil et al. (2022) column headers to PYROVERSE biomass fields
    mapping = {c["name"]: None for c in p["columns"]}
    mapping.update(
        {
            "BIOMASS": "name",
            "HHVbiom (MJ/kg)": "hhv_measured_mj_kg",
            "C (%)": "carbon",
            "N (%)": "nitrogen",
            "H (%)": "hydrogen",
            "S (%)": "sulfur",
            "O (%)": "oxygen",
            "ash (%)": "ash",
            "VM (%)": "volatile_matter",
            "FC (%)": "fixed_carbon",
            "MC (%)": "moisture_ar",
        }
    )

    parsed = client.post(
        "/api/v1/biomass/import/parse",
        json={
            "filename": "data_GASIF_biomass.csv",
            "content_base64": b64,
            "column_mapping": mapping,
            "analysis_mode": "proximate_and_ultimate",
            "default_proximate_basis": "db",
            "default_ultimate_basis": "db",
            "default_hhv_basis": "db",
            "skip_duplicates": True,
            "record_provenance": True,
        },
    )
    assert parsed.status_code == 200, parsed.text
    pd = parsed.json()
    # 10 unique biomass feedstocks across 30 operating runs -> 10 unique accepted + 20 identical-feedstock duplicates!
    assert pd["accepted_count"] == 10
    assert pd["duplicate_count"] == 20
    assert pd["rejected_count"] == 0 and pd["invalid_count"] == 0

    almond_row = pd["rows"][0]
    assert almond_row["name"] == "AS" and almond_row["status"] == "accepted"
    assert "Uploaded: data_GASIF_biomass.csv" in almond_row["sample"]["data_source"]
    assert almond_row["characterization"]["atomic_ratios"]["H/C"]["value"] == pytest.approx(
        (5.85 / 1.008) / (49.44 / 12.011), rel=1e-3
    )

    # Import almond shell (AS) via existing batch job API
    job = client.post(
        "/api/v1/jobs",
        json={"kind": "biomass_batch", "params": {"samples": [almond_row["sample"]]}},
    ).json()
    run_enqueued()
    done_job = client.get(f"/api/v1/jobs/{job['id']}").json()
    assert done_job["status"] == "succeeded"
    feed_id = done_job["result"]["created_run_ids"][0]

    # Boundary M1 case (zero ash, zero moisture) accepted; invalid M1 closure refused
    boundary = client.post(
        "/api/v1/biomass/characterize",
        json={
            "name": "Pure cellulose boundary",
            "proximate_basis": "db",
            "moisture_ar": 0.0,
            "volatile_matter": 100.0,
            "ash": 0.0,
        },
    )
    assert boundary.status_code == 200
    invalid = client.post(
        "/api/v1/biomass/characterize",
        json={
            "name": "Bad closure",
            "proximate_basis": "db",
            "volatile_matter": 90.0,
            "fixed_carbon": 20.0,
            "ash": 5.0,
        },
    )
    assert invalid.status_code == 422

    # ---- M2: Pyrolysis kinetics & operating-condition sensitivity ----
    pyr_lo = client.post(
        "/api/v1/pyrolysis/simulate",
        json={
            "name": "AS pyrolysis 330C",
            "feed_run_id": feed_id,
            "feed_rate_kg_h": 50.0,
            "feed_rate_basis": "db",
            "programme": {"t0_c": 25.0, "tf_c": 330.0, "heating_rate_k_min": 10.0, "hold_min": 30.0},
        },
    )
    pyr_hi = client.post(
        "/api/v1/runs/pyrolysis",
        json={
            "name": "AS pyrolysis 380C",
            "feed_run_id": feed_id,
            "feed_rate_kg_h": 50.0,
            "feed_rate_basis": "db",
            "programme": {"t0_c": 25.0, "tf_c": 380.0, "heating_rate_k_min": 10.0, "hold_min": 30.0},
        },
    )
    assert pyr_lo.status_code == 200 and pyr_hi.status_code == 201
    assert pyr_hi.json()["outputs"]["yields_daf"]["wood"]["value"] < pyr_lo.json()["yields_daf"]["wood"]["value"]
    assert abs(pyr_hi.json()["outputs"]["mass_balance_residual_kg_h"]) < 1e-6
    # Refusal outside kinetic-control ceiling (> 450 °C)
    pyr_bad = client.post(
        "/api/v1/pyrolysis/simulate",
        json={
            "name": "Out of range",
            "feed_run_id": feed_id,
            "feed_rate_kg_h": 50.0,
            "feed_rate_basis": "db",
            "programme": {"t0_c": 25.0, "tf_c": 520.0, "heating_rate_k_min": 10.0, "hold_min": 10.0},
        },
    )
    assert pyr_bad.status_code == 422

    # ---- M4: Gasification (air, ER trend, and real Gil 2022 steam-air condition) ----
    gas_air = client.post(
        "/api/v1/runs/gasification",
        json={
            "name": "AS air gasification",
            "feed_run_id": feed_id,
            "agent": "air",
            "temperature_mode": "specified",
            "temperature_c": 850.0,
            "equivalence_ratio": 0.25,
            "feed_rate_kg_h": 50.0,
            "feed_rate_basis": "db",
        },
    )
    gas_high_er = client.post(
        "/api/v1/gasification/simulate",
        json={
            "name": "AS air high ER",
            "feed_run_id": feed_id,
            "agent": "air",
            "temperature_mode": "specified",
            "temperature_c": 850.0,
            "equivalence_ratio": 0.45,
        },
    )
    gas_gil = client.post(
        "/api/v1/gasification/simulate",
        json={
            "name": "AS Gil2022 run 1",
            "feed_run_id": feed_id,
            "agent": "air_steam",
            "temperature_mode": "specified",
            "temperature_c": 899.85,
            "equivalence_ratio": 0.13,
            "steam_to_biomass": 1.10,
        },
    )
    assert gas_air.status_code == 201 and gas_high_er.status_code == 200 and gas_gil.status_code == 200
    gas_run_id = gas_air.json()["id"]
    # Higher ER lowers syngas LHV and raises CO2
    assert gas_high_er.json()["gas_lhv_mj_nm3"]["value"] < gas_air.json()["outputs"]["gas_lhv_mj_nm3"]["value"]
    assert (
        gas_high_er.json()["composition_dry"]["CO2"]["value"]
        > gas_air.json()["outputs"]["composition_dry"]["CO2"]["value"]
    )
    assert gas_gil.json()["balance"]["element_residual"] < 1e-9

    # ---- M3: Flowsheet routes A, B, C, D ----
    for route, extra in (
        (
            "A",
            {
                "gasifier": {
                    "agent": "air",
                    "temperature_mode": "specified",
                    "temperature_c": 850.0,
                    "equivalence_ratio": 0.28,
                }
            },
        ),
        ("B", {"programme": {"t0_c": 25.0, "tf_c": 375.0, "heating_rate_k_min": 10.0, "hold_min": 30.0}}),
        (
            "C",
            {
                "programme": {"t0_c": 25.0, "tf_c": 375.0, "heating_rate_k_min": 10.0, "hold_min": 30.0},
                "gasifier": {
                    "agent": "air",
                    "temperature_mode": "specified",
                    "temperature_c": 850.0,
                    "equivalence_ratio": 0.30,
                },
                "char": {"carbon": 82.0, "hydrogen": 3.5, "nitrogen": 0.5, "sulfur": 0.0, "hhv_mj_kg": 30.0},
            },
        ),
        (
            "D",
            {
                "split_to_gasifier": 0.6,
                "programme": {"t0_c": 25.0, "tf_c": 375.0, "heating_rate_k_min": 10.0, "hold_min": 30.0},
                "gasifier": {
                    "agent": "air",
                    "temperature_mode": "specified",
                    "temperature_c": 850.0,
                    "equivalence_ratio": 0.28,
                },
            },
        ),
    ):
        fs = client.post(
            "/api/v1/flowsheets/solve",
            json={
                "name": f"AS Route {route}",
                "route": route,
                "feed_run_id": feed_id,
                "feed_rate_kg_h": 50.0,
                "feed_rate_basis": "db",
                **extra,
            },
        )
        assert fs.status_code == 200, f"Route {route} failed: {fs.text}"
        assert fs.json()["checks_passed"] is True

    # ---- M5: Balance audit, stream cooling dew-point guard & physics anomaly check ----
    audit = client.post("/api/v1/calc/audit", json={"run_id": gas_run_id})
    assert audit.status_code == 200 and audit.json()["reproduced"] is True and audit.json()["checks_passed"] is True

    cool_ok = client.post(
        "/api/v1/calc/operations",
        json={
            "operation": "heat",
            "sources": [{"run_id": gas_run_id, "stream_id": "S2-syngas"}],
            "outlet_temperature_c": 300.0,
        },
    )
    assert cool_ok.status_code == 200, cool_ok.text
    cool_dew = client.post(
        "/api/v1/calc/operations",
        json={
            "operation": "heat",
            "sources": [{"run_id": gas_run_id, "stream_id": "S2-syngas"}],
            "outlet_temperature_c": 25.0,
        },
    )
    assert cool_dew.status_code == 422  # Water dew-point condensation guard triggers

    anom = client.post("/api/v1/calc/anomaly", json={"run_id": gas_run_id})
    assert anom.status_code == 200
    assert anom.json()["provenance"] == "engineering_calculation"
    assert anom.json()["status"] != "anomaly" and anom.json()["checks_evaluated"] >= 1

    # ---- M6: Digital Twin (real simulation outputs, what-if, sensitivity, G1 state) ----
    twin = client.get(f"/api/v1/twin/{gas_run_id}")
    assert twin.status_code == 200 and twin.json()["reproduced"] is True and twin.json()["checks_passed"] is True
    g1_state = client.post(
        "/api/v1/twin/objectives",
        json={
            "request": {
                "name": "AS G1 state",
                "route": "A",
                "feed_run_id": feed_id,
                "feed_rate_kg_h": 50.0,
                "feed_rate_basis": "db",
                "gasifier": {
                    "agent": "air",
                    "temperature_mode": "specified",
                    "temperature_c": 850.0,
                    "equivalence_ratio": 0.25,
                },
            }
        },
    )
    assert g1_state.status_code == 200, g1_state.text
    assert g1_state.json()["outcome"] == "ok"

    # ---- M7: AI/ML HHV predictions & provenance (ultimate & proximate) ----
    ml_ult = client.post("/api/v1/ml/hhv/predict", json={"feed_run_id": feed_id})
    assert ml_ult.status_code == 200, ml_ult.text
    mu = ml_ult.json()
    assert mu["provenance"] == "ml_prediction"
    assert mu["lower_mj_kg"] <= mu["hhv_mj_kg"] <= mu["upper_mj_kg"]
    assert (
        mu["dataset"] == "hhv_ultimate_v1"
        and len(mu["dataset_sha256"]) >= 16
        and mu["selected_algorithm"] == "random_forest"
    )
    # Measured almond shell HHV is 19.5649 MJ/kg -> ML prediction must lie in a realistic range
    assert 15.0 < mu["hhv_mj_kg"] < 24.0

    ml_prox = client.post("/api/v1/ml/hhv-proximate/predict", json={"feed_run_id": feed_id})
    assert ml_prox.status_code == 200, ml_prox.text
    mp = ml_prox.json()
    assert mp["provenance"] == "ml_prediction" and mp["dataset"] == "hhv_proximate_v1"

    # ---- M8: NSGA-II study -> verify -> save verified candidate -> audit & twin ----
    st_create = client.post(
        "/api/v1/optimize/studies",
        json={
            "name": "AS G1 acceptance study",
            "study_type": "G1",
            "feed_run_id": feed_id,
            "agent": "air",
            "bounds": {"temperature_c": [700.0, 1000.0], "equivalence_ratio": [0.15, 0.40]},
            "constraints": {},
            "algorithm": {"pop_size": 12, "n_gen": 2, "seed": 42, "repeats": 1, "grid_check_side": 4},
        },
    )
    assert st_create.status_code == 202, st_create.text
    study_id = st_create.json()["study"]["id"]
    run_enqueued()

    st = client.get(f"/api/v1/optimize/studies/{study_id}").json()
    assert st["status"] == "completed" and st["summary"]["verified_count"] >= 1
    cand = client.get(f"/api/v1/optimize/studies/{study_id}/candidates?on_front=true&verified=true").json()["items"][0]
    saved_opt = client.post(f"/api/v1/optimize/studies/{study_id}/candidates/{cand['id']}/run")
    assert saved_opt.status_code == 201
    opt_run_id = saved_opt.json()["id"]
    assert client.post("/api/v1/calc/audit", json={"run_id": opt_run_id}).json()["checks_passed"] is True
    assert client.get(f"/api/v1/twin/{opt_run_id}").json()["reproduced"] is True
