"""Measured plant time series in the dataset workflow (M0): accounting, data checks, honest module eligibility."""

from __future__ import annotations

import base64
import io

import openpyxl
import pytest

from app.services.import_tables import Row
from app.services.timeseries_profile import build_profile, module_eligibility

HEADER = [
    "Time",
    "Plt2_Flow_Measurement",
    "Plt2_Flow_Reference",
    "Plt5_PG_H2",
    "Plt5_PG_CO",
    "Plt5_PG_CO2",
    "Plt6_SNG_H2",
    "Plt6_SNG_CO",
    "Plt6_SNG_CO2",
]


def _rows(n: int = 40) -> list[list]:
    out = []
    for i in range(n):
        out.append([i / 3600.0, 1.0 + 0.01 * (i % 3), 1.0, 40.0, 20.0, 25.0, 30.0, 10.0, 5.0])
    return out


def _workbook(rows: list[list]) -> str:
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = "Sheet1"
    ws.append(HEADER)
    for r in rows:
        ws.append(r)
    buf = io.BytesIO()
    wb.save(buf)
    return base64.b64encode(buf.getvalue()).decode("ascii")


def _profile(rows: list[list]) -> dict:
    body = [Row(r, src=i + 2, sheet="Sheet1") for i, r in enumerate(rows)]
    return build_profile(HEADER, body, sheet_label="Sheet1")


def _check(profile: dict, code: str) -> list[dict]:
    return [c for c in profile["checks"] if c["code"] == code]


def test_a_clean_series_passes_every_check_and_every_row_counts():
    p = _profile(_rows())
    assert (p["rows"], p["rows_complete"], p["rows_with_invalid_cells"]) == (40, 40, 0)
    assert _check(p, "TS_TIME_REGULAR")[0]["severity"] == "info"
    assert p["time"]["median_step"] == pytest.approx(1 / 3600, rel=1e-6)  # stored to 10 decimals
    assert "1.000 s" in p["time"]["assumption"]  # stated as an assumption, never silently
    assert {g["group"] for g in p["gas_closure"]} == {"Plt5_PG", "Plt6_SNG"}
    assert p["gas_closure"][0]["sum_max"] == pytest.approx(85.0)
    assert p["tracking"][0]["quantity"] == "Plt2_Flow"
    # errors 0, 0.01, 0.02 repeat over 40 rows (14, 13, 13 times): mean (13 * 0.01 + 13 * 0.02) / 40
    assert p["tracking"][0]["bias"] == pytest.approx(0.39 / 40, abs=1e-6)


def test_invalid_cells_are_kept_listed_with_their_row_and_left_out_of_the_statistics():
    rows = _rows()
    rows[9][3] = "NaN"  # sheet row 11
    rows[9][4] = "n/a"
    rows[20][1] = None
    p = _profile(rows)
    assert p["rows_with_invalid_cells"] == 2 and p["invalid_cells"] == 3
    bad = _check(p, "TS_INVALID_CELLS")[0]
    assert bad["severity"] == "warning"
    assert [e["row"] for e in bad["examples"]] == [11, 22]
    assert {c["column"] for c in bad["examples"][0]["cells"]} == {"Plt5_PG_H2", "Plt5_PG_CO"}
    h2 = next(c for c in p["columns"] if c["name"] == "Plt5_PG_H2")
    assert h2["numeric"] == 39 and h2["missing_marker"] == 1 and h2["mean"] == pytest.approx(40.0)


def test_impossible_gas_values_are_flagged_with_the_repeated_code_and_excluded_from_closure_only():
    rows = _rows()
    for i in (3, 4, 5, 6):
        rows[i][6:9] = [-25.0, -25.0, -25.0]
    rows[7][6] = -0.2  # within instrument noise
    p = _profile(rows)
    imp = _check(p, "TS_GAS_IMPOSSIBLE")
    assert len(imp) == 3 and imp[0]["count"] == 4 and imp[0]["most_common"][0]["value"] == -25.0
    assert "sensor error code" in imp[0]["message"]
    assert _check(p, "TS_GAS_NOISE")[0]["count"] == 1
    closure = next(g for g in p["gas_closure"] if g["group"] == "Plt6_SNG")
    assert closure["rows_excluded"] == 4 and closure["rows_used"] == 36
    # The other group's sensors were fine in those rows: none of its rows is excluded.
    other = next(g for g in p["gas_closure"] if g["group"] == "Plt5_PG")
    assert other["rows_excluded"] == 0 and other["rows_used"] == 40
    h2 = next(c for c in p["columns"] if c["name"] == "Plt6_SNG_H2")
    assert h2["min"] == -25.0  # the value stays in the data


def test_species_adding_up_to_more_than_100_percent_is_a_warning():
    rows = _rows()
    rows[5][3:6] = [60.0, 30.0, 25.0]  # 115 %
    p = _profile(rows)
    c = next(c for c in _check(p, "TS_GAS_CLOSURE") if c["group"] == "Plt5_PG")
    assert c["severity"] == "warning" and c["count"] == 1


def test_a_time_axis_that_goes_backwards_is_critical_and_irregular_steps_are_counted():
    rows = _rows()
    rows[10][0] = rows[8][0]
    assert _check(_profile(rows), "TS_TIME_ORDER")[0]["severity"] == "critical"
    irregular = _rows()
    for i in range(20, 40):
        irregular[i][0] = 20 / 3600.0 + (i - 20) * 5 / 3600.0
    c = _check(_profile(irregular), "TS_TIME_REGULAR")[0]
    assert c["severity"] == "warning" and c["count"] == 19


def test_modules_that_need_biomass_inputs_are_blocked_with_the_missing_inputs_named():
    elig = {e["module"]: e for e in module_eligibility(_profile(_rows()))}
    for m in ("M1", "M2", "M3", "M4", "M6", "M7", "M8"):
        assert elig[m]["status"] == "blocked" and "Needs" in elig[m]["message"]
    assert "volatile matter" in elig["M1"]["message"] and "ash" in elig["M1"]["message"]
    assert "carbon and hydrogen" in elig["M4"]["message"]
    assert elig["M5"]["status"] == "completed" and "Measured-data checks only" in elig["M5"]["message"]
    assert elig["M0"]["status"] == "completed"


def test_the_workflow_registers_the_series_and_creates_no_simulation_run(client):
    rows = _rows(60)
    rows[30][3] = "NaN"
    r = client.post("/api/v1/workflows", json={"filename": "plant_log.xlsx", "content_base64": _workbook(rows)})
    assert r.status_code == 202, r.text
    wf = r.json()
    assert wf["status"] == "completed_with_warnings" and wf["total_rows"] == 60 and wf["accepted_feedstocks"] == 0
    status = {m["module"]: m["status"] for m in wf["module_statuses"]}
    assert [status[m] for m in ("M1", "M2", "M3", "M4", "M6", "M7", "M8")] == ["blocked"] * 7
    assert status["M0"] == "warning" and status["M5"] == "warning"
    acc = wf["dataset_summary"]["accounting"]
    assert (acc["rows_read"], acc["header_rows"], acc["data_rows"], acc["reconciled"]) == (61, 1, 60, True)
    assert acc["accepted_rows"] + acc["invalid_rows"] == 60
    assert wf["dataset_summary"]["dataset_kind"] == "syngas_timeseries"
    prof = wf["results"]["timeseries_profile"]
    assert prof["rows"] == 60 and prof["provenance"] == "measured"
    # Nothing was simulated or fabricated: no run exists, and the saved workflow can be read back unchanged.
    assert client.get("/api/v1/runs").json() == []
    assert client.get(f"/api/v1/workflows/{wf['id']}").json()["results"]["timeseries_profile"]["rows"] == 60


def test_a_table_of_feedstock_analyses_is_not_mistaken_for_a_time_series(client):
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.append(["Biomass", "VM (%)", "Ash (%)", "C (%)", "H (%)", "Temperature (K)", "Time"])
    ws.append(["pine", 80.0, 1.0, 50.0, 6.0, 1173, 10])
    buf = io.BytesIO()
    wb.save(buf)
    r = client.post(
        "/api/v1/workflows",
        json={"filename": "feed.xlsx", "content_base64": base64.b64encode(buf.getvalue()).decode("ascii")},
    )
    assert r.status_code == 202 and r.json()["dataset_summary"].get("dataset_kind") != "syngas_timeseries"
    assert r.json()["accepted_feedstocks"] == 1


def test_the_upload_page_flow_recognises_the_series_and_can_launch_it(client):
    """What the workflow page does: analyze, then start with every column listed and none mapped."""
    content = _workbook(_rows(30))
    a = client.post("/api/v1/biomass/import/auto", json={"filename": "plant_log.xlsx", "content_base64": content})
    assert a.status_code == 200, a.text
    analysis = a.json()
    assert analysis["parsed"] is None and analysis["dataset_kind"] == "syngas_timeseries"
    all_null = {c["name"]: None for c in analysis["preview"]["columns"]}
    sheet = analysis["preview"]["sheet_name"]
    r = client.post(
        "/api/v1/workflows",
        json={"filename": "plant_log.xlsx", "content_base64": content, "column_mapping": all_null, "sheet_name": sheet},
    )
    assert r.status_code == 202, r.text
    summary = r.json()["dataset_summary"]
    assert summary["dataset_kind"] == "syngas_timeseries"
    # The page sends the sheet name: the header is still counted once, and the sheet's rows add up.
    acc = summary["accounting"]
    assert (acc["rows_read"], acc["header_rows"], acc["data_rows"], acc["reconciled"]) == (31, 1, 30, True)
    assert [(s["header_rows"], s["data_rows"]) for s in acc["sheets"]] == [(1, 30)]


def test_a_mapping_the_user_chose_is_never_overridden_by_the_time_series_path(client):
    content = _workbook(_rows(30))
    cols = client.post(
        "/api/v1/biomass/import/auto", json={"filename": "plant_log.xlsx", "content_base64": content}
    ).json()["preview"]["columns"]
    mapping = {c["name"]: None for c in cols}
    mapping[cols[1]["name"]] = "sample_name"
    r = client.post(
        "/api/v1/workflows", json={"filename": "plant_log.xlsx", "content_base64": content, "column_mapping": mapping}
    )
    assert r.status_code == 422, r.text


def test_a_feedstock_table_is_reported_as_one_by_the_analysis(client):
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.append(["Biomass", "VM (%)", "Ash (%)", "FC (%)", "Moisture (%)"])
    ws.append(["pine", 80.0, 1.0, 19.0, 8.0])
    buf = io.BytesIO()
    wb.save(buf)
    a = client.post(
        "/api/v1/biomass/import/auto",
        json={"filename": "feed.xlsx", "content_base64": base64.b64encode(buf.getvalue()).decode("ascii")},
    )
    assert a.status_code == 200 and a.json()["dataset_kind"] == "feedstock_table"


def _pdf_text(pdf: bytes) -> str:
    """Text of every page of a PYROVERSE PDF (uncompressed content streams; strings in Tj operators)."""
    import re

    runs = re.findall(rb"\(((?:\\.|[^\\)])*)\) Tj", pdf)
    return "\n".join(r.decode("latin-1").replace("\\(", "(").replace("\\)", ")") for r in runs)


def test_the_reports_are_built_from_the_saved_series(client):
    rows = _rows(50)
    for i in (10, 11, 12):
        rows[i][6:9] = [-25.0, -25.0, -25.0]
    wf = client.post("/api/v1/workflows", json={"filename": "plant_log.xlsx", "content_base64": _workbook(rows)}).json()

    pdf = client.get(f"/api/v1/workflows/{wf['id']}/export/pdf")
    assert pdf.status_code == 200 and pdf.content.startswith(b"%PDF") and pdf.content.rstrip().endswith(b"%%EOF")
    text = _pdf_text(pdf.content)
    for expected in (
        "Data accounting: every uploaded row",
        "Measured time-series profile",
        "TS_GAS_IMPOSSIBLE",
        "Values impossible for a gas fraction",
        "Methods, equations and model versions",
        "Limitations",
        "Conclusions",
        "M1 blocked: needs",
    ):
        assert expected in text, expected
    # Caveats of models that did not run are not claimed for this dataset.
    assert "Gil et al. 2022 comparison" not in text and "oak-sawdust study" not in text
    assert "No model in this report is calibrated" not in text

    xlsx = client.get(f"/api/v1/workflows/{wf['id']}/export/xlsx")
    wb = openpyxl.load_workbook(io.BytesIO(xlsx.content), read_only=True)
    for sheet in ("Row_Accounting", "Timeseries_Checks", "Timeseries_Columns", "Timeseries_Closure_Tracking"):
        assert sheet in wb.sheetnames
    acc = {r[0]: r[1] for r in wb["Row_Accounting"].iter_rows(values_only=True) if r and r[0]}
    assert (acc["rows_read"], acc["header_rows"], acc["data_rows"], acc["reconciled"]) == (51, 1, 50, True)
    closure = [r for r in wb["Timeseries_Closure_Tracking"].iter_rows(values_only=True) if r and r[0] == "Plt6_SNG"]
    assert closure[0][2:4] == (47, 3)  # rows used, rows excluded: the three -25 rows
