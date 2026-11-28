import uuid
from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict


class JobCreate(BaseModel):
    kind: str
    params: dict[str, Any]


class JobOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    kind: str
    status: Literal["queued", "running", "succeeded", "failed"]
    progress: float
    message: str | None
    result: dict[str, Any] | None
    error: dict[str, Any] | None
    code_version: str
    created_at: datetime
    started_at: datetime | None
    finished_at: datetime | None
    run_id: uuid.UUID | None


class JobKindOut(BaseModel):
    name: str
    description: str
    params_schema: dict[str, Any]
