"""Central automated M0–M8 workflow API endpoints."""

from __future__ import annotations

import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.exceptions import RequestValidationError
from sqlalchemy.orm import Session

from app.api.deps import get_db
from app.api.v1.jobs import get_enqueuer
from app.jobs.runner import Enqueuer
from app.schemas.workflow import WorkflowCreateIn, WorkflowOut, WorkflowRetryIn, WorkflowSummaryOut
from app.services.workflow import create_workflow, get_workflow, list_workflows, retry_workflow
from pyroverse_sim.biomass import CharacterizationError

router = APIRouter(prefix="/workflows", tags=["workflows"])


@router.post("", response_model=WorkflowOut, status_code=202)
def start_workflow(
    body: WorkflowCreateIn,
    db: Annotated[Session, Depends(get_db)],
    enqueue: Annotated[Enqueuer, Depends(get_enqueuer)],
) -> WorkflowOut:
    """Upload a biomass CSV/Excel dataset, validate it, and execute all applicable M0–M8 modules."""
    try:
        return create_workflow(db, body, enqueue=enqueue)
    except CharacterizationError as e:
        raise RequestValidationError(
            [{"loc": ("body", e.field), "msg": e.message, "type": "characterization_error"}]
        ) from e
    except ConnectionError as e:
        raise HTTPException(status_code=503, detail=str(e)) from e


@router.get("", response_model=list[WorkflowSummaryOut])
def get_workflows(
    db: Annotated[Session, Depends(get_db)],
    limit: Annotated[int, Query(ge=1, le=200)] = 50,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> list[WorkflowSummaryOut]:
    """List saved automated M0–M8 workflows, newest first."""
    return list_workflows(db, limit=limit, offset=offset)


@router.get("/{workflow_id}", response_model=WorkflowOut)
def get_workflow_detail(workflow_id: uuid.UUID, db: Annotated[Session, Depends(get_db)]) -> WorkflowOut:
    """Return full status, validation report, module statuses, and traceable M1–M8 results of a workflow."""
    out = get_workflow(db, workflow_id)
    if out is None:
        raise HTTPException(status_code=404, detail=f"No workflow with id '{workflow_id}'.")
    return out


@router.post("/{workflow_id}/retry", response_model=WorkflowOut, status_code=202)
def retry_workflow_endpoint(
    workflow_id: uuid.UUID,
    body: WorkflowRetryIn,
    db: Annotated[Session, Depends(get_db)],
    enqueue: Annotated[Enqueuer, Depends(get_enqueuer)],
) -> WorkflowOut:
    """Retry failed, blocked, or selected modules of a saved workflow without losing completed results."""
    try:
        return retry_workflow(db, workflow_id, body, enqueue=enqueue)
    except KeyError as e:
        raise HTTPException(status_code=404, detail=f"No workflow with id '{workflow_id}'.") from e
    except ValueError as e:
        raise RequestValidationError([{"loc": ("body", "modules"), "msg": str(e), "type": "value_error"}]) from e
    except ConnectionError as e:
        raise HTTPException(status_code=503, detail=str(e)) from e
