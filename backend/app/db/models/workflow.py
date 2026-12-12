"""ORM model for end-to-end automated M0–M8 workflow executions."""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import Any

from sqlalchemy import DateTime, Float, ForeignKey, String, func
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base
from app.db.models.run import JsonType


class WorkflowRun(Base):
    """Persistent record of one uploaded dataset executed across applicable M0–M8 modules."""

    __tablename__ = "workflow_runs"

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    name: Mapped[str] = mapped_column(String(200))
    filename: Mapped[str] = mapped_column(String(260))
    file_format: Mapped[str] = mapped_column(String(10))
    file_sha256: Mapped[str] = mapped_column(String(64))
    sheet_name: Mapped[str | None] = mapped_column(String(120), nullable=True)

    status: Mapped[str] = mapped_column(String(30), index=True, default="queued")
    current_stage: Mapped[str] = mapped_column(String(40), default="upload")
    progress: Mapped[float] = mapped_column(Float, default=0.0)

    job_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("jobs.id", ondelete="SET NULL"),
        nullable=True,
    )

    config: Mapped[dict[str, Any]] = mapped_column(JsonType, default=dict)
    dataset_summary: Mapped[dict[str, Any]] = mapped_column(JsonType, default=dict)
    module_statuses: Mapped[list[dict[str, Any]]] = mapped_column(JsonType, default=list)
    results: Mapped[dict[str, Any]] = mapped_column(JsonType, default=dict)
    error: Mapped[dict[str, Any] | None] = mapped_column(JsonType, nullable=True)

    code_version: Mapped[str] = mapped_column(String(64))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), index=True)
    started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
