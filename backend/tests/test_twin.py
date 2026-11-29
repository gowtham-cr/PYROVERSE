"""API integration of the Digital Twin v1 (M6; MSD docs/methodology/digital-twin.md).

Product HHVs, heat capacities, gas compositions and the char analysis are arbitrary test inputs, not data.
"""

import pytest
from tests.test_flowsheet import GASIFIER, PRODUCTS, PROGRAMME, body, feed_run


def save(client, path, b):
    r = client.post(path, json=b)
    assert r.status_code == 201, r.text
    return r.json()["id"]


def twin(client, run_id):
    r = client.get(f"/api/v1/twin/{run_id}")
    assert r.status_code == 200, r.text
    return r.json()


@pytest.mark.parametrize("route", ["A", "B", "C", "D"])
def test_flowsheet_twin_has_the_route_units_streams_and_closure(client, route):
    run_id = save(client, "/api/v1/runs/flowsheet", body(feed_run(client), route))
    t = twin(client, run_id)
    assert t["route"] == route and t["reproduced"] and t["checks_passed"]
    expected = {"A": {"R-301"}, "B": {"R-201", "S-202"}, "C": {"R-201", "S-202", "C-205", "R-301"}}
    expected["D"] = {"M-102", "R-301", "R-201", "S-202"}
    assert {u["id"] for u in t["units"]} == expected[route]
    for u in t["units"]:
        assert u["passed"] and u["representation"].startswith("conceptual")
        # 0-D units are drawn at their outlet temperature, which every v1 unit has
        outs = {s["temperature_c"] for s in t["streams"] if s["id"] in u["outlets"]}
        assert u["temperature_c"] == pytest.approx(outs.pop())
    ids = {s["id"] for s in t["streams"]}
    assert all(i in ids for u in t["units"] for i in u["inlets"] + u["outlets"])
    assert t["temperature_scale_c"] == [25.0, 1200.0]


def test_pyrolyzer_timeline_is_the_m2_solution_and_matches_the_flowsheet(client):
    run_id = save(client, "/api/v1/runs/flowsheet", body(feed_run(client), "D"))
    t = twin(client, run_id)
    tl = t["timeline"]
    assert tl["unit_id"] == "R-201" and tl["consistent"]
    assert len(tl["t_min"]) == len(tl["temperature_c"]) == len(tl["fractions"]["wood"]) > 100
    assert tl["temperature_c"][0] == pytest.approx(PROGRAMME["t0_c"]) and tl["temperature_c"][-1] == pytest.approx(375)
    end = PROGRAMME["hold_min"] + (PROGRAMME["tf_c"] - PROGRAMME["t0_c"]) / PROGRAMME["heating_rate_k_min"]
    assert tl["t_min"][-1] == pytest.approx(end)
    for i in (0, len(tl["t_min"]) // 2, -1):
        assert sum(tl["fractions"][k][i] for k in ("wood", "gas", "tar", "char")) == pytest.approx(1, abs=1e-9)


def test_gasifier_only_twin_has_no_timeline_and_reports_why(client):
    b = {"name": "M4 run", "feed_run_id": feed_run(client), **GASIFIER, "feed_rate_kg_h": 100}
    t = twin(client, save(client, "/api/v1/runs/gasification", b))
    assert t["run_kind"] == "gasification" and t["route"] == "A" and t["timeline"] is None
    assert "time-independent" in t["timeline_note"]
    g = t["units"][0]
    labels = {m["label"] for m in g["metrics"]}
    assert {"Equilibrium temperature", "H₂ (dry)", "Dry gas LHV", "Cold gas efficiency (LHV)"} <= labels
    assert g["temperature_c"] == pytest.approx(800)


def test_pyrolysis_run_twin(client):
    b = {"name": "M2 run", "feed_run_id": feed_run(client), "programme": PROGRAMME, "feed_rate_kg_h": 50}
    t = twin(client, save(client, "/api/v1/runs/pyrolysis", {**b, "products": PRODUCTS}))
    assert t["run_kind"] == "pyrolysis" and t["route"] == "B" and t["timeline"]["consistent"] and t["reproduced"]


def test_representation_rules_are_stated(client):
    t = twin(client, save(client, "/api/v1/runs/flowsheet", body(feed_run(client), "A")))
    badges = " ".join(r["badge"] for r in t["representation"])
    assert "not to scale" in badges and "Particle density" in badges and "not simulated" in badges


def test_unknown_and_characterization_runs_are_refused(client):
    feed = feed_run(client)
    r = client.get(f"/api/v1/twin/{feed}")
    assert r.status_code == 422 and r.json()["errors"][0]["field"] == "run_id"
    r = client.get("/api/v1/twin/00000000-0000-0000-0000-000000000000")
    assert r.status_code == 422
