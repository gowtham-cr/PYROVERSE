"""Job execution (runs inside the RQ worker) and queueing (called by the API)."""

import logging
import uuid
from collections.abc import Callable
from datetime import UTC, datetime

from redis import Redis
from rq import Queue
from sqlalchemy.orm import sessionmaker

from app.core.config import get_settings
from app.db.models import Job
from app.db.session import get_sessionmaker
from app.jobs.registry import REGISTRY, JobContext

log = logging.getLogger("pyroverse.jobs")


def _now() -> datetime:
    return datetime.now(UTC)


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
        with maker() as db:
            j = db.get(Job, jid)
            j.status, j.finished_at = "failed", _now()
            j.error = {"type": type(exc).__name__, "message": str(exc)[:2000]}
            db.commit()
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
