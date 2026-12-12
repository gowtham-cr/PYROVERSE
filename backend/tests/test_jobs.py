import json

from app.db.models import Job

SAMPLE = {"name": "Batch sample", "proximate_basis": "db", "volatile_matter": 75, "ash": 5}


def _submit(client, samples):
    return client.post("/api/v1/jobs", json={"kind": "biomass_batch", "params": {"samples": samples}})


def test_kinds_are_listed_with_param_schemas(client):
    kinds = client.get("/api/v1/jobs/kinds").json()
    assert [k["name"] for k in kinds] == ["biomass_batch", "optimization_study", "workflow_pipeline"]
    assert "samples" in kinds[0]["params_schema"]["properties"]


def test_job_lifecycle_creates_runs_and_reports_failures(client, run_enqueued):
    bad = {**SAMPLE, "name": "Bad", "volatile_matter": 90, "ash": 20}  # FC by difference negative
    r = _submit(client, [SAMPLE, bad, {**SAMPLE, "name": "Second"}])
    assert r.status_code == 202, r.text
    job = r.json()
    assert job["status"] == "queued"
    assert client.get("/api/v1/jobs?status=active").json()[0]["id"] == job["id"]

    run_enqueued()

    done = client.get(f"/api/v1/jobs/{job['id']}").json()
    assert done["status"] == "succeeded"
    assert done["progress"] == 1.0
    assert done["message"] == "3 of 3 samples processed"
    assert len(done["result"]["created_run_ids"]) == 2
    assert done["result"]["failed"] == [
        {"index": 1, "name": "Bad", "field": "fixed_carbon", "message": done["result"]["failed"][0]["message"]}
    ]
    assert client.get("/api/v1/overview").json()["total_runs"] == 2


def test_invalid_params_are_rejected_with_field_paths(client, enqueued):
    r = _submit(client, [{**SAMPLE, "ash": -1}])
    assert r.status_code == 422
    body = r.json()
    assert body["errors"][0]["loc"] == ["body", "params", "samples", "0", "ash"]
    assert enqueued == []


def test_unknown_kind_is_rejected(client):
    r = client.post("/api/v1/jobs", json={"kind": "nope", "params": {}})
    assert r.status_code == 422
    assert r.json()["errors"][0]["field"] == "kind"


def test_queue_outage_marks_job_failed_and_returns_503(client, maker, monkeypatch):
    from app.api.v1 import jobs as jobs_api
    from app.api.v1.jobs import get_enqueuer

    def broken(_):
        raise ConnectionError("redis down")

    client.app.dependency_overrides[get_enqueuer] = lambda: broken
    logged = []
    monkeypatch.setattr(jobs_api.log, "error", lambda msg, *a, **kw: logged.append((msg, kw.get("extra"))))
    r = _submit(client, [SAMPLE])
    assert r.status_code == 503
    assert logged and logged[0][0].startswith("job queue unavailable")
    assert logged[0][1]["error"] == "ConnectionError"
    assert r.json()["title"] == "Service unavailable"
    with maker() as db:
        job = db.query(Job).one()
        assert job.status == "failed"
        assert job.error["type"] == "QueueUnavailable"


def test_handler_crash_is_recorded_on_the_job(client, run_enqueued, monkeypatch):
    from app.jobs import registry

    def boom(params, ctx):
        raise RuntimeError("solver diverged")

    kind = registry.REGISTRY["biomass_batch"]
    monkeypatch.setitem(
        registry.REGISTRY, "biomass_batch", registry.JobKind(kind.name, kind.description, kind.params_model, boom)
    )
    job = _submit(client, [SAMPLE]).json()
    run_enqueued()
    done = client.get(f"/api/v1/jobs/{job['id']}").json()
    assert done["status"] == "failed"
    assert done["error"] == {"type": "RuntimeError", "message": "solver diverged"}


def test_event_stream_reports_final_status_and_closes(client, run_enqueued):
    job = _submit(client, [SAMPLE]).json()
    run_enqueued()
    with client.stream("GET", f"/api/v1/jobs/{job['id']}/events?poll_s=0.05") as r:
        assert r.headers["content-type"].startswith("text/event-stream")
        text = "".join(r.iter_text())
    events = [blk for blk in text.split("\n\n") if blk.startswith("event: status")]
    assert len(events) == 1
    payload = json.loads(events[0].split("data: ", 1)[1])
    assert payload["status"] == "succeeded"


def test_unknown_job_is_404_problem(client):
    r = client.get("/api/v1/jobs/00000000-0000-0000-0000-000000000000")
    assert r.status_code == 404
    assert r.headers["content-type"].startswith("application/problem+json")
