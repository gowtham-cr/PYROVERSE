import uuid
from datetime import datetime
from typing import Any

from pydantic import BaseModel, ConfigDict


class RunSummary(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    kind: str
    name: str
    status: str
    model_id: str
    model_version: str
    code_version: str
    created_at: datetime


class RunOut(RunSummary):
    inputs: dict[str, Any]
    outputs: dict[str, Any]


class OverviewOut(BaseModel):
    total_runs: int
    runs_by_kind: dict[str, int]
    latest_run: RunSummary | None
