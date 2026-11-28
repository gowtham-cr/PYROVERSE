import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

import app.db.models  # noqa: F401
from app.api.deps import get_db
from app.api.v1.jobs import get_enqueuer, get_stream_sessionmaker
from app.db.base import Base
from app.jobs.runner import execute_job
from app.main import create_app


@pytest.fixture
def maker() -> sessionmaker:
    """In-memory SQLite with the schema from the ORM models.
    Postgres-specific behaviour and migrations are checked against Postgres in CI (`alembic upgrade/check`)."""
    engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
    Base.metadata.create_all(engine)
    return sessionmaker(bind=engine, expire_on_commit=False)


@pytest.fixture
def enqueued() -> list[str]:
    return []


@pytest.fixture
def client(maker, enqueued) -> TestClient:
    def override_db():
        s = maker()
        try:
            yield s
        finally:
            s.close()

    def enqueue(job_id: str) -> None:
        enqueued.append(job_id)

    app = create_app()
    app.dependency_overrides[get_db] = override_db
    app.dependency_overrides[get_stream_sessionmaker] = lambda: maker
    app.dependency_overrides[get_enqueuer] = lambda: enqueue
    return TestClient(app, raise_server_exceptions=False)


@pytest.fixture
def run_enqueued(maker, enqueued):
    """Execute queued jobs synchronously, as the RQ worker would."""

    def run() -> None:
        while enqueued:
            execute_job(enqueued.pop(0), session_factory=maker)

    return run
