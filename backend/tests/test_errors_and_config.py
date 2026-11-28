import json
import logging

import pytest
from fastapi import APIRouter
from pydantic import ValidationError

from app.core.config import LOCAL_DB_DEFAULT, Settings
from app.core.logging import JsonFormatter, request_id_var
from app.db.session import engine_kwargs


def test_validation_errors_use_problem_details(client):
    r = client.post(
        "/api/v1/biomass/characterize", json={"name": "x", "proximate_basis": "db", "volatile_matter": 70, "ash": -1}
    )
    assert r.status_code == 422
    assert r.headers["content-type"].startswith("application/problem+json")
    body = r.json()
    assert body["title"] == "Validation failed"
    assert body["status"] == 422
    assert body["instance"] == "/api/v1/biomass/characterize"
    assert body["errors"][0]["field"] == "ash"
    assert body["request_id"] == r.headers["x-request-id"]


def test_incoming_request_id_is_propagated(client):
    r = client.get("/api/v1/health", headers={"X-Request-ID": "trace-123"})
    assert r.headers["x-request-id"] == "trace-123"


def test_malformed_request_id_is_replaced(client):
    r = client.get("/api/v1/health", headers={"X-Request-ID": "bad id with spaces"})
    assert r.headers["x-request-id"] != "bad id with spaces"


def test_unhandled_errors_do_not_leak_internals(client):
    router = APIRouter()

    @router.get("/boom")
    def boom():
        raise RuntimeError("secret connection string postgres://user:pw@host")

    client.app.include_router(router)
    r = client.get("/boom")
    assert r.status_code == 500
    body = r.json()
    assert body["title"] == "Internal error"
    assert "secret" not in r.text and "postgres" not in r.text
    assert body["request_id"]


def test_production_rejects_unsafe_defaults():
    with pytest.raises(ValidationError) as e:
        Settings(environment="production", database_url=LOCAL_DB_DEFAULT, api_cors_origins="http://localhost:5173")
    assert "DATABASE_URL" in str(e.value) and "localhost" in str(e.value)


def test_production_accepts_explicit_settings():
    s = Settings(
        environment="production",
        database_url="postgresql+psycopg://u:p@db.example:5432/x",
        api_cors_origins="https://app.example",
    )
    assert s.cors_origins == ["https://app.example"]


def test_transaction_pooler_disables_prepared_statements():
    s = Settings(db_disable_prepared_statements=True)
    assert engine_kwargs(s)["connect_args"]["prepare_threshold"] is None
    assert "prepare_threshold" not in engine_kwargs(Settings())["connect_args"]


def test_json_logs_include_request_id_and_extras():
    token = request_id_var.set("rid-1")
    try:
        rec = logging.LogRecord("t", logging.INFO, __file__, 1, "hello %s", ("world",), None)
        rec.duration_ms = 3.2
        out = json.loads(JsonFormatter().format(rec))
    finally:
        request_id_var.reset(token)
    assert out["msg"] == "hello world"
    assert out["request_id"] == "rid-1"
    assert out["duration_ms"] == 3.2
