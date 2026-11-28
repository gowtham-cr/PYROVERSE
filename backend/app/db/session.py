from functools import lru_cache
from typing import Any

from sqlalchemy import Engine, create_engine, text
from sqlalchemy.orm import sessionmaker

from app.core.config import Settings, get_settings


def engine_kwargs(settings: Settings) -> dict[str, Any]:
    """Connection options that work for local Postgres and for Supabase."""
    connect_args: dict[str, Any] = {"connect_timeout": settings.db_connect_timeout_s}
    if settings.db_disable_prepared_statements:
        # Required behind Supabase's transaction pooler (PgBouncer/Supavisor transaction mode).
        connect_args["prepare_threshold"] = None
    return {"pool_pre_ping": True, "connect_args": connect_args}


@lru_cache
def get_engine() -> Engine:
    s = get_settings()
    return create_engine(s.database_url, **engine_kwargs(s))


@lru_cache
def get_sessionmaker() -> sessionmaker:
    return sessionmaker(bind=get_engine(), expire_on_commit=False)


def ping_database() -> None:
    """Raise if the database is unreachable."""
    with get_engine().connect() as conn:
        conn.execute(text("SELECT 1"))
