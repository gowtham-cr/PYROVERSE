"""Report export endpoints (PDF, Excel .xlsx, CSV) for workflows and simulation runs."""

from __future__ import annotations

import re
import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import Response
from sqlalchemy.orm import Session

from app.api.deps import get_db
from app.db.models import SimulationRun, WorkflowRun
from app.services.exports import (
    build_run_csv,
    build_run_pdf,
    build_run_xlsx,
    build_workflow_csv,
    build_workflow_pdf,
    build_workflow_xlsx,
)

router = APIRouter(tags=["exports"])


def _slug(name: str, fallback: str) -> str:
    s = re.sub(r"[^a-zA-Z0-9_-]+", "-", name).strip("-").lower()
    return (s or fallback)[:64]


@router.get("/workflows/{workflow_id}/export/pdf")
def export_workflow_pdf(workflow_id: uuid.UUID, db: Annotated[Session, Depends(get_db)]) -> Response:
    wf = db.get(WorkflowRun, workflow_id)
    if wf is None:
        raise HTTPException(status_code=404, detail=f"No workflow with id '{workflow_id}'.")
    fname = f"pyroverse-{_slug(wf.name, 'workflow')}.pdf"
    return Response(
        content=build_workflow_pdf(wf),
        media_type="application/pdf",
        headers={"Content-Disposition": f'attachment; filename="{fname}"'},
    )


@router.get("/workflows/{workflow_id}/export/xlsx")
def export_workflow_xlsx(workflow_id: uuid.UUID, db: Annotated[Session, Depends(get_db)]) -> Response:
    wf = db.get(WorkflowRun, workflow_id)
    if wf is None:
        raise HTTPException(status_code=404, detail=f"No workflow with id '{workflow_id}'.")
    fname = f"pyroverse-{_slug(wf.name, 'workflow')}.xlsx"
    return Response(
        content=build_workflow_xlsx(wf),
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": f'attachment; filename="{fname}"'},
    )


@router.get("/workflows/{workflow_id}/export/csv")
def export_workflow_csv(workflow_id: uuid.UUID, db: Annotated[Session, Depends(get_db)]) -> Response:
    wf = db.get(WorkflowRun, workflow_id)
    if wf is None:
        raise HTTPException(status_code=404, detail=f"No workflow with id '{workflow_id}'.")
    fname = f"pyroverse-{_slug(wf.name, 'workflow')}.csv"
    return Response(
        content=build_workflow_csv(wf),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{fname}"'},
    )


@router.get("/runs/{run_id}/export/pdf")
def export_run_pdf(run_id: uuid.UUID, db: Annotated[Session, Depends(get_db)]) -> Response:
    run = db.get(SimulationRun, run_id)
    if run is None:
        raise HTTPException(status_code=404, detail=f"No simulation run with id '{run_id}'.")
    fname = f"pyroverse-run-{_slug(run.name, str(run.id)[:8])}.pdf"
    return Response(
        content=build_run_pdf(run),
        media_type="application/pdf",
        headers={"Content-Disposition": f'attachment; filename="{fname}"'},
    )


@router.get("/runs/{run_id}/export/xlsx")
def export_run_xlsx(run_id: uuid.UUID, db: Annotated[Session, Depends(get_db)]) -> Response:
    run = db.get(SimulationRun, run_id)
    if run is None:
        raise HTTPException(status_code=404, detail=f"No simulation run with id '{run_id}'.")
    fname = f"pyroverse-run-{_slug(run.name, str(run.id)[:8])}.xlsx"
    return Response(
        content=build_run_xlsx(run),
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": f'attachment; filename="{fname}"'},
    )


@router.get("/runs/{run_id}/export/csv")
def export_run_csv(run_id: uuid.UUID, db: Annotated[Session, Depends(get_db)]) -> Response:
    run = db.get(SimulationRun, run_id)
    if run is None:
        raise HTTPException(status_code=404, detail=f"No simulation run with id '{run_id}'.")
    fname = f"pyroverse-run-{_slug(run.name, str(run.id)[:8])}.csv"
    return Response(
        content=build_run_csv(run),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{fname}"'},
    )
