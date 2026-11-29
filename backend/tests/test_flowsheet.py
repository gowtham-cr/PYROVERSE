"""API integration of the M3 flowsheet (MSD docs/methodology/process-flowsheet.md).

Product HHVs, heat capacities and the char analysis are arbitrary test inputs, not data.
"""

import pytest

FEED = {  # Nunes et al. (2021) bagasse library values with a measured-style HHV test input
    "name": "Flowsheet feed",
    "proximate_basis": "db",
    "moisture_ar": 3.31,
    "volatile_matter": 82.25,
    "fixed_carbon": 16.38,
    "ash": 1.36,
    "ultimate_basis": "db",
    "carbon": 47.30,
    "hydrogen": 6.56,
    "nitrogen": 0.601,
    "hhv_measured_mj_kg": 19.0,
}
PROGRAMME = {"t0_c": 25, "tf_c": 375, "heating_rate_k_min": 10, "hold_min": 30}
PRODUCTS = {
    "gas_composition_mol_pct": {"CO": 40, "CO2": 50, "CH4": 6, "H2": 4},
    "char_hhv_mj_kg": 29,
    "tar_hhv_mj_kg": 17,
    "solid_cp_kj_kg_k": 1.2,
    "tar_enthalpy_rise_mj_kg": 0.9,
}
GASIFIER = {"agent": "air", "temperature_c": 800, "equivalence_ratio": 0.3}
CHAR = {"carbon": 80, "hydrogen": 3, "nitrogen": 0.3, "hhv_mj_kg": 29}


def feed_run(client):
    r = client.post("/api/v1/runs/biomass", json=FEED)
    assert r.status_code == 201, r.text
    return r.json()["id"]


def body(feed_id, route, **kw):
    b = {"name": f"Route {route}", "feed_run_id": feed_id, "route": route, "feed_rate_kg_h": 100}
    if route in ("B", "C", "D"):
        b |= {"programme": PROGRAMME, "products": PRODUCTS}
    if route in ("A", "C", "D"):
        b["gasifier"] = GASIFIER
    if route == "C":
        b["char"] = CHAR
    if route == "D":
        b["split_to_gasifier"] = 0.4
    return {**b, **kw}


def solve(client, b):
    r = client.post("/api/v1/flowsheets/solve", json=b)
    assert r.status_code == 200, r.text
    return r.json()


@pytest.mark.parametrize("route", ["A", "B", "C", "D"])
def test_every_route_solves_with_closed_balances(client, route):
    out = solve(client, body(feed_run(client), route))
    assert out["checks_passed"] is True
    assert out["mass_residual"] <= 1e-8
    assert out["energy_residual"] is not None and out["energy_residual"] <= 1e-6
    assert out["sankey_energy"] is not None and out["sankey_mass"]["links"]
    for u in out["units"]:
        assert u["mass_residual"] <= 1e-8


def test_route_a_streams_and_units(client):
    out = solve(client, body(feed_run(client), "A"))
    ids = {s["id"] for s in out["streams"]}
    assert {"S1", "S2-agent", "S2-syngas", "S2-residue"} <= ids
    gas = next(u for u in out["units"] if u["id"] == "R-301")
    assert gas["model"] == "gasification.equilibrium.gibbs_0d" and 0 < gas["summary"]["h2_dry"] < 1
    assert out["tolerances"] == {"mass_relative": 1e-8, "energy_relative_to_feed": 1e-6}


def test_route_b_without_product_data_reports_missing_energy(client):
    out = solve(client, body(feed_run(client), "B", products={}))
    assert out["energy_residual"] is None and out["sankey_energy"] is None
    assert any("gas composition" in m for m in out["energy_missing"])


def test_route_c_without_char_data_is_refused(client):
    b = body(feed_run(client), "C")
    del b["char"]
    r = client.post("/api/v1/flowsheets/solve", json=b)
    assert r.status_code == 422
    err = r.json()["errors"][0]
    assert err["loc"] == ["body", "char"] and "D-FS-1" in err["message"]


@pytest.mark.parametrize(
    ("patch", "loc"),
    [
        ({"gasifier": {**GASIFIER, "temperature_c": 1300}}, ["body", "gasifier", "temperature_c"]),
        ({"programme": {**PROGRAMME, "tf_c": 500}}, ["body", "programme", "tf_c"]),
        ({"split_to_gasifier": None}, ["body", "split_to_gasifier"]),
        ({"feed_run_id": "00000000-0000-0000-0000-000000000000"}, ["body", "feed_run_id"]),
    ],
)
def test_unit_errors_point_to_the_nested_field(client, patch, loc):
    route = "D"
    r = client.post("/api/v1/flowsheets/solve", json=body(feed_run(client), route, **patch))
    assert r.status_code == 422, r.text
    problem = r.json()
    assert problem["errors"][0]["loc"] == loc and problem["request_id"]


def test_saved_run_is_stored_and_counted(client):
    r = client.post("/api/v1/runs/flowsheet", json=body(feed_run(client), "C"))
    assert r.status_code == 201, r.text
    run = r.json()
    assert run["kind"] == "flowsheet" and run["model_id"] == "flowsheet.sequential_modular"
    assert run["inputs"]["route"] == "C" and run["outputs"]["checks_passed"] is True
    assert client.get("/api/v1/overview").json()["runs_by_kind"]["flowsheet"] == 1


def test_invalid_run_saves_nothing(client):
    b = body(feed_run(client), "A", gasifier={**GASIFIER, "temperature_c": 1500})
    assert client.post("/api/v1/runs/flowsheet", json=b).status_code == 422
    assert client.get("/api/v1/overview").json()["runs_by_kind"].get("flowsheet", 0) == 0
