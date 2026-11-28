from collections.abc import Callable

from fastapi import APIRouter
from redis import Redis

import pyroverse_sim
from app import __version__
from app.core.config import code_version, get_settings
from app.db.session import ping_database
from app.schemas.health import ComponentStatus, HealthOut

router = APIRouter(tags=["health"])


def _ping_redis() -> None:
    Redis.from_url(get_settings().redis_url, socket_connect_timeout=2).ping()


def _check(fn: Callable[[], None]) -> ComponentStatus:
    try:
        fn()
    except Exception as exc:  # report, never crash the health endpoint
        return ComponentStatus(status="unavailable", detail=type(exc).__name__)
    return ComponentStatus(status="ok")


@router.get("/health", response_model=HealthOut)
def health() -> HealthOut:
    components = {"database": _check(ping_database), "queue": _check(_ping_redis)}
    overall = "ok" if all(c.status == "ok" for c in components.values()) else "degraded"
    return HealthOut(
        status=overall,
        api_version=__version__,
        sim_version=pyroverse_sim.__version__,
        code_version=code_version(),
        environment=get_settings().environment,
        components=components,
    )
