"""Tests for M1 CSV and Excel (.xlsx) batch biomass import parsing and validation."""

from __future__ import annotations

import base64
import io
import struct

import openpyxl
import pytest


def _make_xls(rows: list[list[object]]) -> bytes:
    """Build a minimal valid BIFF2 legacy Excel (.xls) workbook in memory (no extra deps)."""
    parts = [struct.pack("<HHHH", 0x0009, 4, 0x0002, 0x0010)]
    for r, row in enumerate(rows):
        for c, val in enumerate(row):
            if val is None:
                continue
            if isinstance(val, (int, float)):
                parts.append(struct.pack("<HHHHBBBd", 0x0003, 15, r, c, 0, 0, 0, float(val)))
            else:
                b = str(val).encode("latin1")
                parts.append(struct.pack("<HHHHBBBB", 0x0004, 8 + len(b), r, c, 0, 0, 0, len(b)) + b)
    parts.append(struct.pack("<HH", 0x000A, 0))
    return b"".join(parts)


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


def test_parse_xlsx_valid_mixed_and_invalid_rows_saves_nothing(client):
    xlsx = _make_xlsx(
        {
            "Samples": [
                [
                    "name",
                    "feedstock_type",
                    "data_source",
                    "proximate_basis",
                    "moisture_ar",
                    "volatile_matter",
                    "fixed_carbon",
                    "ash",
                    "ultimate_basis",
                    "carbon",
                    "hydrogen",
                    "nitrogen",
                    "sulfur",
                    "oxygen",
                    "hhv_measured_mj_kg",
                    "hhv_basis",
                    "hhv_source",
                    "hhv_estimate_method",
                ],
                # Normal real biomass (Nunes et al. 2021 sugarcane bagasse, opt-in CP estimate)
                [
                    "Sugarcane bagasse — Nunes (2021)",
                    "Sugarcane bagasse",
                    "doi:10.3390/app11010020",
                    "db",
                    3.31,
                    82.25,
                    16.38,
                    1.36,
                    "db",
                    47.30,
                    6.56,
                    0.601,
                    None,
                    None,
                    None,
                    None,
                    None,
                    "channiwala_parikh_2002",
                ],
                # Normal sample with as-received proximate + measured HHV
                [
                    "Wood sample measured",
                    "Wood chips",
                    "Lab bomb calorimeter",
                    "ar",
                    10.0,
                    72.0,
                    16.2,
                    1.8,
                    "db",
                    49.5,
                    6.0,
                    0.2,
                    0.05,
                    42.25,
                    19.4,
                    "db",
                    "ISO 18125 Lab",
                    None,
                ],
                # Physics-rejected: closure fails
                [
                    "Closure fails",
                    "Other",
                    None,
                    "db",
                    None,
                    95.0,
                    10.0,
                    5.0,
                    None,
                    None,
                    None,
                    None,
                    None,
                    None,
                    None,
                    None,
                    None,
                    None,
                ],
                # Syntax-invalid: non-numeric volatile_matter
                [
                    "Bad number",
                    "Other",
                    None,
                    "db",
                    None,
                    "seventy",
                    None,
                    5.0,
                    None,
                    None,
                    None,
                    None,
                    None,
                    None,
                    None,
                    None,
                    None,
                    None,
                ],
            ]
        }
    )

    r = client.post(
        "/api/v1/biomass/import/parse",
        json={"filename": "biomass_samples.xlsx", "content_base64": _b64(xlsx)},
    )
    assert r.status_code == 200, r.text
    d = r.json()
    assert d["format"] == "xlsx"
    assert d["sheet_name"] == "Samples"
    assert d["available_sheets"] == ["Samples"]
    assert d["accepted_count"] == 2
    assert d["rejected_count"] == 1
    assert d["invalid_count"] == 1

    # Row 0: real bagasse engineering results computed
    r0 = d["rows"][0]
    assert r0["status"] == "accepted"
    assert r0["hhv_label"] == "estimate (Channiwala & Parikh 2002)"
    char0 = r0["characterization"]
    assert char0["proximate"]["ar"]["moisture"]["value"] == pytest.approx(3.31)
    assert char0["proximate"]["daf"]["volatile_matter"]["value"] == pytest.approx(82.25 / (100 - 1.36) * 100, rel=1e-4)
    assert char0["ultimate"]["db"]["oxygen"]["value"] == pytest.approx(100 - 47.30 - 6.56 - 0.601 - 1.36, abs=1e-3)
    assert char0["heating_value"]["method"] == "channiwala_parikh_2002"
    assert char0["heating_value"]["hhv_constant_volume"]["db"]["value"] == pytest.approx(19.636198, abs=1e-4)
    assert char0["heating_value"]["hhv_constant_volume"]["db"]["provenance"] == "estimated_correlation"
    assert char0["atomic_ratios"]["H/C"]["value"] > 1.5

    # Row 1: measured HHV and ar -> db -> daf conversion
    r1 = d["rows"][1]
    assert r1["status"] == "accepted"
    assert r1["hhv_label"] == "measured, 19.4 MJ/kg db"
    assert r1["characterization"]["heating_value"]["method"] == "measured"
    assert r1["characterization"]["heating_value"]["hhv_constant_volume"]["db"]["provenance"] == "user_input"
    assert r1["characterization"]["heating_value"]["lhv_constant_pressure"]["ar"]["value"] < 19.4

    # Row 2: rejected by physics closure
    assert d["rows"][2]["status"] == "rejected"
    assert "fixed_carbon" in d["rows"][2]["errors"] or "closure" in d["rows"][2]["errors"]

    # Row 3: invalid cell syntax
    assert d["rows"][3]["status"] == "invalid"
    assert "volatile_matter" in d["rows"][3]["errors"]

    # Nothing saved during parse
    assert client.get("/api/v1/overview").json()["total_runs"] == 0


def test_parse_xlsx_multisheet_selection_and_csv_bom(client):
    xlsx = _make_xlsx(
        {
            "Notes": [["Not a data sheet"]],
            "Measurements": [
                ["name", "proximate_basis", "volatile_matter", "ash", "moisture_ar"],
                ["Boundary zero ash", "db", 100.0, 0.0, 0.0],
            ],
        }
    )
    r = client.post(
        "/api/v1/biomass/import/parse",
        json={"filename": "multi.xlsx", "content_base64": _b64(xlsx), "sheet_name": "Measurements"},
    )
    assert r.status_code == 200, r.text
    d = r.json()
    assert d["sheet_name"] == "Measurements"
    assert d["available_sheets"] == ["Notes", "Measurements"]
    assert d["accepted_count"] == 1
    assert d["rows"][0]["characterization"]["proximate"]["db"]["fixed_carbon"]["value"] == pytest.approx(0.0)

    # Missing sheet returns 422 on sheet_name
    bad_sheet = client.post(
        "/api/v1/biomass/import/parse",
        json={"filename": "multi.xlsx", "content_base64": _b64(xlsx), "sheet_name": "Missing"},
    )
    assert bad_sheet.status_code == 422
    assert bad_sheet.json()["errors"][0]["field"] == "sheet_name"

    # CSV with UTF-8 BOM parses identically
    csv_bytes = "\ufeffname,proximate_basis,volatile_matter,ash\r\nRice husk test,db,69.7,20.6\r\n".encode()
    r_csv = client.post(
        "/api/v1/biomass/import/parse",
        json={"filename": "samples.csv", "content_base64": _b64(csv_bytes)},
    )
    assert r_csv.status_code == 200, r_csv.text
    assert r_csv.json()["format"] == "csv"
    assert r_csv.json()["accepted_count"] == 1


@pytest.mark.parametrize(
    ("filename", "payload", "expected_field"),
    [
        ("corrupt.xls", b"anything", "file"),
        ("notes.txt", b"name,proximate_basis,volatile_matter,ash\nA,db,70,5\n", "filename"),
        ("corrupt.xlsx", b"not-a-zip-file", "file"),
        ("unknown_col.csv", b"name,proximate_basis,volatile_matter,ash,mystery\nA,db,70,5,1\n", "file"),
        ("missing_req.csv", b"name,proximate_basis,volatile_matter\nA,db,70\n", "file"),
        ("empty.csv", b"", "file"),
        ("header_only.csv", b"name,proximate_basis,volatile_matter,ash\n", "file"),
    ],
)
def test_parse_invalid_files_return_422(client, filename, payload, expected_field):
    r = client.post(
        "/api/v1/biomass/import/parse",
        json={"filename": filename, "content_base64": _b64(payload)},
    )
    assert r.status_code == 422
    assert r.json()["errors"][0]["field"] == expected_field


def test_parse_xlsx_then_submit_to_batch_job(client, run_enqueued):
    xlsx = _make_xlsx(
        {
            "Biomass": [
                ["name", "proximate_basis", "volatile_matter", "fixed_carbon", "ash", "data_source"],
                ["Pine sample A", "db", 81.89, 15.84, 2.27, "Zhang et al. 2022"],
            ]
        }
    )
    parsed = client.post(
        "/api/v1/biomass/import/parse",
        json={"filename": "pine.xlsx", "content_base64": _b64(xlsx)},
    ).json()
    accepted = [row["sample"] for row in parsed["rows"] if row["status"] == "accepted"]
    assert len(accepted) == 1

    job = client.post("/api/v1/jobs", json={"kind": "biomass_batch", "params": {"samples": accepted}}).json()
    run_enqueued()
    done = client.get(f"/api/v1/jobs/{job['id']}").json()
    assert done["status"] == "succeeded"
    assert len(done["result"]["created_run_ids"]) == 1
    assert client.get("/api/v1/overview").json()["total_runs"] == 1


def test_template_xlsx_endpoint_returns_valid_header_only_workbook(client):
    r = client.get("/api/v1/biomass/import/template.xlsx")
    assert r.status_code == 200
    assert "spreadsheetml" in r.headers["content-type"]
    wb = openpyxl.load_workbook(io.BytesIO(r.content), read_only=True)
    assert wb.sheetnames == ["BiomassSamples", "Columns"]
    rows = list(wb["BiomassSamples"].iter_rows(values_only=True))
    assert len(rows) == 1  # header-only: no fabricated example data
    assert "name" in rows[0] and "volatile_matter" in rows[0] and "hhv_measured_mj_kg" in rows[0]
    wb.close()


def test_preview_column_mapping_duplicates_units_and_xls(client):
    xls_bytes = _make_xls(
        [
            [
                "Sample Name",
                "Biomass Type",
                "Moisture (%)",
                "Volatile Matter (wt%)",
                "Fixed Carbon",
                "Ash Content",
                "C",
                "H",
                "N",
                "S",
                "O",
                "HHV (MJ/kg)",
                "Units",
                "Experimental Conditions",
            ],
            [
                "Coconut shell Jiang 2024",
                "Coconut shell",
                None,
                81.58,
                17.97,
                0.45,
                50.92,
                6.43,
                0.18,
                0.09,
                41.98,
                20.92,
                "wt%, MJ/kg",
                "ASTM D3172 dried 105 C",
            ],
            # Exact duplicate of line 2
            [
                "Coconut shell Jiang 2024",
                "Coconut shell",
                None,
                81.58,
                17.97,
                0.45,
                50.92,
                6.43,
                0.18,
                0.09,
                41.98,
                20.92,
                "wt%, MJ/kg",
                "ASTM D3172 dried 105 C",
            ],
            # Row with unsupported units
            [
                "Bad units row",
                "Rice husk",
                8.0,
                69.7,
                9.8,
                20.6,
                37.9,
                3.9,
                0.4,
                None,
                None,
                15.0,
                "BTU/lb",
                "Lab test",
            ],
        ]
    )

    prev = client.post(
        "/api/v1/biomass/import/preview",
        json={"filename": "lab_dataset.xls", "content_base64": _b64(xls_bytes)},
    )
    assert prev.status_code == 200, prev.text
    p = prev.json()
    assert p["format"] == "xls"
    assert p["file_size_bytes"] == len(xls_bytes)
    assert p["total_rows"] == 3
    assert len(p["preview_rows"]) == 3
    cols = {c["name"]: c for c in p["columns"]}
    assert cols["Sample Name"]["suggested_field"] == "name"
    assert cols["Biomass Type"]["suggested_field"] == "feedstock_type"
    assert cols["Volatile Matter (wt%)"]["suggested_field"] == "volatile_matter"
    assert cols["Volatile Matter (wt%)"]["detected_type"] == "number"
    assert cols["Moisture (%)"]["missing_count"] == 2
    assert cols["HHV (MJ/kg)"]["suggested_field"] == "hhv_measured_mj_kg"
    assert cols["Units"]["suggested_field"] == "units"
    assert cols["Experimental Conditions"]["suggested_field"] == "experimental_conditions"

    mapping = {c["name"]: c["suggested_field"] for c in p["columns"]}
    parsed = client.post(
        "/api/v1/biomass/import/parse",
        json={
            "filename": "lab_dataset.xls",
            "content_base64": _b64(xls_bytes),
            "column_mapping": mapping,
            "analysis_mode": "proximate_and_ultimate",
            "default_proximate_basis": "db",
            "default_ultimate_basis": "db",
            "default_hhv_basis": "db",
            "composition_unit": "wt%",
            "hhv_unit": "MJ/kg",
            "skip_duplicates": True,
            "record_provenance": True,
        },
    )
    assert parsed.status_code == 200, parsed.text
    d = parsed.json()
    assert d["format"] == "xls"
    assert d["accepted_count"] == 1
    assert d["duplicate_count"] == 1
    assert d["invalid_count"] == 1
    assert d["rows"][0]["status"] == "accepted"
    assert "Uploaded: lab_dataset.xls" in d["rows"][0]["sample"]["data_source"]
    assert "ASTM D3172 dried 105 C" in d["rows"][0]["sample"]["data_source"]
    assert d["rows"][1]["status"] == "duplicate"
    assert d["rows"][1]["duplicate_of_line"] == 2
    assert d["rows"][2]["status"] == "invalid"
    assert "units" in d["rows"][2]["errors"]

    # File-level incorrect units rejected with 422
    bad_comp = client.post(
        "/api/v1/biomass/import/parse",
        json={
            "filename": "lab_dataset.xls",
            "content_base64": _b64(xls_bytes),
            "column_mapping": mapping,
            "default_proximate_basis": "db",
            "composition_unit": "ppm",
        },
    )
    assert bad_comp.status_code == 422 and bad_comp.json()["errors"][0]["field"] == "composition_unit"

    bad_hhv = client.post(
        "/api/v1/biomass/import/parse",
        json={
            "filename": "lab_dataset.xls",
            "content_base64": _b64(xls_bytes),
            "column_mapping": mapping,
            "default_proximate_basis": "db",
            "hhv_unit": "BTU/lb",
        },
    )
    assert bad_hhv.status_code == 422 and bad_hhv.json()["errors"][0]["field"] == "hhv_unit"


def test_upload_to_simulation_end_to_end_pipeline(client, run_enqueued):
    """Upload real CSV -> preview -> map -> validate (kJ/kg conversion) -> import -> run M2, M4, M3."""
    csv_text = (
        b"Sample,Biomass Type,Moisture,VM,FC,Ash,C,H,N,HHV_kJ,Conditions\n"
        b"Bagasse Uploaded,Sugarcane bagasse,3.31,82.25,16.38,1.36,47.30,6.56,0.601,19450,EN 14774-3 dried 105C\n"
    )

    prev = client.post(
        "/api/v1/biomass/import/preview",
        json={"filename": "bagasse_upload.csv", "content_base64": _b64(csv_text)},
    ).json()
    mapping = {c["name"]: c["suggested_field"] for c in prev["columns"]}
    mapping["HHV_kJ"] = "hhv_measured_mj_kg"

    parsed = client.post(
        "/api/v1/biomass/import/parse",
        json={
            "filename": "bagasse_upload.csv",
            "content_base64": _b64(csv_text),
            "column_mapping": mapping,
            "analysis_mode": "proximate_and_ultimate",
            "default_proximate_basis": "db",
            "default_ultimate_basis": "db",
            "default_hhv_basis": "db",
            "hhv_unit": "kJ/kg",
            "record_provenance": True,
        },
    )
    assert parsed.status_code == 200, parsed.text
    row0 = parsed.json()["rows"][0]
    assert row0["status"] == "accepted"
    assert row0["sample"]["hhv_measured_mj_kg"] == pytest.approx(19.45)
    assert any("converted from kJ/kg" in w for w in row0["warnings"])
    assert "Uploaded: bagasse_upload.csv" in row0["sample"]["data_source"]

    # Import through existing batch job API
    job = client.post(
        "/api/v1/jobs",
        json={"kind": "biomass_batch", "params": {"samples": [row0["sample"]]}},
    ).json()
    run_enqueued()
    done = client.get(f"/api/v1/jobs/{job['id']}").json()
    assert done["status"] == "succeeded"
    feed_run_id = done["result"]["created_run_ids"][0]

    # Run M2 pyrolysis on the imported dataset
    pyr = client.post(
        "/api/v1/pyrolysis/simulate",
        json={
            "name": "Uploaded bagasse pyrolysis",
            "feed_run_id": feed_run_id,
            "feed_rate_kg_h": 100.0,
            "feed_rate_basis": "db",
            "programme": {"t0_c": 25.0, "tf_c": 375.0, "heating_rate_k_min": 10.0, "hold_min": 30.0},
        },
    )
    assert pyr.status_code == 200, pyr.text
    assert abs(pyr.json()["mass_balance_residual_kg_h"]) < 1e-6

    # Run M4 gasification on the imported dataset (using actual uploaded 19.45 MJ/kg HHV!)
    gas = client.post(
        "/api/v1/gasification/simulate",
        json={
            "name": "Uploaded bagasse gasification",
            "feed_run_id": feed_run_id,
            "agent": "air",
            "temperature_mode": "specified",
            "temperature_c": 850.0,
            "equivalence_ratio": 0.28,
        },
    )
    assert gas.status_code == 200, gas.text
    gd = gas.json()
    assert gd["cold_gas_efficiency_lhv"]["provenance"] == "engineering_calculation"
    assert gd["cold_gas_efficiency_lhv"]["value"] > 0.7

    # Run M3 flowsheet route A on the imported dataset
    fs = client.post(
        "/api/v1/flowsheets/solve",
        json={
            "name": "Uploaded bagasse route A",
            "route": "A",
            "feed_run_id": feed_run_id,
            "feed_rate_kg_h": 100.0,
            "feed_rate_basis": "db",
            "gasifier": {
                "agent": "air",
                "temperature_mode": "specified",
                "temperature_c": 850.0,
                "equivalence_ratio": 0.28,
            },
        },
    )
    assert fs.status_code == 200, fs.text
    assert fs.json()["checks_passed"] is True


def test_auto_import_unit_basis_conversion_plausibility_and_eligibility(client, run_enqueued):
    """Phase 2: header unit/basis detection, safe conversions, plausibility warnings, 3-tier issues & eligibility."""
    csv_text = (
        "Sample;Feedstock;Proximate Basis;Moisture (ar);VM (wt% db);FC (wt% db);Ash (wt% db);"
        "C (wt% db);H (wt% db);N (wt% db);HHV (kJ/kg db);LHV (MJ/kg);Particle Size (um);Bulk Density (g/cm3)\n"
        "Pine Pellets;Wood;Dry basis;8.0;81.0;17.0;2.0;50.5;6.1;0.2;19800;18.4;500;0.65\n"
        "High Ash Husk;Rice husk;Dry;7.5;58.0;10.0;32.0;;;;;;1200;0.14\n"
        "No HHV Wood;Wood;Dry basis;6.0;80.0;18.0;2.0;49.8;6.0;0.3;;;800;0.45\n"
    ).encode("utf-8")

    res = client.post(
        "/api/v1/biomass/import/auto",
        json={"filename": "semicolon_units.csv", "content_base64": _b64(csv_text), "allow_hhv_estimation": True},
    )
    assert res.status_code == 200, res.text
    body = res.json()
    prev = body["preview"]
    parsed = body["parsed"]

    assert prev["file_sha256"] and len(prev["file_sha256"]) == 64
    assert prev["detected_proximate_basis"] == "db"
    assert prev["detected_ultimate_basis"] == "db"
    assert prev["detected_hhv_unit"] == "kJ/kg"
    assert parsed["accepted_count"] == 3
    assert parsed["critical_count"] == 0
    assert parsed["warning_count"] >= 1
    assert parsed["info_count"] >= 1

    # Row 0: units auto-converted (kJ/kg -> MJ/kg, um -> mm, g/cm3 -> kg/m3), LHV recorded, all M1-M8 eligible
    r0 = parsed["rows"][0]
    assert r0["sample"]["hhv_measured_mj_kg"] == pytest.approx(19.8)
    assert r0["sample"]["particle_size_mm"] == pytest.approx(0.5)
    assert r0["sample"]["bulk_density_kg_m3"] == pytest.approx(650.0)
    assert any("kJ/kg" in c for c in r0["unit_conversions"])
    assert any(iss["code"] == "LHV_REFERENCE_RECORDED" for iss in r0["issues"])
    elig0 = {e["module"]: e["status"] for e in r0["module_eligibility"]}
    assert elig0["M1"] == "applicable" and elig0["M4"] == "applicable" and elig0["M8"] == "applicable"

    # Row 1: high ash (>30%) plausibility warning + proximate-only blocks M4 & M8 cleanly
    r1 = parsed["rows"][1]
    assert any(iss["code"] == "BIO_EXTREME_ASH" and iss["severity"] == "warning" for iss in r1["issues"])
    elig1 = {e["module"]: e["status"] for e in r1["module_eligibility"]}
    assert elig1["M1"] == "applicable" and elig1["M2"] == "applicable"
    assert elig1["M4"] == "blocked" and elig1["M8"] == "blocked"

    # Row 2: missing HHV gets opt-in Channiwala-Parikh estimate clearly labelled
    r2 = parsed["rows"][2]
    assert "hhv_estimated_channiwala_parikh_2002" in r2["estimated_fields"]
    assert r2["characterization"]["heating_value"]["hhv_constant_volume"]["db"]["provenance"] == "estimated_correlation"
    assert any(iss["code"] == "HHV_ESTIMATED_CP2002" for iss in r2["issues"])

    # Persist row 0 and confirm DB duplicate check detects it without failing
    job = client.post("/api/v1/jobs", json={"kind": "biomass_batch", "params": {"samples": [r0["sample"]]}}).json()
    run_enqueued()
    res2 = client.post(
        "/api/v1/biomass/import/auto",
        json={"filename": "semicolon_units.csv", "content_base64": _b64(csv_text), "allow_hhv_estimation": True},
    )
    assert res2.status_code == 200
    assert res2.json()["parsed"]["rows"][0]["duplicate_run_id"] is not None


@pytest.mark.parametrize(
    ("name_hdr", "vm_hdr", "ash_hdr"),
    [
        ("Feedstock", "VM", "ash_content"),
        ("biomass", "volatile matter", "ash_percent"),
        ("BIOMASS_NAME", "volatile_matter_percent", "ash content (%)"),
        ("Material", "volatile matter (%)", "Ash Content"),
        ("sample-name", "Volatile-Matter %", "ASH-CONTENT %"),
        ("Feedstock Name", "VM (%)", "Ash (%)"),
    ],
)
def test_column_naming_variations_auto_map_confidently_and_import(client, run_enqueued, name_hdr, vm_hdr, ash_hdr):
    """Common case/space/hyphen/underscore/% variations for name, volatile_matter and ash auto-map unambiguously."""
    xlsx = _make_xlsx(
        {
            "BiomassData": [
                [name_hdr, "Moisture (%)", vm_hdr, "Fixed-Carbon (%)", ash_hdr],
                ["Rice Husk A", 8.5, 68.5, 12.1, 19.4],
                ["Pine Wood B", 9.0, 81.9, 15.8, 2.3],
            ]
        }
    )
    prev = client.post(
        "/api/v1/biomass/import/preview",
        json={"filename": "variants.xlsx", "content_base64": _b64(xlsx)},
    )
    assert prev.status_code == 200, prev.text
    p = prev.json()
    assert p["auto_mapping_complete"] is True
    assert p["missing_required_fields"] == []
    by_name = {c["name"]: c for c in p["columns"]}
    assert by_name[name_hdr]["suggested_field"] == "name"
    assert by_name[name_hdr]["match_confidence"] == "high"
    assert by_name[vm_hdr]["suggested_field"] == "volatile_matter"
    assert by_name[vm_hdr]["match_confidence"] == "high"
    assert by_name[ash_hdr]["suggested_field"] == "ash"
    assert by_name[ash_hdr]["match_confidence"] == "high"

    # Full auto-validate + batch import job
    auto = client.post(
        "/api/v1/biomass/import/auto",
        json={"filename": "variants.xlsx", "content_base64": _b64(xlsx)},
    )
    assert auto.status_code == 200, auto.text
    ad = auto.json()
    assert ad["needs_manual_mapping"] is False
    assert ad["parsed"]["accepted_count"] == 2
    samples = [r["sample"] for r in ad["parsed"]["rows"] if r["status"] == "accepted"]
    job = client.post("/api/v1/jobs", json={"kind": "biomass_batch", "params": {"samples": samples}}).json()
    run_enqueued()
    done = client.get(f"/api/v1/jobs/{job['id']}").json()
    assert done["status"] == "succeeded"
    assert len(done["result"]["created_run_ids"]) == 2


def test_multisheet_cover_and_title_banner_excel_auto_detected(client):
    """Workbook with a Notes first sheet and a title banner above real headers auto-selects the data sheet & header."""
    xlsx = _make_xlsx(
        {
            "Readme": [["Laboratory biomass study notes"]],
            "Lab Results": [
                ["Table 1: Proximate Analysis of Agricultural Residues"],
                ["Material", "Moisture_percent", "volatile_matter_percent", "fixed_carbon_percent", "ash_percent"],
                ["Wheat Straw", 7.2, 74.5, 17.5, 8.0],
            ],
        }
    )
    res = client.post(
        "/api/v1/biomass/import/auto",
        json={"filename": "lab_study.xlsx", "content_base64": _b64(xlsx)},
    )
    assert res.status_code == 200, res.text
    body = res.json()
    assert body["preview"]["sheet_name"] == "Lab Results"
    assert body["preview"]["header_row_line"] == 2
    assert body["preview"]["auto_mapping_complete"] is True
    assert body["parsed"]["accepted_count"] == 1
    assert body["parsed"]["rows"][0]["line"] == 3
    assert body["parsed"]["rows"][0]["name"] == "Wheat Straw"


def test_uncertain_or_missing_required_columns_surface_guidance_and_allow_manual_mapping(client):
    """Unrecognized headers never bypass validation; they explain missing fields and accept explicit manual mapping."""
    csv_bytes = b"ColA,ColB,ColC\nCorn Cob,80.5,1.5\n"
    res = client.post(
        "/api/v1/biomass/import/auto",
        json={"filename": "custom_headers.csv", "content_base64": _b64(csv_bytes)},
    )
    assert res.status_code == 200, res.text
    d = res.json()
    assert d["needs_manual_mapping"] is True
    assert d["parsed"] is None
    assert set(d["missing_required_fields"]) == {"name", "volatile_matter", "ash"}
    assert len(d["missing_required_guidance"]) == 3

    # User maps columns manually -> validation runs cleanly on real values
    res2 = client.post(
        "/api/v1/biomass/import/auto",
        json={
            "filename": "custom_headers.csv",
            "content_base64": _b64(csv_bytes),
            "column_mapping": {"ColA": "name", "ColB": "volatile_matter", "ColC": "ash"},
        },
    )
    assert res2.status_code == 200, res2.text
    d2 = res2.json()
    assert d2["parsed"]["accepted_count"] == 1
    assert d2["parsed"]["rows"][0]["sample"]["volatile_matter"] == pytest.approx(80.5)
    assert d2["parsed"]["rows"][0]["sample"]["ash"] == pytest.approx(1.5)

    # Genuinely missing required column (only name + VM, no ash) still returns clear 422 on parse
    no_ash = b"Feedstock,VM (%)\nOnly VM,75.0\n"
    r_err = client.post(
        "/api/v1/biomass/import/parse",
        json={
            "filename": "missing_ash.csv",
            "content_base64": _b64(no_ash),
            "column_mapping": {"Feedstock": "name", "VM (%)": "volatile_matter"},
            "default_proximate_basis": "db",
        },
    )
    assert r_err.status_code == 422
    assert "ash" in r_err.json()["detail"].lower()
    assert "add it to your file" in r_err.json()["detail"].lower()


def test_large_34200_row_dataset_safe_500_row_batch_accounting_and_import(client, run_enqueued):
    """34,200-row upload is processed in 69 safe batches of 500 with zero discarded accepted runs."""
    lines = ["Feedstock,VM (%),Ash (%)"]
    # 1200 unique valid rows (spans 3 worker batches: 500 + 500 + 200)
    for i in range(1200):
        vm = 70.0 + (i % 150) * 0.1
        ash = 5.0 + (i // 150) * 0.5
        lines.append(f"Sample_{i},{vm:.2f},{ash:.2f}")
    # 100 rejected rows (VM + Ash > 100 -> negative FC by difference)
    for i in range(100):
        lines.append(f"BadClosure_{i},95.0,20.0")
    # 50 invalid rows (non-numeric cell)
    for i in range(50):
        lines.append(f"InvalidCell_{i},abc,5.0")
    # 32,850 duplicate rows (total = 1200 + 100 + 50 + 32850 = 34200)
    for _ in range(32850):
        lines.append("Sample_0,70.00,5.00")

    payload = "\n".join(lines).encode("utf-8")
    b64 = _b64(payload)

    prev = client.post("/api/v1/biomass/import/preview", json={"filename": "large_34200.csv", "content_base64": b64})
    assert prev.status_code == 200, prev.text
    p = prev.json()
    assert p["total_rows"] == 34200
    assert p["auto_mapping_complete"] is True

    parsed = client.post(
        "/api/v1/biomass/import/parse",
        json={
            "filename": "large_34200.csv",
            "content_base64": b64,
            "column_mapping": {"Feedstock": "name", "VM (%)": "volatile_matter", "Ash (%)": "ash"},
            "default_proximate_basis": "db",
            "skip_duplicates": True,
        },
    )
    assert parsed.status_code == 200, parsed.text
    pd_json = parsed.json()
    assert pd_json["total_rows_processed"] == 34200
    assert pd_json["batches_processed"] == 69
    assert pd_json["batch_size"] == 500
    assert pd_json["failed_batches"] == 0
    assert pd_json["rows_truncated"] is True
    assert len(pd_json["rows"]) == 500
    assert pd_json["accepted_count"] == 1200
    assert pd_json["rejected_count"] == 100
    assert pd_json["invalid_count"] == 50
    assert pd_json["duplicate_count"] == 32850
    assert (
        pd_json["accepted_count"] + pd_json["rejected_count"] + pd_json["invalid_count"] + pd_json["duplicate_count"]
        == 34200
    )

    batch_res = client.post(
        "/api/v1/biomass/import/batch",
        json={
            "filename": "large_34200.csv",
            "content_base64": b64,
            "column_mapping": {"Feedstock": "name", "VM (%)": "volatile_matter", "Ash (%)": "ash"},
            "default_proximate_basis": "db",
            "skip_duplicates": True,
        },
    )
    assert batch_res.status_code == 202, batch_res.text
    br = batch_res.json()
    assert br["total_input_rows"] == 34200
    assert br["processed_rows"] == 34200
    assert br["accepted_rows"] == 1200
    assert br["rejected_rows"] == 100
    assert br["invalid_rows"] == 50
    assert br["duplicate_rows"] == 32850
    assert br["parse_batches"] == 69
    assert br["import_batches"] == 3
    assert br["failed_batches"] == 0
    assert len(br["jobs"]) == 3

    run_enqueued()

    total_saved = 0
    for j in br["jobs"]:
        done = client.get(f"/api/v1/jobs/{j['id']}").json()
        assert done["status"] == "succeeded"
        total_saved += len(done["result"]["created_run_ids"])
    assert total_saved == 1200
    assert client.get("/api/v1/overview").json()["total_runs"] == 1200


def _check_accounting(acc: dict, *, rows_read: int, header_rows: int, data_rows: int) -> None:
    """Every read row is a header, title or data row; the worksheets' data rows add up to the rows parsed."""
    assert (acc["rows_read"], acc["header_rows"], acc["data_rows"]) == (rows_read, header_rows, data_rows)
    imported = [s for s in acc["sheets"] if s["role"] in ("primary", "continuation")]
    assert sum(s["data_rows"] for s in imported) == acc["data_rows"]
    assert sum(s["header_rows"] + s["data_rows"] + s["blank_rows"] for s in imported) == sum(
        s["rows_read"] for s in imported
    )


@pytest.mark.parametrize("how", ["csv", "xlsx_sheet_chosen", "xlsx_auto", "xlsx_title_row"])
def test_the_header_row_is_counted_once_however_the_table_is_read(client, how):
    """The workflow page always sends the sheet name; CSV has no sheets: the header must not be counted as data."""
    rows = [["Feedstock", "VM (%)", "Ash (%)"], ["pine", 80.0, 1.0], ["oak", 78.0, 2.0], ["birch", 79.0, 0.5]]
    sheet: str | None = None
    if how == "csv":
        name, raw = "f.csv", "\n".join(",".join(str(c) for c in r) for r in rows).encode()
    else:
        body = ([["Proximate analysis, dry basis"]] if how == "xlsx_title_row" else []) + rows
        name, raw = "f.xlsx", _make_xlsx({"Data": body})
        sheet = "Data" if how == "xlsx_sheet_chosen" else None
    header_rows = 2 if how == "xlsx_title_row" else 1
    req = {"filename": name, "content_base64": _b64(raw), "sheet_name": sheet}
    prev = client.post("/api/v1/biomass/import/preview", json=req)
    assert prev.status_code == 200, prev.text
    _check_accounting(prev.json()["accounting"], rows_read=3 + header_rows, header_rows=header_rows, data_rows=3)
    parsed = client.post(
        "/api/v1/biomass/import/parse",
        json={
            **req,
            "column_mapping": {"Feedstock": "name", "VM (%)": "volatile_matter", "Ash (%)": "ash"},
            "default_proximate_basis": "db",
        },
    )
    assert parsed.status_code == 200, parsed.text
    acc = parsed.json()["accounting"]
    _check_accounting(acc, rows_read=3 + header_rows, header_rows=header_rows, data_rows=3)
    assert acc["accepted_rows"] == 3 and acc["reconciled"] is True
