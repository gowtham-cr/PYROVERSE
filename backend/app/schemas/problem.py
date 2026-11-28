from typing import Any

from pydantic import BaseModel


class FieldError(BaseModel):
    field: str | None
    loc: list[str]
    message: str
    type: str


class Problem(BaseModel):
    """RFC 9457 problem details, used for every error response."""

    type: str
    title: str
    status: int
    detail: str
    instance: str
    request_id: str | None
    errors: list[FieldError] | None = None


PROBLEM_RESPONSES: dict[int | str, dict[str, Any]] = {
    422: {"model": Problem, "description": "Validation failed", "content": {"application/problem+json": {}}},
    500: {"model": Problem, "description": "Internal error", "content": {"application/problem+json": {}}},
}
