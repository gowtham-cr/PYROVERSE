"""RQ worker entry point. Runs in the Linux container (RQ needs fork)."""

from redis import Redis
from rq import Queue, Worker

from app.core.config import get_settings


def main() -> None:
    conn = Redis.from_url(get_settings().redis_url)
    Worker([Queue("default", connection=conn)], connection=conn).work()


if __name__ == "__main__":
    main()
