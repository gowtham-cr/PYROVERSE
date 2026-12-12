"""Multi-objective optimization studies and candidate archives (M8, MSD docs/methodology/optimization.md §13).

New tables only; the existing ``jobs`` and ``simulation_runs`` tables are unchanged (PD-6).
"""

import uuid
from datetime import datetime
from typing import Any

from sqlalchemy import Boolean, DateTime, ForeignKey, Index, Integer, String, Text, UniqueConstraint, func
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base
from app.db.models.run import JsonType

STUDY_STATUSES = ("queued", "running", "verifying", "completed", "stopped", "cancelled", "failed")
STUDY_TERMINAL = ("completed", "stopped", "cancelled", "failed")


class OptimizationStudy(Base):
    __tablename__ = "optimization_studies"

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    name: Mapped[str] = mapped_column(String(200))
    study_type: Mapped[str] = mapped_column(String(10), default="G1")
    status: Mapped[str] = mapped_column(String(20), default="queued", index=True)
    feed_run_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("simulation_runs.id", ondelete="RESTRICT"))
    hhv_provenance: Mapped[str] = mapped_column(String(40))
    config: Mapped[dict[str, Any]] = mapped_column(JsonType)
    algorithm: Mapped[dict[str, Any]] = mapped_column(JsonType)
    model_versions: Mapped[dict[str, Any]] = mapped_column(JsonType)
    code_version: Mapped[str] = mapped_column(String(64))
    pymoo_version: Mapped[str] = mapped_column(String(30))
    job_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("jobs.id", ondelete="SET NULL"))
    cancel_requested: Mapped[bool] = mapped_column(Boolean, default=False)
    last_progress_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    n_evaluations: Mapped[int] = mapped_column(Integer, default=0)
    n_feasible: Mapped[int] = mapped_column(Integer, default=0)
    n_refused: Mapped[int] = mapped_column(Integer, default=0)
    n_failed: Mapped[int] = mapped_column(Integer, default=0)
    termination_reason: Mapped[str | None] = mapped_column(Text)
    hypervolume_history: Mapped[dict[str, Any] | None] = mapped_column(JsonType)
    summary: Mapped[dict[str, Any] | None] = mapped_column(JsonType)
    error: Mapped[dict[str, Any] | None] = mapped_column(JsonType)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), index=True)
    started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class OptimizationCandidate(Base):
    __tablename__ = "optimization_candidates"
    __table_args__ = (
        UniqueConstraint("study_id", "ordinal", name="uq_optimization_candidates_study_ordinal"),
        Index("ix_optimization_candidates_study_batch", "study_id", "batch"),
        Index("ix_optimization_candidates_study_front", "study_id", "on_front"),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    study_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("optimization_studies.id", ondelete="CASCADE"),
        index=True,
    )
    ordinal: Mapped[int] = mapped_column(Integer)
    batch: Mapped[int] = mapped_column(Integer)
    source: Mapped[str] = mapped_column(String(10))
    variables: Mapped[dict[str, Any]] = mapped_column(JsonType)
    objectives: Mapped[dict[str, Any] | None] = mapped_column(JsonType)
    reported: Mapped[dict[str, Any] | None] = mapped_column(JsonType)
    constraints: Mapped[dict[str, Any] | None] = mapped_column(JsonType)
    outcome: Mapped[str] = mapped_column(String(20))
    failure: Mapped[dict[str, Any] | None] = mapped_column(JsonType)
    rank: Mapped[int | None] = mapped_column(Integer)
    on_front: Mapped[bool] = mapped_column(Boolean, default=False)
    flags: Mapped[list[str] | None] = mapped_column(JsonType)
    verified: Mapped[bool | None] = mapped_column(Boolean)
    verification: Mapped[dict[str, Any] | None] = mapped_column(JsonType)
    run_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("simulation_runs.id", ondelete="SET NULL"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
