"""One error format for every API failure: RFC 9457 problem details.

{
  "type": "about:blank" | "https://pyroverse.dev/problems/<slug>",
  "title": "Validation failed",
  "status": 422,
  "detail": "Human-readable summary",
  "instance": "/api/v1/...",
  "request_id": "…",
  "errors": [{"field": "ash", "loc": ["body", "ash"], "message": "…", "type": "…"}]   # validation only
}

Internal errors never expose stack traces or exception messages to clients;
the request id links the response to the server log.
"""

import logging
from typing import Any

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from sqlalchemy.exc import DataError
from starlette.exceptions import HTTPException as StarletteHTTPException

from app.core.logging import request_id_var

log = logging.getLogger("pyroverse.errors")

PROBLEM_JSON = "application/problem+json"
PROBLEM_BASE = "https://pyroverse.dev/problems/"


def problem(
    request: Request, status: int, title: str, detail: str, slug: str | None = None, **extra: Any
) -> JSONResponse:
    body: dict[str, Any] = {
        "type": PROBLEM_BASE + slug if slug else "about:blank",
        "title": title,
        "status": status,
        "detail": detail,
        "instance": request.url.path,
        "request_id": request_id_var.get(),
    }
    body.update(extra)
    return JSONResponse(body, status_code=status, media_type=PROBLEM_JSON)


def _field_errors(exc: RequestValidationError) -> list[dict[str, Any]]:
    out = []
    for e in exc.errors():
        loc = [str(p) for p in e.get("loc", ())]
        out.append(
            {"field": loc[-1] if loc else None, "loc": loc, "message": e.get("msg", ""), "type": e.get("type", "")}
        )
    return out


def install_error_handlers(app: FastAPI) -> None:
    @app.exception_handler(RequestValidationError)
    async def _validation(request: Request, exc: RequestValidationError) -> JSONResponse:
        errors = _field_errors(exc)
        summary = "; ".join(f"{e['field']}: {e['message']}" if e["field"] else e["message"] for e in errors)
        return problem(request, 422, "Validation failed", summary, "validation", errors=errors)

    @app.exception_handler(StarletteHTTPException)
    async def _http(request: Request, exc: StarletteHTTPException) -> JSONResponse:
        titles = {
            400: "Bad request",
            404: "Not found",
            405: "Method not allowed",
            409: "Conflict",
            503: "Service unavailable",
        }
        detail = exc.detail if isinstance(exc.detail, str) else "Request failed"
        return problem(request, exc.status_code, titles.get(exc.status_code, "Request failed"), detail)

    @app.exception_handler(DataError)
    async def _data_error(request: Request, exc: DataError) -> JSONResponse:
        # PostgreSQL refuses values that pass request validation (a NUL character in text, an integer beyond 64 bits).
        # That is a client error, not a server fault. The database message stays in the log.
        log.warning("value refused by the database", extra={"path": request.url.path, "error": str(exc.orig)})
        detail = "A value in the request cannot be stored: it has a NUL character or a number out of range."
        return problem(request, 422, "Validation failed", detail, "validation", errors=[])

    # Unhandled exceptions are turned into 500 problem responses by
    # RequestContextMiddleware, which keeps the request id in scope.
