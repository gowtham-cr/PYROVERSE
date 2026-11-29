"""API integration of the M2 pyrolyzer (MSD docs/methodology/pyrolysis-unit.md).

Product heating values and heat capacities below are arbitrary test inputs, not data.
"""

import pytest

FEED = {
    "name": "Pyrolysis feed",
    "proximate_basis": "db",
    "volatile_matter": 80,
    "ash": 5,
    "moisture_ar": 10,
    "ultimate_basis": "db",
    "carbon": 48.5,
    "hydrogen": 6,
    "nitrogen": 0.5,
    "oxygen": 40,
    "hhv_measured_mj_kg": 20.0,
}
PRODUCTS = {
    "gas_composition_mol_pct": {"CO": 30, "CO2": 60, "CH4": 6, "H2": 4},
    "char_hhv_mj_kg": 28,
    "tar_hhv_mj_kg": 17,
    "solid_cp_kj_kg_k": 1.5,
    "tar_enthalpy_rise_mj_kg": 0.9,
}


def feed_run(client, **overrides):
    r = client.post("/api/v1/runs/biomass", json={**FEED, **overrides})
    assert r.status_code == 201, r.text
    return r.json()["id"]


def body(feed_id, **kw):
    b = {
        "name": "Pyrolysis test",
        "feed_run_id": feed_id,
        "programme": {"t0_c": 25, "tf_c": 375, "heating_rate_k_min": 10, "hold_min": 30},
        "feed_rate_kg_h": 100,
        "particle_size_mm": 1,
        "products": PRODUCTS,
    }
    b.update(kw)
    return b


def error_loc(client, b):
    r = client.post("/api/v1/pyrolysis/simulate", json=b)
    assert r.status_code == 422, r.text
    p = r.json()
    assert p["request_id"]
    return p["errors"][0]["loc"], p["errors"][0]["message"]


def test_simulation_returns_yields_balances_and_provenance(client):
    r = client.post("/api/v1/pyrolysis/simulate", json=body(feed_run(client)))
    assert r.status_code == 200, r.text
    out = r.json()
    y = out["yields_daf"]
    assert sum(q["value"] for q in y.values()) == pytest.approx(1.0, abs=1e-9)
    assert y["char"]["value"] == pytest.approx(0.3013, abs=5e-4)  # complete conversion, K1 char fraction
    assert y["char"]["source"] == "pyrolysis.kinetics.thurner_mann_1980"
    flows = out["flows_kg_h"]
    assert flows["water_vapour"]["value"] == pytest.approx(10.0) and flows["ash"]["value"] == pytest.approx(4.5)
    assert abs(out["mass_balance_residual_kg_h"]) < 1e-9
    e = out["energy"]
    assert e["missing"] == [] and e["total_kw"]["provenance"] == "engineering_calculation"
    total = e["drying_kw"]["value"] + e["reaction_25c_kw"]["value"] + e["sensible_kw"]["value"]
    assert e["total_kw"]["value"] == pytest.approx(total, abs=1e-9)
    assert out["kinetics"]["reactions"][0]["a_unit_printed"] == "1/min"
    assert len(out["series"]["t_min"]) == len(out["series"]["char"]) > 100
    assert out["feed_heating_value_method"] == "measured"


def test_without_product_data_the_energy_balance_is_incomplete(client):
    out = client.post("/api/v1/pyrolysis/simulate", json=body(feed_run(client), products={})).json()
    e = out["energy"]
    assert e["drying_kw"]["value"] > 0 and e["total_kw"] is None
    assert "char HHV" in e["missing"] and "gas composition" in e["missing"]


def test_estimated_feed_hhv_marks_energy_results_as_estimates(client):
    feed_id = feed_run(client, hhv_measured_mj_kg=None, hhv_estimate_method="channiwala_parikh_2002")
    out = client.post("/api/v1/pyrolysis/simulate", json=body(feed_id)).json()
    assert out["feed_heating_value_method"] == "channiwala_parikh_2002"
    assert out["energy"]["total_kw"]["provenance"] == "estimated_correlation"


def test_final_temperature_above_the_verified_range_is_refused(client):
    b = body(feed_run(client), programme={"t0_c": 25, "tf_c": 500, "heating_rate_k_min": 10, "hold_min": 10})
    loc, msg = error_loc(client, b)
    assert loc == ["body", "programme", "tf_c"] and "450" in msg


def test_unknown_feed_run_is_a_field_error(client):
    loc, _ = error_loc(client, body("00000000-0000-0000-0000-000000000000"))
    assert loc == ["body", "feed_run_id"]


def test_as_received_rate_without_moisture_is_a_field_error(client):
    feed_id = feed_run(client, moisture_ar=None)
    loc, _ = error_loc(client, body(feed_id))
    assert loc == ["body", "feed_rate_basis"]
    ok = client.post("/api/v1/pyrolysis/simulate", json=body(feed_id, feed_rate_basis="db"))
    assert ok.status_code == 200


def test_gas_composition_must_close(client):
    b = body(feed_run(client), products={**PRODUCTS, "gas_composition_mol_pct": {"CO": 30, "CO2": 50}})
    loc, msg = error_loc(client, b)
    assert loc == ["body", "products", "gas_composition_mol_pct"] and "sums to 80.00" in msg


@pytest.mark.parametrize(
    "patch",
    [
        {"feed_rate_kg_h": 0},
        {"programme": {"tf_c": 375, "heating_rate_k_min": 0, "hold_min": 1}},
        {"products": {"gas_composition_mol_pct": {"O2": 100}}},
        {"unexpected": 1},
    ],
)
def test_schema_errors_are_422(client, patch):
    r = client.post("/api/v1/pyrolysis/simulate", json=body(feed_run(client), **patch))
    assert r.status_code == 422


def test_saved_run_is_reproducible_and_listed(client):
    feed_id = feed_run(client)
    r = client.post("/api/v1/runs/pyrolysis", json=body(feed_id))
    assert r.status_code == 201, r.text
    run = r.json()
    assert run["kind"] == "pyrolysis" and run["model_id"] == "pyrolysis.unit.isothermal_particle"
    assert run["inputs"]["feed_run_id"] == feed_id and run["inputs"]["programme"]["tf_c"] == 375
    assert run["outputs"]["feed_name"] == "Pyrolysis feed"
    assert client.get("/api/v1/overview").json()["runs_by_kind"]["pyrolysis"] == 1


def test_invalid_pyrolysis_run_saves_nothing(client):
    feed_id = feed_run(client)
    b = body(feed_id, programme={"t0_c": 25, "tf_c": 500, "heating_rate_k_min": 10, "hold_min": 10})
    assert client.post("/api/v1/runs/pyrolysis", json=b).status_code == 422
    assert client.get("/api/v1/overview").json()["runs_by_kind"].get("pyrolysis", 0) == 0
