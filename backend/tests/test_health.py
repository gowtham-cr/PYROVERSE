from fastapi.testclient import TestClient  # noqa: F401

from app.api.v1 import health as health_module
from app.main import create_app


def _client() -> TestClient:
    return TestClient(create_app())


def test_health_ok_when_dependencies_reachable(monkeypatch):
    monkeypatch.setattr(health_module, "ping_database", lambda: None)
    monkeypatch.setattr(health_module, "_ping_redis", lambda: None)
    r = _client().get("/api/v1/health")
    assert r.status_code == 200
    body = r.json()
    assert body["status"] == "ok"
    assert body["components"]["database"]["status"] == "ok"
    assert body["components"]["queue"]["status"] == "ok"
    assert body["sim_version"]


def test_health_degraded_not_crashing_when_database_down(monkeypatch):
    def down():
        raise ConnectionError("no db")

    monkeypatch.setattr(health_module, "ping_database", down)
    monkeypatch.setattr(health_module, "_ping_redis", lambda: None)
    r = _client().get("/api/v1/health")
    assert r.status_code == 200
    body = r.json()
    assert body["status"] == "degraded"
    assert body["components"]["database"] == {"status": "unavailable", "detail": "ConnectionError"}


def test_openapi_schema_is_published():
    r = _client().get("/openapi.json")
    assert r.status_code == 200
    assert "/api/v1/health" in r.json()["paths"]
