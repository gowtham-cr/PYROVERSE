"""Backend & API tests for M8 multi-objective optimization (MSD docs/methodology/optimization.md §16 items 10–11)."""

from __future__ import annotations

import uuid
from datetime import UTC, datetime, timedelta

import pytest
from tests.test_flowsheet import FEED, feed_run

from app.core.config import Settings
from app.db.models import Job, OptimizationStudy
from app.services import optimize as opt_svc


def _estimated_feed_run(client) -> str:
    sample = {
        **FEED,
        "name": "Bagasse estimated HHV",
        "hhv_measured_mj_kg": None,
        "hhv_source": None,
        "hhv_estimate_method": "channiwala_parikh_2002",
    }
    r = client.post("/api/v1/runs/biomass", json=sample)
    assert r.status_code == 201, r.text
    return r.json()["id"]


def _no_hhv_feed_run(client) -> str:
    sample = {
        **FEED,
        "name": "Bagasse no HHV",
        "hhv_measured_mj_kg": None,
        "hhv_source": None,
        "hhv_estimate_method": "none",
    }
    r = client.post("/api/v1/runs/biomass", json=sample)
    assert r.status_code == 201, r.text
    return r.json()["id"]


def _small_study_body(feed_id: str, **overrides) -> dict:
    body = {
        "name": "G1 small study",
        "study_type": "G1",
        "feed_run_id": feed_id,
        "agent": "air",
        "bounds": {"temperature_c": [650.0, 1100.0], "equivalence_ratio": [0.15, 0.45]},
        "constraints": {},
        "algorithm": {"pop_size": 12, "n_gen": 2, "seed": 7, "repeats": 1, "grid_check_side": 4},
    }
    body.update(overrides)
    return body


def test_catalog_lists_g1_enabled_g2_p1_disabled_and_defaults(client):
    r = client.get("/api/v1/optimize/catalog")
    assert r.status_code == 200, r.text
    c = r.json()
    types = {t["id"]: t["status"] for t in c["study_types"]}
    assert types == {"G1": "enabled", "G2": "not_enabled", "P1": "not_enabled"}
    agents = {a["id"]: a["status"] for a in c["agents"]}
    assert agents["air"] == "enabled" and agents["oxygen"] == "enabled"
    assert agents["steam"] == "not_enabled" and agents["air_steam"] == "not_enabled"
    assert [o["id"] for o in c["objectives"]] == ["O-G1", "O-G4"]
    assert all(x["default"] is None for x in c["constraints"])
    assert c["algorithm"]["pymoo_version"].startswith("0.6.")
    assert c["algorithm"]["limits"]["pop_size"] == [12, 200]
    assert c["algorithm"]["limits"]["max_evaluations"] == 10_000


def test_invalid_study_requests_return_422_with_dotted_fields(client):
    fid = feed_run(client)
    no_hhv = _no_hhv_feed_run(client)

    # Feed without HHV refused
    r = client.post("/api/v1/optimize/studies", json=_small_study_body(no_hhv))
    assert r.status_code == 422 and r.json()["errors"][0]["field"] == "feed_run_id"

    # Unknown feed refused
    r = client.post("/api/v1/optimize/studies", json=_small_study_body(str(uuid.uuid4())))
    assert r.status_code == 422 and r.json()["errors"][0]["field"] == "feed_run_id"

    # Q_max < 0 refused while Q+ is an objective (§5, approved 2026-12-04)
    r = client.post(
        "/api/v1/optimize/studies",
        json=_small_study_body(fid, constraints={"max_heat_mj_per_kg": -0.5}),
    )
    assert r.status_code == 422 and r.json()["errors"][0]["field"] == "constraints.max_heat_mj_per_kg"

    # Bounds outside scanned default box refused
    r = client.post(
        "/api/v1/optimize/studies",
        json=_small_study_body(fid, bounds={"temperature_c": [500.0, 1000.0], "equivalence_ratio": [0.1, 0.5]}),
    )
    assert r.status_code == 422 and r.json()["errors"][0]["field"] == "bounds.temperature_c"

    # Evaluation ceiling enforced
    r = client.post(
        "/api/v1/optimize/studies",
        json=_small_study_body(fid, algorithm={"pop_size": 200, "n_gen": 60, "seed": 1, "repeats": 1}),
    )
    assert r.status_code == 422

    # Reduced job_timeout_s derives tighter study budget (§16 item 10)
    assert opt_svc.derive_time_budget(500.0, 300.0) == 200.0
    small_settings = Settings(job_timeout_s=500)
    assert small_settings.job_timeout_s == 500


def test_queue_outage_marks_both_study_and_job_failed_and_returns_503(client, maker):
    from app.api.v1.jobs import get_enqueuer

    fid = feed_run(client)

    def broken(_):
        raise ConnectionError("redis down")

    client.app.dependency_overrides[get_enqueuer] = lambda: broken
    r = client.post("/api/v1/optimize/studies", json=_small_study_body(fid))
    assert r.status_code == 503
    with maker() as db:
        study = db.query(OptimizationStudy).one()
        job = db.query(Job).one()
        assert study.status == "failed" and study.error["type"] == "QueueUnavailable"
        assert job.status == "failed" and job.error["type"] == "QueueUnavailable"


def test_end_to_end_study_verify_save_candidate_as_run_and_audit(client, run_enqueued):
    # Test with estimated HHV to verify PD-5 Rule 2 labelling throughout (§16 item 11).
    fid = _estimated_feed_run(client)
    create = client.post("/api/v1/optimize/studies", json=_small_study_body(fid))
    assert create.status_code == 202, create.text
    created = create.json()
    study_id = created["study"]["id"]
    job_id = created["job_id"]
    assert created["study"]["status"] == "queued"
    assert created["study"]["hhv_provenance"] == "estimated_correlation"
    assert any("estimated feed HHV" in lbl for lbl in created["study"]["config"]["labels"])

    # Direct POST /api/v1/jobs for an already-queued study belonging to another job is refused by the guard (R-16).
    rogue = client.post("/api/v1/jobs", json={"kind": "optimization_study", "params": {"study_id": study_id}})
    assert rogue.status_code == 202
    rogue_id = rogue.json()["id"]

    # Run both jobs: first is the legitimate study job, second is the rogue duplicate which the guard refuses!
    run_enqueued()

    legit_job = client.get(f"/api/v1/jobs/{job_id}").json()
    assert legit_job["status"] == "succeeded"
    assert legit_job["result"]["study_status"] == "completed"
    rogue_job = client.get(f"/api/v1/jobs/{rogue_id}").json()
    assert rogue_job["status"] == "failed"

    study = client.get(f"/api/v1/optimize/studies/{study_id}").json()
    assert study["status"] == "completed"
    assert study["n_evaluations"] == 24
    assert study["n_feasible"] == 24
    assert study["n_failed"] == 0
    assert study["hypervolume_history"]["feasible"] is True
    assert len(study["hypervolume_history"]["history"]) == 2
    assert study["summary"]["verified_count"] >= 1
    assert study["summary"]["grid_check"]["points_evaluated"] == 16

    # Check listed studies
    listed = client.get("/api/v1/optimize/studies").json()
    assert any(s["id"] == study_id for s in listed)

    # Check verified front candidates and Rule 2 provenance labels
    front = client.get(f"/api/v1/optimize/studies/{study_id}/candidates?on_front=true&verified=true").json()
    assert front["total"] == study["summary"]["verified_count"]
    cand = front["items"][0]
    assert cand["verified"] is True and cand["on_front"] is True
    assert cand["objectives"]["cge"]["provenance"] == "estimated_correlation"
    assert cand["objectives"]["q_plus"]["provenance"] == "estimated_correlation"
    assert cand["reported"]["gas_lhv_mj_nm3"]["provenance"] == "engineering_calculation"

    # Save verified candidate as a normal gasification run (D-OP-18)
    saved = client.post(
        f"/api/v1/optimize/studies/{study_id}/candidates/{cand['id']}/run",
        json={"name": "Saved M8 Pareto candidate"},
    )
    assert saved.status_code == 201, saved.text
    run_out = saved.json()
    assert run_out["kind"] == "gasification"
    assert run_out["outputs"]["cold_gas_efficiency_lhv"]["provenance"] == "estimated_correlation"
    assert run_out["outputs"]["cold_gas_efficiency_lhv"]["value"] == pytest.approx(
        cand["objectives"]["cge"]["value"], rel=1e-9
    )

    # Idempotent repeat call returns the same run ID
    again = client.post(f"/api/v1/optimize/studies/{study_id}/candidates/{cand['id']}/run")
    assert again.status_code == 201 and again.json()["id"] == run_out["id"]

    # Saved run works cleanly in M5 Balance Audit and M6 Digital Twin!
    audit = client.post("/api/v1/calc/audit", json={"run_id": run_out["id"]})
    assert audit.status_code == 200 and audit.json()["reproduced"] is True and audit.json()["checks_passed"] is True
    twin = client.get(f"/api/v1/twin/{run_out['id']}")
    assert twin.status_code == 200 and twin.json()["reproduced"] is True

    # Non-front / unverified candidate cannot be saved as a run
    non_front = client.get(f"/api/v1/optimize/studies/{study_id}/candidates?on_front=false&limit=1").json()["items"]
    if non_front:
        refused = client.post(f"/api/v1/optimize/studies/{study_id}/candidates/{non_front[0]['id']}/run")
        assert refused.status_code == 422


def test_measured_hhv_study_has_no_estimated_label(client, run_enqueued):
    fid = feed_run(client)  # measured HHV 20.5 MJ/kg
    created = client.post(
        "/api/v1/optimize/studies",
        json=_small_study_body(
            fid, agent="oxygen", algorithm={"pop_size": 12, "n_gen": 1, "seed": 2, "repeats": 1, "grid_check_side": 0}
        ),
    ).json()
    assert created["study"]["hhv_provenance"] == "measured"
    labels = created["study"]["config"]["labels"]
    assert not any("estimated feed HHV" in lbl for lbl in labels)
    assert any("energy to produce the oxygen is not counted" in lbl for lbl in labels)
    run_enqueued()
    front = client.get(f"/api/v1/optimize/studies/{created['study']['id']}/candidates?on_front=true").json()["items"]
    assert front[0]["objectives"]["cge"]["provenance"] == "engineering_calculation"


def test_queued_cancellation_timeout_exception_and_stale_reconciliation(client, maker, run_enqueued, monkeypatch):
    fid = feed_run(client)

    # 1. Cancel while queued -> job succeeds with study_status='cancelled', study becomes 'cancelled' (§14.6, §14.8)
    c1 = client.post("/api/v1/optimize/studies", json=_small_study_body(fid)).json()
    sid1, jid1 = c1["study"]["id"], c1["job_id"]
    can = client.post(f"/api/v1/optimize/studies/{sid1}/cancel")
    assert can.status_code == 200 and can.json()["cancel_requested"] is True
    run_enqueued()
    s1 = client.get(f"/api/v1/optimize/studies/{sid1}").json()
    j1 = client.get(f"/api/v1/jobs/{jid1}").json()
    assert s1["status"] == "cancelled" and j1["status"] == "succeeded" and j1["result"]["study_status"] == "cancelled"

    # 2. Simulated timeout/exception inside worker -> both study and job failed, archive kept (§14.5)
    c2 = client.post("/api/v1/optimize/studies", json=_small_study_body(fid)).json()
    sid2, jid2 = c2["study"]["id"], c2["job_id"]

    def explode(*_a, **_kw):
        raise TimeoutError("simulated JobTimeoutException")

    monkeypatch.setattr(opt_svc, "run_nsga2", explode)
    run_enqueued()
    s2 = client.get(f"/api/v1/optimize/studies/{sid2}").json()
    j2 = client.get(f"/api/v1/jobs/{jid2}").json()
    assert s2["status"] == "failed" and s2["error"]["type"] == "TimeoutError"
    assert j2["status"] == "failed" and j2["error"]["type"] == "TimeoutError"

    # 3. Lost-worker reconciliation (§14.7): stale heartbeat -> failed; fresh verifying -> kept
    with maker() as db:
        st = db.get(OptimizationStudy, uuid.UUID(sid2))
        st.status = "running"
        st.termination_reason = None
        st.error = None
        st.finished_at = None
        st.last_progress_at = datetime.now(UTC) - timedelta(seconds=600)
        jb = db.get(Job, uuid.UUID(jid2))
        jb.status = "running"
        db.commit()

    reconciled = client.get(f"/api/v1/optimize/studies/{sid2}").json()
    assert reconciled["status"] == "failed" and reconciled["termination_reason"] == "worker lost"
    # Existing jobs table untouched by reconciliation (§14.7)
    assert client.get(f"/api/v1/jobs/{jid2}").json()["status"] == "running"

    # Fresh heartbeat during verifying is NOT marked failed
    with maker() as db:
        st = db.get(OptimizationStudy, uuid.UUID(sid2))
        st.status = "verifying"
        st.last_progress_at = datetime.now(UTC) - timedelta(seconds=30)
        db.commit()
    still_verifying = client.get(f"/api/v1/optimize/studies/{sid2}").json()
    assert still_verifying["status"] == "verifying"


def test_worker_import_chain_registers_optimization_study():
    from app.jobs import runner

    assert list(runner.REGISTRY) == ["biomass_batch", "optimization_study", "workflow_pipeline"]
