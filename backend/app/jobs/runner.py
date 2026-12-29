"""Job execution (runs inside the RQ worker) and queueing (called by the API)."""

import logging
import uuid
from collections.abc import Callable
from datetime import UTC, datetime
from typing import Any

from redis import Redis
from rq import Queue
from sqlalchemy import select
from sqlalchemy.orm import sessionmaker

from app.core.config import get_settings
from app.db.models import Job, WorkflowRun
from app.db.models.job import TERMINAL
from app.db.session import get_engine, get_sessionmaker
from app.jobs.registry import REGISTRY, JobContext

log = logging.getLogger("pyroverse.jobs")


def _now() -> datetime:
    return datetime.now(UTC)


def record_job_failure(maker: sessionmaker, job_id: uuid.UUID, error: dict[str, str]) -> None:
    """Mark a job failed, and the workflow it was running, unless they already finished.

    Without this a workflow whose job died would stay "running" for ever. Optimization studies are not touched:
    they record their own failure and have their own lost-worker reconciliation (optimization MSD §14.7).
    """
    with maker() as db:
        job = db.get(Job, job_id)
        if job is None or job.status in TERMINAL:
            return
        job.status, job.finished_at, job.error = "failed", _now(), error
        for wf in db.scalars(select(WorkflowRun).where(WorkflowRun.job_id == job_id)):
            if wf.status not in ("queued", "running"):
                continue
            wf.status, wf.finished_at, wf.error = "failed", _now(), error
            wf.module_statuses = [
                {**m, "status": "failed", "error": error["message"]} if m.get("status") == "running" else m
                for m in wf.module_statuses or []
            ]
        db.commit()


def on_work_horse_killed(rq_job: Any, retpid: int, ret_val: int, rusage: Any) -> None:
    """RQ hook, called in the parent worker when the process running a job dies without returning (for example
    killed for memory, or by RQ after ignoring its time limit). ``execute_job`` cannot record that itself."""
    job_id = str(rq_job.args[0])
    log.error("worker process died; job marked failed", extra={"job_id": job_id, "wait_status": ret_val})
    try:
        record_job_failure(
            get_sessionmaker(),
            uuid.UUID(job_id),
            {
                "type": "WorkerLost",
                "message": "The worker process stopped before the job finished (out of memory, killed or timed out).",
            },
        )
    finally:
        # The worker forks one process per job: never leave an open database connection for a child to inherit.
        get_engine().dispose()


def execute_job(job_id: str, session_factory: sessionmaker | None = None) -> None:
    """Run one job to completion, recording status, progress, result or error."""
    maker = session_factory or get_sessionmaker()
    jid = uuid.UUID(job_id)
    with maker() as db:
        job = db.get(Job, jid)
        if job is None:
            log.error("job not found", extra={"job_id": job_id})
            return
        if job.status != "queued":
            log.warning("job not in queued state; skipping", extra={"job_id": job_id, "status": job.status})
            return
        job.status, job.started_at, job.progress = "running", _now(), 0.0
        db.commit()
        kind_name, raw_params = job.kind, job.params

    def report(progress: float, message: str | None) -> None:
        with maker() as db:
            j = db.get(Job, jid)
            if j is not None:
                j.progress = max(0.0, min(1.0, float(progress)))
                j.message = message
                db.commit()

    try:
        kind = REGISTRY[kind_name]
        params = kind.params_model.model_validate(raw_params)
        result = kind.handler(params, JobContext(session_factory=maker, report=report))
    except Exception as exc:  # recorded on the job; full trace goes to the log
        log.exception("job failed", extra={"job_id": job_id, "kind": kind_name})
        record_job_failure(maker, jid, {"type": type(exc).__name__, "message": str(exc)[:2000]})
        return

    with maker() as db:
        j = db.get(Job, jid)
        j.status, j.finished_at, j.progress, j.result = "succeeded", _now(), 1.0, result
        db.commit()
    log.info("job succeeded", extra={"job_id": job_id, "kind": kind_name})


Enqueuer = Callable[[str], None]


def rq_enqueue(job_id: str) -> None:
    """Hand the job to the RQ worker. Raises if Redis is unreachable."""
    s = get_settings()
    conn = Redis.from_url(s.redis_url, socket_connect_timeout=3)
    Queue("default", connection=conn).enqueue(
        "app.jobs.runner.execute_job", job_id, job_timeout=s.job_timeout_s, job_id=f"pyroverse-{job_id}"
    )
