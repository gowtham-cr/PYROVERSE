"""What-if states, sensitivity sweeps and G1 objectives of the Digital Twin (MSD docs/methodology/digital-twin.md
D-DT-9 … D-DT-11).

Product HHVs, heat capacities, gas compositions, the char analysis and the measured-style HHV are arbitrary test
inputs, not data. Constraint thresholds below are test values, not recommendations.
"""

import json
from pathlib import Path

import pytest
from tests.test_flowsheet import GASIFIER, PROGRAMME, body, feed_run
from tests.test_twin import save, twin

from app.db.models import SimulationRun
from pyroverse_opt.problems import ESTIMATED_HHV_LABEL, OXYGEN_LABEL, SCALES

SEEDS = Path(__file__).resolve().parents[2] / "data" / "seeds" / "feedstocks.json"


def what_if(client, b):
    r = client.post("/api/v1/twin/what-if", json=b)
    assert r.status_code == 200, r.text
    return r.json()


def same_state(a, b):
    """The computed parts of two twin states are identical."""
    assert [u["id"] for u in a["units"]] == [u["id"] for u in b["units"]]
    for ua, ub in zip(a["units"], b["units"], strict=True):
        assert ua["temperature_c"] == ub["temperature_c"] and ua["heat_kw"] == ub["heat_kw"]
        assert ua["metrics"] == ub["metrics"]
    assert a["streams"] == b["streams"]
    assert a["totals"] == b["totals"] and a["sankey_mass"] == b["sankey_mass"]
    assert a["sankey_energy"] == b["sankey_energy"] and a["timeline"] == b["timeline"]


def library_feed(client, record_id, **kw):
    rec = next(r for r in json.loads(SEEDS.read_text(encoding="utf-8"))["records"] if r["id"] == record_id)
    inputs = {k: v for k, v in rec["inputs"].items() if v is not None}
    r = client.post("/api/v1/runs/biomass", json={"name": rec["label"], "feedstock_id": rec["id"], **inputs, **kw})
    assert r.status_code == 201, r.text
    return r.json()["id"]


# ---- What-if state (D-DT-9) --------------------------------------------------------------------------------------


@pytest.mark.parametrize("route", ["A", "B", "C", "D"])
def test_what_if_of_a_saved_runs_request_reproduces_its_twin_and_stores_nothing(client, maker, route):
    t = twin(client, save(client, "/api/v1/runs/flowsheet", body(feed_run(client), route)))
    assert t["request"]["route"] == route and t["totals"]["mass_residual"] <= 1e-8
    with maker() as db:
        before = db.query(SimulationRun).count()
    w = what_if(client, t["request"])
    with maker() as db:
        assert db.query(SimulationRun).count() == before
    assert w["source"] == "what-if" and w["saved"] is False and "run_id" not in w and "reproduced" not in w
    assert w["checks_passed"] and "Unsaved what-if state" in w["assumptions"][0]
    same_state(t, w)


def test_gasification_and_pyrolysis_runs_map_to_their_route_requests(client):
    feed = feed_run(client)
    g = twin(client, save(client, "/api/v1/runs/gasification", {"name": "M4", "feed_run_id": feed, **GASIFIER}))
    assert g["request"]["route"] == "A" and g["request"]["gasifier"]["temperature_c"] == 800
    same_state(g, what_if(client, g["request"]))  # M4 without a feed rate: 1 kg/h dry, as the twin re-solves it
    b = {"name": "M2", "feed_run_id": feed, "programme": PROGRAMME, "feed_rate_kg_h": 50}
    p = twin(client, save(client, "/api/v1/runs/pyrolysis", b))
    assert p["request"]["route"] == "B" and p["request"]["programme"]["tf_c"] == 375
    same_state(p, what_if(client, p["request"]))


def test_what_if_changes_follow_the_models_and_invalid_inputs_are_refused(client):
    feed = feed_run(client)
    hot = what_if(client, body(feed, "A", gasifier={**GASIFIER, "temperature_c": 900}))
    assert hot["units"][0]["temperature_c"] == pytest.approx(900)
    solved = client.post("/api/v1/flowsheets/solve", json=body(feed, "A", gasifier={**GASIFIER, "temperature_c": 900}))
    assert hot["totals"]["heat_total_kw"] == solved.json()["heat_total_kw"]  # the same M3 solution
    r = client.post("/api/v1/twin/what-if", json=body(feed, "A", gasifier={**GASIFIER, "temperature_c": 5000}))
    assert r.status_code == 422 and r.json()["errors"][0]["loc"][-2:] == ["gasifier", "temperature_c"]


# ---- Sensitivity (D-DT-10) ---------------------------------------------------------------------------------------


def sweep(client, b, variable, values, status=200):
    r = client.post("/api/v1/twin/sensitivity", json={"request": b, "variable": variable, "values": values})
    assert r.status_code == status, r.text
    return r.json()


def test_each_sensitivity_point_is_the_m3_solution_at_that_value(client):
    feed = feed_run(client)
    s = sweep(client, body(feed, "A"), "gasifier.temperature_c", [700, 800, 900])
    assert s["base_value"] == 800 and s["unit"] == "°C" and [p["outcome"] for p in s["points"]] == ["ok"] * 3
    assert {o["unit_id"] for o in s["outputs"]} == {"R-301", None}
    for p in s["points"]:
        out = client.post(
            "/api/v1/flowsheets/solve", json=body(feed, "A", gasifier={**GASIFIER, "temperature_c": p["value"]})
        )
        g = next(u for u in out.json()["units"] if u["id"] == "R-301")
        assert p["outputs"]["R-301.temperature_c"] == pytest.approx(p["value"])
        assert p["outputs"]["R-301.gas_lhv_mj_nm3"] == g["summary"]["gas_lhv_mj_nm3"]
        assert p["outputs"]["R-301.h2_dry"] == pytest.approx(100 * g["summary"]["h2_dry"], rel=1e-15)
        assert p["outputs"]["plant.heat_total_kw"] == out.json()["heat_total_kw"] and p["checks_passed"]


def test_values_outside_the_model_range_are_refused_per_point(client):
    s = sweep(client, body(feed_run(client), "A"), "gasifier.temperature_c", [800, 5000])
    ok, refused = s["points"]
    assert ok["outcome"] == "ok" and refused["outcome"] == "refused" and refused["outputs"] == {}
    assert refused["detail"].startswith("gasifier.temperature_c")


def test_pyrolysis_sweep_and_route_d_split(client):
    feed = feed_run(client)
    s = sweep(client, body(feed, "B"), "programme.tf_c", [350, 375, 400])
    assert {o["unit_id"] for o in s["outputs"]} == {"R-201", None}
    base = twin(client, save(client, "/api/v1/runs/flowsheet", body(feed, "B")))
    r201 = {m["label"]: m["value"] for u in base["units"] if u["id"] == "R-201" for m in u["metrics"]}
    assert s["points"][1]["outputs"]["R-201.char_kg_h"] == r201["Char"]
    d = sweep(client, body(feed, "D"), "split_to_gasifier", [0.2, 0.6])
    assert all(p["outcome"] == "ok" for p in d["points"])
    assert {o["unit_id"] for o in d["outputs"]} == {"R-201", "R-301", None}


def test_sweep_requests_that_cannot_run_are_refused(client):
    feed = feed_run(client)
    for b, variable, values in [
        (body(feed, "B"), "gasifier.temperature_c", [700, 800]),  # no gasifier on route B
        (body(feed, "A"), "split_to_gasifier", [0.2, 0.4]),  # route D only
        (body(feed, "A", gasifier={**GASIFIER, "temperature_mode": "adiabatic"}), "gasifier.temperature_c", [7, 8]),
        (body(feed, "A"), "gasifier.steam_to_biomass", [0.2, 0.4]),  # air has no steam
    ]:
        assert sweep(client, b, variable, values, 422)["errors"][0]["field"] == "variable"
    assert sweep(client, body(feed, "A"), "gasifier.temperature_c", [800] * 26, 422)
    assert sweep(client, body(feed, "A"), "gasifier.temperature_c", [800], 422)


# ---- G1 objectives and constraints of one state (D-DT-11) --------------------------------------------------------


def objectives(client, b, constraints=None, status=200):
    payload = {"request": b} | ({"constraints": constraints} if constraints else {})
    r = client.post("/api/v1/twin/objectives", json=payload)
    assert r.status_code == status, r.text
    return r.json()


def test_g1_objectives_of_a_state_agree_with_the_twin(client):
    b = body(feed_run(client), "A")
    o = objectives(client, b)
    assert o["outcome"] == "ok" and o["cv"] == 0 and o["constraints"] == [] and o["within_default_bounds"]
    assert o["route_checks_passed"] and o["audit_passed"] and o["worst_agreement"][1] <= 1e-9
    cge, q_plus = o["objectives"]
    assert (cge["id"], cge["sense"], q_plus["id"], q_plus["sense"]) == ("O-G1", "max", "O-G4", "min")
    assert cge["provenance"] == "engineering_calculation"  # measured-style HHV test input
    t = what_if(client, b)
    metric = {m["label"]: m["value"] for m in t["units"][0]["metrics"]}
    assert 100 * cge["value"] == pytest.approx(metric["Cold gas efficiency (LHV)"], rel=1e-9)
    assert q_plus["value"] >= 0
    assert "No optimization search is run" in o["notes"][0]
    assert any("not among the robustness-scan feeds" in x for x in o["labels"])


def test_g1_constraints_use_the_fixed_scales(client):
    b = body(feed_run(client), "A")
    base = objectives(client, b)
    lhv = next(c for c in objectives(client, b, {"min_gas_lhv_mj_nm3": 0.1})["constraints"])["value"]
    o = objectives(client, b, {"min_gas_lhv_mj_nm3": lhv + 0.5, "min_carbon_conversion": 0.5})
    assert o["outcome"] == "infeasible" and o["cv"] == pytest.approx(0.5 / SCALES["C-G3"])
    c = {x["id"]: x for x in o["constraints"]}
    assert not c["C-G3"]["satisfied"] and c["C-G1"]["satisfied"] and c["C-G3"]["g"] == pytest.approx(0.5)
    assert [x["value"] for x in o["objectives"]] == [x["value"] for x in base["objectives"]]
    r = objectives(client, b, {"max_heat_mj_per_kg": -0.1}, 422)
    assert r["errors"][0]["loc"][-2:] == ["constraints", "max_heat_mj_per_kg"]


def test_g1_refuses_states_outside_the_study(client):
    feed = feed_run(client)
    for b, field in [
        (body(feed, "B"), "route"),
        (body(feed, "A", gasifier={"agent": "steam", "temperature_c": 800, "steam_to_biomass": 0.5}), "agent"),
        (body(feed, "A", gasifier={**GASIFIER, "temperature_mode": "adiabatic"}), "temperature_mode"),
        (body(feed, "A", gasifier={**GASIFIER, "pressure_kpa": 200}), "gasifier"),
    ]:
        assert objectives(client, b, status=422)["errors"][0]["field"] == field


def test_g1_labels_for_a_scanned_library_feed_with_estimated_hhv(client):
    no_hhv = library_feed(client, "sugarcane-bagasse-nunes-2021")
    r = objectives(client, body(no_hhv, "A"), status=422)
    assert r["errors"][0]["loc"] == ["body", "request", "feed_run_id"] and "needs a feed HHV" in r["detail"]
    feed = library_feed(client, "sugarcane-bagasse-nunes-2021", hhv_estimate_method="channiwala_parikh_2002")
    o = objectives(client, body(feed, "A", gasifier={**GASIFIER, "agent": "oxygen", "equivalence_ratio": 0.25}))
    assert ESTIMATED_HHV_LABEL in o["labels"] and OXYGEN_LABEL in o["labels"]
    assert not any("robustness-scan" in x for x in o["labels"])
    assert {x["provenance"] for x in o["objectives"]} == {"estimated_correlation"}
    o = objectives(client, body(feed, "A", gasifier={**GASIFIER, "temperature_c": 1250}))
    assert not o["within_default_bounds"]
