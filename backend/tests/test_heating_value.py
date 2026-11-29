"""API integration of the heating-value model (MSD docs/methodology/biomass-heating-value.md).

Expected numbers are the MSD's independently calculated test cases (TC-1, TC-2, TC-3).
"""

import pytest

URL = "/api/v1/biomass/characterize"
TOL = 1e-6

TC3 = {  # MSD TC-3: H 6.00, O 40.00, N 0.50, A 5.00 (dry), M 20.00
    "name": "TC-3",
    "proximate_basis": "db",
    "volatile_matter": 80,
    "ash": 5,
    "moisture_ar": 20,
    "ultimate_basis": "db",
    "carbon": 48.5,
    "hydrogen": 6,
    "nitrogen": 0.5,
    "oxygen": 40,
}
COCONUT_JIANG = {  # MSD TC-1
    "name": "TC-1",
    "proximate_basis": "db",
    "volatile_matter": 81.58,
    "fixed_carbon": 17.97,
    "ash": 0.45,
    "ultimate_basis": "db",
    "carbon": 50.92,
    "hydrogen": 6.43,
    "nitrogen": 0.18,
    "sulfur": 0.09,
    "oxygen": 41.98,
}


def hv(client, body):
    r = client.post(URL, json=body)
    assert r.status_code == 200, r.text
    return r.json()["heating_value"]


def field_error(client, body):
    r = client.post(URL, json=body)
    assert r.status_code == 422, r.text
    problem = r.json()
    assert problem["request_id"]
    return problem["errors"][0]["loc"][-1], problem["errors"][0]["message"]


def test_measured_hhv_gives_gross_and_net_values_on_every_basis(client):
    h = hv(client, {**TC3, "hhv_measured_mj_kg": 20.0, "hhv_condition": "constant_volume"})
    assert h["method"] == "measured"
    v, p, n = h["hhv_constant_volume"], h["hhv_constant_pressure"], h["lhv_constant_pressure"]
    assert v["db"]["value"] == 20.0 and v["db"]["provenance"] == "user_input" and v["db"]["unit"] == "MJ/kg"
    assert p["db"]["value"] == pytest.approx(20.005458, abs=TOL)
    assert n["db"]["value"] == pytest.approx(18.695815, abs=TOL)
    assert n["ar"]["value"] == pytest.approx(14.468126, abs=TOL)
    assert n["daf"]["value"] == pytest.approx(19.679805, abs=TOL)
    assert {q["provenance"] for q in (*p.values(), *n.values())} == {"engineering_calculation"}
    assert h["models"] == {"biomass.hhv.measured": "1.0.0", "biomass.lhv.definitional": "1.0.0"}
    assert h["estimate_comparison"] is None and h["published_error"] is None


def test_older_requests_keep_their_meaning_measured_dry_basis(client):
    # Before this model, hhv_measured_mj_kg meant a measured dry-basis value; the defaults keep that.
    h = hv(client, {**TC3, "hhv_measured_mj_kg": 20.0})
    assert h["hhv_constant_volume"]["db"]["value"] == 20.0
    assert any("not stated" in a for a in h["assumptions"])


def test_as_received_entry_is_converted_with_the_moisture(client):
    h = hv(client, {**TC3, "hhv_measured_mj_kg": 16.0, "hhv_basis": "ar"})
    assert h["hhv_constant_volume"]["db"]["value"] == pytest.approx(20.0, abs=TOL)
    assert h["hhv_constant_volume"]["ar"]["provenance"] == "user_input"


def test_estimate_only_when_selected_and_always_labelled(client):
    assert hv(client, COCONUT_JIANG)["method"] is None  # nothing selected, nothing measured
    h = hv(client, {**COCONUT_JIANG, "hhv_estimate_method": "channiwala_parikh_2002"})
    assert h["method"] == "channiwala_parikh_2002"
    assert h["hhv_constant_volume"]["db"]["value"] == pytest.approx(21.008741, abs=TOL)
    values = [
        q for d in ("hhv_constant_volume", "hhv_constant_pressure", "lhv_constant_pressure") for q in h[d].values()
    ]
    assert values and {q["provenance"] for q in values} == {"estimated_correlation"}
    assert "Not a measured value" in h["published_error"]
    assert "channiwala_parikh_2002" in h["references"]


def test_measured_value_is_used_and_the_estimate_is_only_compared(client):
    h = hv(client, {**COCONUT_JIANG, "hhv_measured_mj_kg": 20.0, "hhv_estimate_method": "channiwala_parikh_2002"})
    assert h["method"] == "measured" and h["hhv_constant_volume"]["db"]["value"] == 20.0
    assert h["estimate_comparison"]["provenance"] == "estimated_correlation"
    assert h["estimate_comparison"]["value"] == pytest.approx(21.008741, abs=TOL)
    assert any("only the measured value is used downstream" in w for w in h["warnings"])


def test_library_record_with_estimate_is_traced_and_not_flagged_as_edited(client):
    lib = client.get("/api/v1/feedstocks").json()
    rec = next(r for r in lib["records"] if r["id"] == "rice-husk-paethanom-2012")
    body = {
        "name": rec["label"],
        "feedstock_id": rec["id"],
        **rec["inputs"],
        "hhv_estimate_method": "channiwala_parikh_2002",
    }
    r = client.post(URL, json=body).json()
    assert r["heating_value"]["hhv_constant_volume"]["db"]["value"] == pytest.approx(13.539080, abs=TOL)  # MSD TC-2
    assert not any(w.startswith("Inputs differ") for w in r["warnings"])
    assert any("Sulfur not reported" in w for w in r["heating_value"]["warnings"])


@pytest.mark.parametrize(
    ("extra", "field"),
    [
        ({"hhv_measured_mj_kg": 0}, "hhv_measured_mj_kg"),  # TE-1
        ({"hhv_measured_mj_kg": 60}, "hhv_measured_mj_kg"),
        ({"hhv_basis": "wet", "hhv_measured_mj_kg": 18}, "hhv_basis"),  # TE-8
        ({"hhv_condition": "bomb"}, "hhv_condition"),
        ({"hhv_estimate_method": "dulong"}, "hhv_estimate_method"),
        ({"hhv_source": "x" * 301}, "hhv_source"),
    ],
)
def test_schema_errors_name_the_field(client, extra, field):
    assert field_error(client, {**TC3, **extra})[0] == field


def test_as_received_entry_without_moisture_is_a_field_error(client):  # TE-2
    body = {**COCONUT_JIANG, "hhv_measured_mj_kg": 18, "hhv_basis": "ar"}
    assert field_error(client, body)[0] == "moisture_ar"


def test_estimate_without_ultimate_analysis_is_a_field_error(client):  # TE-4
    body = {
        "name": "x",
        "proximate_basis": "db",
        "volatile_matter": 80,
        "ash": 5,
        "hhv_estimate_method": "channiwala_parikh_2002",
    }
    assert field_error(client, body)[0] == "carbon"


def test_input_outside_the_published_range_is_refused(client):  # TE-5
    body = {**COCONUT_JIANG, "hydrogen": 0.2, "oxygen": None, "hhv_estimate_method": "channiwala_parikh_2002"}
    field, message = field_error(client, body)
    assert field == "hydrogen" and "0.43" in message and "25.15" in message


def test_saved_run_stores_heating_value_inputs_and_results(client):
    body = {**TC3, "hhv_measured_mj_kg": 20.0, "hhv_condition": "constant_volume", "hhv_source": "Lab report 12"}
    r = client.post("/api/v1/runs/biomass", json=body)
    assert r.status_code == 201, r.text
    run = r.json()
    assert run["inputs"]["hhv_condition"] == "constant_volume" and run["inputs"]["hhv_basis"] == "db"
    h = run["outputs"]["heating_value"]
    assert h["lhv_constant_pressure"]["db"]["value"] == pytest.approx(18.695815, abs=TOL)
    assert "HHV source: Lab report 12" in h["notes"]


def test_invalid_heating_value_input_saves_nothing(client):  # TE-10
    r = client.post(
        "/api/v1/runs/biomass", json={**TC3, "hhv_measured_mj_kg": 18, "hhv_basis": "ar", "moisture_ar": None}
    )
    assert r.status_code == 422
    assert client.get("/api/v1/overview").json()["total_runs"] == 0
