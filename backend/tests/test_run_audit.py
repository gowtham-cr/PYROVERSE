"""Read-only reproduction check of every stored run (app/services/run_audit.py, scripts/audit_runs.py).

Composition values, product data and operating inputs are arbitrary test inputs, not data.
"""

import uuid

from sqlalchemy import select
from tests.test_biomass_runs import SAMPLE
from tests.test_calc import save
from tests.test_flowsheet import GASIFIER, body, feed_run

from app.db.models import SimulationRun
from app.services.run_audit import check_all


def stored(maker) -> dict[str, str]:
    with maker() as db:
        return {str(r.id): repr((r.name, r.inputs, r.outputs)) for r in db.scalars(select(SimulationRun))}


def by_id(maker) -> dict[str, object]:
    with maker() as db:
        return {c.run_id: c for c in check_all(db, page=2)}


def test_every_kind_of_stored_run_reproduces_and_nothing_is_written(client, maker):
    bio = save(client, "/api/v1/runs/biomass", {**SAMPLE, "hhv_estimate_method": "channiwala_parikh_2002"})
    feed = feed_run(client)
    gas = save(
        client, "/api/v1/runs/gasification", {"name": "M4 run", "feed_run_id": feed, **GASIFIER, "feed_rate_kg_h": 100}
    )
    flows = [save(client, "/api/v1/runs/flowsheet", body(feed_run(client), route)) for route in "ABCD"]
    before = stored(maker)

    checks = by_id(maker)  # page=2: also exercises paging over more than one page
    assert set(checks) == set(before)
    assert all(c.status == "reproduced" for c in checks.values()), [
        c for c in checks.values() if c.status != "reproduced"
    ]
    assert "stored values reproduced" in checks[bio].detail
    assert "key outputs reproduced; balances closed" in checks[gas].detail
    assert all(checks[f].kind == "flowsheet" for f in flows)
    assert stored(maker) == before


def test_a_run_whose_stored_outputs_no_longer_reproduce_is_reported_not_changed(client, maker):
    bio = save(client, "/api/v1/runs/biomass", SAMPLE)
    gas = save(client, "/api/v1/runs/gasification", {"name": "M4 run", "feed_run_id": feed_run(client), **GASIFIER})
    # Simulate results stored by an older version of the code (test database only).
    with maker() as db:
        b = db.get(SimulationRun, uuid.UUID(bio))
        b.outputs = {
            **b.outputs,
            "proximate": {
                **b.outputs["proximate"],
                "db": {**b.outputs["proximate"]["db"], "ash": {**b.outputs["proximate"]["db"]["ash"], "value": 11.0}},
            },
        }
        g = db.get(SimulationRun, uuid.UUID(gas))
        g.outputs = {
            **g.outputs,
            "gas_lhv_mj_nm3": {**g.outputs["gas_lhv_mj_nm3"], "value": g.outputs["gas_lhv_mj_nm3"]["value"] * 1.01},
        }
        db.commit()
    before = stored(maker)

    checks = by_id(maker)
    assert checks[bio].status == "differs" and "proximate.db.ash" in checks[bio].detail
    assert checks[gas].status == "differs" and "dry gas LHV" in checks[gas].detail
    assert stored(maker) == before


def test_a_run_that_cannot_be_re_solved_is_an_error(client, maker):
    feed = feed_run(client)
    gas = save(client, "/api/v1/runs/gasification", {"name": "M4 run", "feed_run_id": feed, **GASIFIER})
    with maker() as db:  # test database only: the feed run is gone
        db.delete(db.get(SimulationRun, uuid.UUID(feed)))
        db.commit()
    checks = by_id(maker)
    assert checks[gas].status == "error"
    assert "feed characterization run no longer exists" in checks[gas].detail


def test_the_script_reports_every_run_and_fails_when_one_differs(client, maker, monkeypatch, tmp_path, capsys):
    import importlib.util
    from pathlib import Path

    spec = importlib.util.spec_from_file_location("audit_runs", Path(__file__).parents[1] / "scripts" / "audit_runs.py")
    script = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(script)
    monkeypatch.setattr(script, "get_engine", lambda: maker.kw["bind"])

    bio = save(client, "/api/v1/runs/biomass", SAMPLE)
    out = tmp_path / "audit.csv"
    assert script.main(["--csv", str(out)]) == 0
    assert "1 runs: 1 reproduced" in capsys.readouterr().out
    assert bio in out.read_text(encoding="utf-8")

    with maker() as db:  # test database only
        b = db.get(SimulationRun, uuid.UUID(bio))
        b.outputs = {
            **b.outputs,
            "atomic_ratios": {**b.outputs["atomic_ratios"], "H/C": {**b.outputs["atomic_ratios"]["H/C"], "value": 9.9}},
        }
        db.commit()
    assert script.main(["--kind", "biomass_characterization"]) == 1
    assert "1 runs: 1 differs" in capsys.readouterr().out
