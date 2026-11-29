"""API integration of the M4 equilibrium gasifier (MSD docs/methodology/gasification-equilibrium.md)."""

import pytest

FEED = {  # Nunes et al. (2021) bagasse library values with the opt-in HHV estimate
    "name": "Gasification feed",
    "proximate_basis": "db",
    "moisture_ar": 3.31,
    "volatile_matter": 82.25,
    "fixed_carbon": 16.38,
    "ash": 1.36,
    "ultimate_basis": "db",
    "carbon": 47.30,
    "hydrogen": 6.56,
    "nitrogen": 0.601,
    "hhv_estimate_method": "channiwala_parikh_2002",
}


def feed_run(client, **overrides):
    r = client.post("/api/v1/runs/biomass", json={**FEED, **overrides})
    assert r.status_code == 201, r.text
    return r.json()["id"]


def body(feed_id, **kw):
    b = {
        "name": "Gasification test",
        "feed_run_id": feed_id,
        "agent": "air",
        "temperature_c": 800,
        "equivalence_ratio": 0.3,
        "feed_rate_kg_h": 10,
    }
    b.update(kw)
    return b


def error(client, b):
    r = client.post("/api/v1/gasification/simulate", json=b)
    assert r.status_code == 422, r.text
    p = r.json()
    assert p["request_id"]
    return p["errors"][0]["loc"][-1], p["errors"][0]["message"]


def test_air_gasification_returns_composition_metrics_and_balances(client):
    r = client.post("/api/v1/gasification/simulate", json=body(feed_run(client)))
    assert r.status_code == 200, r.text
    out = r.json()
    dry = out["composition_dry"]
    assert sum(q["value"] for q in dry.values()) == pytest.approx(1.0, abs=1e-9)
    assert set(dry) >= {"H2", "CO", "CO2", "CH4", "N2"} and dry["H2"]["unit"] == "mol/mol"
    assert out["gas_lhv_mj_nm3"]["value"] > 0 and out["gas_yield_dry_nm3_per_kg"]["value"] > 0
    assert out["carbon_conversion"]["value"] == pytest.approx(1.0, abs=1e-9)
    assert out["cold_gas_efficiency_lhv"]["provenance"] == "estimated_correlation"  # the feed HHV is an estimate
    assert abs(out["balance"]["mass_residual_kg_per_kg"]) < 1e-8
    assert out["balance"]["element_residual"] < 1e-9 and out["balance"]["post_check_kj"] < 1e-6
    assert out["temperature_limits_c"] == [600.0, 1200.0]
    assert len(out["sweep"]["temperature_c"]) == len(out["sweep"]["H2"]) > 10
    assert out["flows"]["dry_gas_nm3_h"]["unit"] == "Nm3/h"


def test_adiabatic_mode_returns_the_temperature_with_zero_heat_duty(client):
    out = client.post(
        "/api/v1/gasification/simulate", json=body(feed_run(client), temperature_mode="adiabatic", temperature_c=None)
    ).json()
    assert 600 <= out["temperature_c"]["value"] <= 1200
    assert out["heat_duty_mj_per_kg"]["value"] == pytest.approx(0.0, abs=1e-6)


def test_steam_gasification_needs_heat(client):
    b = body(feed_run(client), agent="steam", equivalence_ratio=None, steam_to_biomass=0.5)
    out = client.post("/api/v1/gasification/simulate", json=b).json()
    assert out["heat_duty_mj_per_kg"]["value"] > 0
    assert out["composition_dry"]["H2"]["value"] > out["composition_dry"]["CO2"]["value"]


def test_without_feed_hhv_the_energy_results_are_listed_as_missing(client):
    feed_id = feed_run(client, hhv_estimate_method="none")
    out = client.post("/api/v1/gasification/simulate", json=body(feed_id)).json()
    assert out["heat_duty_mj_per_kg"] is None and out["cold_gas_efficiency_lhv"] is None
    assert out["missing"] and out["feed_heating_value_method"] is None


@pytest.mark.parametrize(
    ("patch", "field"),
    [
        ({"temperature_c": 1250}, "temperature_c"),
        ({"temperature_c": 550}, "temperature_c"),
        ({"equivalence_ratio": 1.2}, "equivalence_ratio"),
        ({"agent": "steam", "equivalence_ratio": None}, "steam_to_biomass"),
        ({"feed_run_id": "00000000-0000-0000-0000-000000000000"}, "feed_run_id"),
    ],
)
def test_invalid_inputs_are_field_errors(client, patch, field):
    loc, _ = error(client, body(feed_run(client), **patch))
    assert loc == field


def test_temperature_error_names_the_verified_range(client):
    _, msg = error(client, body(feed_run(client), temperature_c=1300))
    assert "600" in msg and "1200" in msg and "JANAF" in msg


def test_adiabatic_without_solution_is_refused(client):
    b = body(
        feed_run(client), agent="steam", equivalence_ratio=None, steam_to_biomass=0.5, temperature_mode="adiabatic"
    )
    loc, msg = error(client, b)
    assert loc == "temperature_mode" and "no adiabatic solution" in msg


def test_schema_rejects_unknown_fields_and_agents(client):
    feed_id = feed_run(client)
    assert client.post("/api/v1/gasification/simulate", json=body(feed_id, agent="plasma")).status_code == 422
    assert client.post("/api/v1/gasification/simulate", json=body(feed_id, extra=1)).status_code == 422


def test_saved_run_is_stored_and_counted(client):
    feed_id = feed_run(client)
    r = client.post("/api/v1/runs/gasification", json=body(feed_id))
    assert r.status_code == 201, r.text
    run = r.json()
    assert run["kind"] == "gasification" and run["model_id"] == "gasification.equilibrium.gibbs_0d"
    assert run["inputs"]["equivalence_ratio"] == 0.3 and run["outputs"]["feed_name"] == "Gasification feed"
    assert client.get("/api/v1/overview").json()["runs_by_kind"]["gasification"] == 1


def test_invalid_run_saves_nothing(client):
    feed_id = feed_run(client)
    assert client.post("/api/v1/runs/gasification", json=body(feed_id, temperature_c=1500)).status_code == 422
    assert client.get("/api/v1/overview").json()["runs_by_kind"].get("gasification", 0) == 0
