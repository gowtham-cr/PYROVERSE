import json
import logging

import pytest
from fastapi import APIRouter
from pydantic import ValidationError

from app.core.config import LOCAL_DB_DEFAULT, Settings, code_version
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


def test_settings_errors_never_echo_secrets():
    secret = "FAKE-SECRET-9f3c"
    url = f"postgresql+psycopg://user:{secret}@db.example.org:5432/x"
    with pytest.raises(ValidationError) as type_error:
        Settings(database_url=url, db_connect_timeout_s="not-a-number")
    with pytest.raises(ValidationError) as safety_error:
        Settings(environment="production", database_url=url, api_cors_origins="*")
    for e in (type_error.value, safety_error.value):
        assert secret not in str(e)
        assert "input_value" not in str(e)


def test_openapi_file_is_current_and_uses_lf():
    from pathlib import Path

    from app.main import create_app

    raw = (Path(__file__).resolve().parents[1] / "openapi.json").read_bytes()
    assert b"\r" not in raw, "openapi.json has CRLF line endings; regenerate with scripts/export_openapi.py"
    assert json.loads(raw) == json.loads(json.dumps(create_app().openapi())), "openapi.json is out of date"


def test_env_file_is_found_in_the_repository_root_whatever_the_working_directory():
    from pathlib import Path

    root = Path(__file__).resolve().parents[2]
    assert (root / "docker-compose.yml").exists()
    assert root / ".env" in Settings.model_config["env_file"]


def test_migrations_accept_url_encoded_passwords(monkeypatch):
    """`%40` in DATABASE_URL must not be read as ConfigParser interpolation."""
    import io
    from pathlib import Path

    from alembic import command
    from alembic.config import Config

    from app.core.config import get_settings

    monkeypatch.setenv("DATABASE_URL", "postgresql+psycopg://u:p%40ss@localhost:5432/x")
    get_settings.cache_clear()
    try:
        out = io.StringIO()
        ini = Path(__file__).resolve().parents[1] / "alembic.ini"
        cfg = Config(str(ini), output_buffer=out)
        cfg.set_main_option("script_location", str(ini.parent / "migrations"))
        command.upgrade(cfg, "head", sql=True)  # offline: renders SQL, connects to nothing
        assert "CREATE TABLE simulation_runs" in out.getvalue()
    finally:
        get_settings.cache_clear()


def test_values_the_database_refuses_are_422_without_leaking_sql(client):
    from sqlalchemy.exc import DataError

    router = APIRouter()

    @router.get("/nul")
    def nul():
        raise DataError("INSERT INTO secret_table", {}, ValueError("cannot contain NUL"))

    client.app.include_router(router)
    r = client.get("/nul")
    assert r.status_code == 422 and r.json()["title"] == "Validation failed"
    assert "secret_table" not in r.text


def test_code_version_uses_the_host_commit_when_the_image_has_none(monkeypatch):
    code_version.cache_clear()
    monkeypatch.setenv("PYROVERSE_GIT_SHA", "unknown")
    monkeypatch.setenv("RENDER_GIT_COMMIT", "0123456789abcdef")
    assert code_version() == "0123456"
    code_version.cache_clear()
    monkeypatch.setenv("PYROVERSE_GIT_SHA", "abc1234")
    assert code_version() == "abc1234"
    code_version.cache_clear()
