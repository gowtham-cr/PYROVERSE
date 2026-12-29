"""RQ worker entry point. Runs in the Linux container (RQ needs fork)."""

from redis import Redis
from rq import Queue, Worker

from app.core.config import get_settings
from app.jobs.runner import on_work_horse_killed


def main() -> None:
    conn = Redis.from_url(get_settings().redis_url)
    Worker([Queue("default", connection=conn)], connection=conn, work_horse_killed_handler=on_work_horse_killed).work()


if __name__ == "__main__":
    main()
