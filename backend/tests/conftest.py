import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

import app.db.models  # noqa: F401
from app.api.deps import get_db
from app.db.base import Base
from app.main import create_app


@pytest.fixture
def client() -> TestClient:
    """API client backed by an in-memory SQLite database (schema from the ORM models).
    Postgres-specific behaviour and migrations are checked in CI with `alembic upgrade/check`."""
    engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
    Base.metadata.create_all(engine)
    maker = sessionmaker(bind=engine, expire_on_commit=False)

    def override():
        s = maker()
        try:
            yield s
        finally:
            s.close()

    app = create_app()
    app.dependency_overrides[get_db] = override
    return TestClient(app)
