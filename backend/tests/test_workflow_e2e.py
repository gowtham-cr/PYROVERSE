"""End-to-end integration tests for the automated M0–M8 workflow orchestrator and PDF/Excel/CSV exports.

Covers all 10 required reliability scenarios:
1. Valid Excel (.xlsx) dataset -> full M0–M8 + PDF/Excel/CSV exports
2. Valid CSV dataset + unit conversion + per-module retry
3. Missing optional columns (proximate-only -> M4/M8 blocked gracefully, M1/M2/M3-B/M5/M6/M7 succeed)
4. Missing required columns (422 refusal)
5. Incorrect units & invalid numerical values mixed with valid rows
6. Duplicate records
7. Multiple distinct biomass feedstocks (comparison table)
8. Multi-sheet Excel workbook selection
9. Large dataset (60 rows)
10. Single-run PDF/Excel/CSV exports
"""

from __future__ import annotations

import base64
import io

import openpyxl
import pytest


def _b64(data: bytes) -> str:
    return base64.b64encode(data).decode("ascii")


def _make_xlsx(sheets: dict[str, list[list[object]]]) -> bytes:
    wb = openpyxl.Workbook()
    first = True
    for name, rows in sheets.items():
        ws = wb.active if first else wb.create_sheet(name)
        ws.title = name
        first = False
        for row in rows:
            ws.append(row)
    buf = io.BytesIO()
    wb.save(buf)
    wb.close()
    return buf.getvalue()


def test_workflow_valid_xlsx_full_m0_to_m8_and_exports(client, run_enqueued):
    """Upload a multi-feedstock Excel workbook -> run full M0-M8 (incl. NSGA-II + ML + Twin) -> export PDF/XLSX/CSV."""
    xlsx = _make_xlsx(
        {
            "Readme": [["Laboratory Biomass Characterization Dataset"]],
            "Feedstocks": [
                [
                    "Sample Name",
                    "Feedstock Type",
                    "Moisture (ar)",
                    "VM (wt% db)",
                    "FC (wt% db)",
                    "Ash (wt% db)",
                    "C (wt% db)",
                    "H (wt% db)",
                    "N (wt% db)",
                    "S (wt% db)",
                    "HHV (kJ/kg db)",
                    "Particle Size (um)",
                    "Bulk Density (g/cm3)",
                ],
                [
                    "Sugarcane Bagasse",
                    "Agricultural residue",
                    6.5,
                    82.25,
                    16.39,
                    1.36,
                    47.30,
                    6.56,
                    0.60,
                    0.05,
                    19450,
                    800,
                    0.16,
                ],
                [
                    "Pine Wood Chips",
                    "Woody biomass",
                    9.0,
                    81.89,
                    15.84,
                    2.27,
                    50.10,
                    6.10,
                    0.18,
                    0.02,
                    20100,
                    1500,
                    0.28,
                ],
                # Exact duplicate of Pine Wood Chips
                [
                    "Pine Wood Chips",
                    "Woody biomass",
                    9.0,
                    81.89,
                    15.84,
                    2.27,
                    50.10,
                    6.10,
                    0.18,
                    0.02,
                    20100,
                    1500,
                    0.28,
                ],
                # Invalid numeric value row (must NOT break valid rows!)
                ["Corrupt Row", "Wood", 8.0, "not-a-number", 15.0, 2.0, 48.0, 6.0, 0.2, 0.01, 19000, 500, 0.25],
            ],
        }
    )

    resp = client.post(
        "/api/v1/workflows",
        json={
            "name": "Bagasse & Pine E2E Study",
            "filename": "biomass_multisheet.xlsx",
            "content_base64": _b64(xlsx),
            "sheet_name": "Feedstocks",
            "config": {
                "run_optimization": True,
                "optimization_pop_size": 12,
                "optimization_n_gen": 1,
                "max_optimization_feedstocks": 1,
            },
        },
    )
    assert resp.status_code == 202, resp.text
    wf = resp.json()
    wf_id = wf["id"]
    assert wf["sheet_name"] == "Feedstocks"
    assert wf["dataset_summary"]["accepted_count"] == 2
    assert wf["dataset_summary"]["duplicate_count"] == 1
    assert wf["dataset_summary"]["invalid_count"] == 1

    # Execute the queued workflow job synchronously
    run_enqueued()

    done = client.get(f"/api/v1/workflows/{wf_id}").json()
    assert done["status"] in ("completed", "completed_with_warnings")
    assert done["progress"] == pytest.approx(1.0)
    assert done["current_stage"] == "done"

    mods = {m["module"]: m for m in done["module_statuses"]}
    assert mods["M1"]["status"] == "completed"
    assert len(mods["M1"]["run_ids"]) == 2
    assert mods["M2"]["status"] == "completed"
    assert mods["M3"]["status"] == "completed"
    assert mods["M4"]["status"] == "completed"
    assert mods["M5"]["status"] in ("completed", "warning")
    assert mods["M6"]["status"] == "completed"
    assert mods["M7"]["status"] == "completed"
    assert mods["M8"]["status"] == "completed"

    res = done["results"]
    assert len(res["feedstocks"]) == 2
    assert len(res["comparison_table"]) == 2
    assert len(res["ml_model_cards"]) == 2
    assert res["primary_twin_run_id"] is not None

    fs0 = res["feedstocks"][0]
    assert fs0["m1"]["characterization"]["heating_value"]["hhv_constant_volume"]["db"]["value"] == pytest.approx(19.45)
    assert fs0["m2"]["yields_daf"]["char"]["value"] > 0
    assert fs0["m3"]["route"] == "A"
    assert fs0["m3"]["checks_passed"] is True
    assert fs0["m4"]["cold_gas_efficiency_lhv"]["value"] > 0.5
    assert fs0["m5"]["all_closures_passed"] is True
    assert fs0["m6"]["twin_run_id"] == fs0["m3"]["run_id"]
    assert fs0["m7"]["hhv_ultimate"]["provenance"] == "ml_prediction"
    assert fs0["m7"]["hhv_proximate"]["provenance"] == "ml_prediction"
    assert fs0["m8"]["verified_count"] >= 1
    assert fs0["m8"]["recommended_candidate"] is not None

    # Verify live 3D Digital Twin endpoint loads the workflow's primary run cleanly
    twin_r = client.get(f"/api/v1/twin/{res['primary_twin_run_id']}")
    assert twin_r.status_code == 200
    assert twin_r.json()["checks_passed"] is True

    # Verify workflow listing endpoint
    listed = client.get("/api/v1/workflows").json()
    assert any(item["id"] == wf_id for item in listed)

    # Verify PDF export
    pdf_r = client.get(f"/api/v1/workflows/{wf_id}/export/pdf")
    assert pdf_r.status_code == 200
    assert pdf_r.headers["content-type"].startswith("application/pdf")
    assert pdf_r.content.startswith(b"%PDF-1.4")
    assert b"%%EOF" in pdf_r.content

    # Verify Excel (.xlsx) export
    xlsx_r = client.get(f"/api/v1/workflows/{wf_id}/export/xlsx")
    assert xlsx_r.status_code == 200
    assert "spreadsheetml" in xlsx_r.headers["content-type"]
    wb = openpyxl.load_workbook(io.BytesIO(xlsx_r.content), read_only=True)
    for sheet in (
        "Executive_Summary",
        "Dataset_Validation",
        "Comparison_M1_M8",
        "M1_Biomass",
        "M2_Pyrolysis",
        "M3_Flowsheet",
        "M4_Gasification",
        "M5_Validation",
        "M7_AI_ML",
        "M8_Optimization",
    ):
        assert sheet in wb.sheetnames
    wb.close()

    # Verify CSV export
    csv_r = client.get(f"/api/v1/workflows/{wf_id}/export/csv")
    assert csv_r.status_code == 200
    assert "text/csv" in csv_r.headers["content-type"]
    csv_text = csv_r.content.decode("utf-8-sig")
    assert "Sugarcane Bagasse" in csv_text and "Pine Wood Chips" in csv_text

    # Verify single-run PDF/XLSX/CSV exports on the saved M3 run
    m3_run_id = fs0["m3"]["run_id"]
    assert client.get(f"/api/v1/runs/{m3_run_id}/export/pdf").content.startswith(b"%PDF-1.4")
    assert client.get(f"/api/v1/runs/{m3_run_id}/export/xlsx").status_code == 200
    assert "metadata,run_id" in client.get(f"/api/v1/runs/{m3_run_id}/export/csv").content.decode("utf-8-sig")


def test_workflow_proximate_only_blocks_m4_m8_and_completes_others(client, run_enqueued):
    """Missing optional ultimate columns must NEVER fail M1, M2, M3-Route-B, M5, M6, M7 proximate ML."""
    csv_bytes = (
        b"Sample,Feedstock,Moisture,VM (wt% db),FC (wt% db),Ash (wt% db)\n"
        b"Rice Husk Prox Only,Rice husk,8.2,68.5,12.1,19.4\n"
    )
    resp = client.post(
        "/api/v1/workflows",
        json={
            "filename": "proximate_only.csv",
            "content_base64": _b64(csv_bytes),
            "config": {"run_optimization": True},
        },
    )
    assert resp.status_code == 202, resp.text
    wf_id = resp.json()["id"]
    run_enqueued()

    done = client.get(f"/api/v1/workflows/{wf_id}").json()
    assert done["status"] == "completed_with_warnings"
    mods = {m["module"]: m for m in done["module_statuses"]}
    assert mods["M1"]["status"] == "completed"
    assert mods["M2"]["status"] == "completed"
    assert mods["M3"]["status"] in ("completed", "warning")
    assert mods["M4"]["status"] == "blocked"
    assert mods["M5"]["status"] in ("completed", "warning")
    assert mods["M6"]["status"] == "completed"
    assert mods["M7"]["status"] in ("completed", "warning")
    assert mods["M8"]["status"] == "blocked"

    fs0 = done["results"]["feedstocks"][0]
    assert fs0["m3"]["route"] == "B"
    assert fs0["m4"]["status"] == "blocked"
    assert fs0["m8"]["status"] == "blocked"
    assert fs0["m7"]["hhv_proximate"] is not None
    assert fs0["m7"]["hhv_ultimate"] is None


def test_workflow_missing_required_columns_and_retry(client, run_enqueued):
    """Missing required column returns 422; valid CSV supports per-module retry."""
    bad_csv = b"Sample,Moisture,VM\nOnly VM,10,75\n"
    r_bad = client.post(
        "/api/v1/workflows",
        json={"filename": "missing_ash.csv", "content_base64": _b64(bad_csv)},
    )
    assert r_bad.status_code == 422

    # Valid CSV without optimization initially, then retry M8 with optimization enabled
    good_csv = (
        b"Sample,Moisture,VM (wt% db),FC (wt% db),Ash (wt% db),C (wt% db),H (wt% db),N (wt% db),HHV (MJ/kg db)\n"
        b"Coconut Shell,7.0,79.5,19.0,1.5,51.0,6.2,0.2,20.5\n"
    )
    wf = client.post(
        "/api/v1/workflows",
        json={
            "filename": "coconut.csv",
            "content_base64": _b64(good_csv),
            "config": {"run_optimization": False},
        },
    ).json()
    run_enqueued()
    done1 = client.get(f"/api/v1/workflows/{wf['id']}").json()
    mods1 = {m["module"]: m for m in done1["module_statuses"]}
    assert mods1["M8"]["status"] == "not_applicable"

    # Retry M2 with a different temperature while preserving M1
    retry_r = client.post(
        f"/api/v1/workflows/{wf['id']}/retry",
        json={"modules": ["M2"], "config": {"run_optimization": False, "pyrolysis_tf_c": 400.0}},
    )
    assert retry_r.status_code == 202, retry_r.text
    run_enqueued()
    done2 = client.get(f"/api/v1/workflows/{wf['id']}").json()
    assert done2["results"]["feedstocks"][0]["m2"]["inputs"]["programme"]["tf_c"] == pytest.approx(400.0)


def test_workflow_large_dataset_60_rows_fast_and_complete(client, run_enqueued):
    """Large 60-row dataset characterizes all 60 in M1 & M7 while capping heavy M2-M6 process solves cleanly."""
    rows: list[list[object]] = [
        [
            "name",
            "proximate_basis",
            "moisture_ar",
            "volatile_matter",
            "fixed_carbon",
            "ash",
            "ultimate_basis",
            "carbon",
            "hydrogen",
            "hhv_measured_mj_kg",
        ]
    ]
    for i in range(60):
        vm = 75.0 + (i % 10) * 0.5
        ash = 5.0 - (i % 5) * 0.4
        fc = round(100.0 - vm - ash, 4)
        rows.append([f"Biomass Batch #{i + 1}", "db", 8.0, vm, fc, ash, "db", 48.0, 6.0, 19.0 + (i % 6) * 0.2])
    xlsx = _make_xlsx({"Batch60": rows})

    wf = client.post(
        "/api/v1/workflows",
        json={
            "filename": "large_60.xlsx",
            "content_base64": _b64(xlsx),
            "config": {
                "run_optimization": False,
                "max_simulation_feedstocks": 3,
            },
        },
    ).json()
    run_enqueued()
    done = client.get(f"/api/v1/workflows/{wf['id']}").json()
    assert done["dataset_summary"]["accepted_count"] == 60
    assert len(done["results"]["feedstocks"]) == 60
    mods = {m["module"]: m for m in done["module_statuses"]}
    assert len(mods["M1"]["run_ids"]) == 60
    assert len(mods["M2"]["run_ids"]) == 3
    assert len(mods["M4"]["run_ids"]) == 3
    assert mods["M7"]["status"] == "completed"
