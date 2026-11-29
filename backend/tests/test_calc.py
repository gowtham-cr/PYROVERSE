"""API integration of the engineering calculation engine (M5; MSD docs/methodology/engineering-calculation-engine.md).

Product HHVs, heat capacities, gas compositions and the char analysis are arbitrary test inputs, not data.
"""

import pytest
from tests.test_flowsheet import GASIFIER, PRODUCTS, PROGRAMME, body, feed_run


def save(client, path, b):
    r = client.post(path, json=b)
    assert r.status_code == 201, r.text
    return r.json()["id"]


def audit(client, run_id):
    r = client.post("/api/v1/calc/audit", json={"run_id": run_id})
    assert r.status_code == 200, r.text
    return r.json()


@pytest.mark.parametrize("route", ["A", "B", "C", "D"])
def test_flowsheet_runs_are_audited_and_reproduced(client, route):
    run_id = save(client, "/api/v1/runs/flowsheet", body(feed_run(client), route))
    a = audit(client, run_id)
    assert a["run_kind"] == "flowsheet" and a["route"] == route
    assert a["reproduced"] and all(r["passed"] for r in a["reproduction"])
    assert a["checks_passed"] and a["consistent"]
    assert all(s["cross_check_agrees"] for s in a["streams"])
    assert a["overall"]["mass_residual"] <= a["tolerances"]["mass_relative"]


def test_gasification_run_is_audited_as_route_a_with_per_element_balances(client):
    feed = feed_run(client)
    b = {"name": "M4 run", "feed_run_id": feed, **GASIFIER, "feed_rate_kg_h": 100}
    a = audit(client, save(client, "/api/v1/runs/gasification", b))
    assert a["run_kind"] == "gasification" and a["route"] == "A" and a["reproduced"]
    g = next(u for u in a["units"] if u["id"] == "R-301")
    assert {r["element"] for r in g["elements"]} == {"C", "H", "O", "N", "S", "ash"}
    assert g["passed"] and g["element_residual"] <= 1e-8
    syn = next(s for s in a["streams"] if s["id"] == "S2-syngas")
    assert syn["gas"]["dew_point_c"] > 0 and syn["operable"]
    names = {r["quantity"] for r in a["reproduction"]}
    assert "dry gas LHV (MJ/Nm³)" in names and "gasifier heat duty (MJ/kg dry fuel)" in names


def test_gasification_run_without_feed_rate_is_audited_per_kg(client):
    b = {"name": "M4 per kg", "feed_run_id": feed_run(client), **GASIFIER}
    a = audit(client, save(client, "/api/v1/runs/gasification", b))
    assert a["reproduced"] and a["checks_passed"] and "per 1 kg/h of dry fuel" in a["basis_note"]


def test_pyrolysis_run_reports_tar_and_char_by_difference(client):
    b = {"name": "M2 run", "feed_run_id": feed_run(client), "programme": PROGRAMME, "feed_rate_kg_h": 50}
    a = audit(client, save(client, "/api/v1/runs/pyrolysis", {**b, "products": PRODUCTS}))
    assert a["run_kind"] == "pyrolysis" and a["reproduced"] and a["checks_passed"]
    pyro = next(u for u in a["units"] if u["id"] == "R-201")
    assert pyro["elements"] is None and set(pyro["implied"]["components"]) == {"char", "tar"}
    assert pyro["energy_residual"] <= 1e-6


def test_missing_product_data_are_listed_not_estimated(client):
    b = {"name": "M2 run", "feed_run_id": feed_run(client), "programme": PROGRAMME, "feed_rate_kg_h": 50}
    a = audit(client, save(client, "/api/v1/runs/pyrolysis", b))
    pyro = next(u for u in a["units"] if u["id"] == "R-201")
    assert pyro["energy_residual"] is None and "heating value (HHV) not available" in pyro["energy_note"]
    assert any("tar" in n for n in a["notes"]["missing"])


def test_biomass_and_unknown_runs_are_refused_at_the_field(client):
    feed = feed_run(client)
    r = client.post("/api/v1/calc/audit", json={"run_id": feed})
    assert r.status_code == 422 and r.json()["errors"][0]["field"] == "run_id"
    r = client.post("/api/v1/calc/audit", json={"run_id": "00000000-0000-0000-0000-000000000000"})
    assert r.status_code == 422


def test_mixing_and_cooling_streams_of_saved_runs(client):
    feed = feed_run(client)
    a_id = save(client, "/api/v1/runs/flowsheet", body(feed, "A"))
    d_id = save(client, "/api/v1/runs/flowsheet", body(feed, "D"))
    sources = [{"run_id": a_id, "stream_id": "S2-syngas"}, {"run_id": d_id, "stream_id": "S2-syngas"}]
    r = client.post("/api/v1/calc/operations", json={"operation": "mix", "sources": sources})
    assert r.status_code == 200, r.text
    m = r.json()
    assert m["operation"] == "mix_adiabatic" and m["heat_kw"] == 0 and m["checks_passed"]
    assert m["outlet"]["temperature_c"] == pytest.approx(800, abs=1e-6)  # same gas, same temperature
    assert m["outlet"]["mass_kg_h"] == pytest.approx(sum(i["mass_kg_h"] for i in m["inlets"]), rel=1e-12)
    r = client.post(
        "/api/v1/calc/operations",
        json={"operation": "heat", "sources": sources[:1], "outlet_temperature_c": 200},
    )
    assert r.status_code == 200, r.text
    assert r.json()["heat_kw"] < 0 and r.json()["balance"]["energy_residual"] <= 1e-12


def test_operations_refuse_at_the_field(client):
    feed = feed_run(client)
    b_id = save(client, "/api/v1/runs/flowsheet", body(feed, "B"))
    a_id = save(client, "/api/v1/runs/flowsheet", body(feed, "A"))
    cases = [
        (
            {"operation": "heat", "sources": [{"run_id": b_id, "stream_id": "S5"}], "outlet_temperature_c": 300},
            "sources",
        ),
        (
            {"operation": "heat", "sources": [{"run_id": a_id, "stream_id": "S2-syngas"}], "outlet_temperature_c": 20},
            "temperature_c",
        ),
        ({"operation": "heat", "sources": [{"run_id": a_id, "stream_id": "S2-syngas"}]}, "outlet_temperature_c"),
        ({"operation": "mix", "sources": [{"run_id": a_id, "stream_id": "S2-syngas"}] * 2}, "sources"),
        (
            {
                "operation": "mix",
                "sources": [{"run_id": a_id, "stream_id": "nope"}, {"run_id": a_id, "stream_id": "S1"}],
            },
            "sources",
        ),
    ]
    for b, field in cases:
        r = client.post("/api/v1/calc/operations", json=b)
        assert r.status_code == 422, (b, r.text)
        assert r.json()["errors"][0]["field"] == field, (b, r.json())
