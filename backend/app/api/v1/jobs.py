import json
import logging
import time
import uuid
from collections.abc import Iterator
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import StreamingResponse
from pydantic import ValidationError
from sqlalchemy import select
from sqlalchemy.orm import Session, sessionmaker

from app.api.deps import get_db
from app.core.config import code_version
from app.db.models import Job
from app.db.models.job import TERMINAL
from app.db.session import get_sessionmaker
from app.jobs.registry import REGISTRY
from app.jobs.runner import Enqueuer, rq_enqueue
from app.schemas.job import JobCreate, JobKindOut, JobOut

router = APIRouter(prefix="/jobs", tags=["jobs"])
log = logging.getLogger("pyroverse.jobs")
Db =Annotated[Session, Depends(get_db)]


def get_enqueuer() -> Enqueuer:
    return rq_enqueue


def get_stream_sessionmaker():
    return get_sessionmaker()


@router.get("/kinds", response_model=list[JobKindOut])
def list_kinds() -> list[JobKindOut]:
    return [
        JobKindOut(name=k.name, description=k.description, params_schema=k.params_model.model_json_schema())
        for k in REGISTRY.values()
    ]


@router.post("", response_model=JobOut, status_code=202)
def submit_job(body: JobCreate, db: Db, enqueue: Annotated[Enqueuer, Depends(get_enqueuer)]) -> Job:
    kind = REGISTRY.get(body.kind)
    if kind is None:
        raise RequestValidationError(
            [
                {
                    "loc": ("body", "kind"),
                    "msg": f"unknown job kind; available: {sorted(REGISTRY)}",
                    "type": "value_error",
                }
            ]
        )
    try:
        params = kind.params_model.model_validate(body.params)
    except ValidationError as e:
        raise RequestValidationError(
            [{"loc": ("body", "params", *err["loc"]), "msg": err["msg"], "type": err["type"]} for err in e.errors()]
        ) from e
    job = Job(
        kind=kind.name,
        status="queued",
        progress=0.0,
        params=params.model_dump(mode="json"),
        code_version=code_version(),
    )
    db.add(job)
    db.commit()
    db.refresh(job)
    try:
        enqueue(str(job.id))
    except Exception as e:
        log.error("job queue unavailable; job marked failed", extra={"job_id": str(job.id), "error": type(e).__name__})
        job.status = "failed"
        job.error = {
            "type": "QueueUnavailable",
            "message": "The job queue could not be reached; the job was not started.",
        }
        db.commit()
        raise HTTPException(503, "The job queue is unavailable. The job was recorded as failed and not started.") from e
    return job


@router.get("", response_model=list[JobOut])
def list_jobs(
    db: Db,
    status: Literal["queued", "running", "succeeded", "failed", "active"] | None = None,
    limit: Annotated[int, Query(ge=1, le=200)] = 50,
) -> list[Job]:
    stmt = select(Job).order_by(Job.created_at.desc(), Job.id).limit(limit)
    if status == "active":
        stmt = stmt.where(Job.status.in_(("queued", "running")))
    elif status:
        stmt = stmt.where(Job.status == status)
    return list(db.scalars(stmt))


@router.get("/{job_id}", response_model=JobOut)
def get_job(job_id: uuid.UUID, db: Db) -> Job:
    job = db.get(Job, job_id)
    if job is None:
        raise HTTPException(404, "Job not found")
    return job


@router.get("/{job_id}/events", response_class=StreamingResponse)
def job_events(
    job_id: uuid.UUID,
    request: Request,
    maker: Annotated[sessionmaker, Depends(get_stream_sessionmaker)],
    poll_s: Annotated[float, Query(ge=0.05, le=5)] = 0.5,
    max_s: Annotated[float, Query(ge=1, le=3600)] = 900,
) -> StreamingResponse:
    """Server-sent events: one `status` event per change, ending when the job finishes."""
    with maker() as db:
        if db.get(Job, job_id) is None:
            raise HTTPException(404, "Job not found")

    def stream() -> Iterator[str]:
        last = None
        start = last_beat = time.monotonic()
        yield "retry: 2000\n\n"
        while time.monotonic() - start < max_s:
            with maker() as db:
                job = db.get(Job, job_id)
                payload = JobOut.model_validate(job).model_dump(mode="json")
            key = (payload["status"], payload["progress"], payload["message"])
            if key != last:
                last = key
                yield f"event: status\ndata: {json.dumps(payload)}\n\n"
            if payload["status"] in TERMINAL:
                return
            if time.monotonic() - last_beat > 15:
                last_beat = time.monotonic()
                yield ": keep-alive\n\n"
            time.sleep(poll_s)
        yield 'event: timeout\ndata: {"detail": "stream closed; poll GET /jobs/{id}"}\n\n'

    return StreamingResponse(
        stream(), media_type="text/event-stream", headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"}
    )
