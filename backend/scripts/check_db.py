"""Check a database connection and its migration state (use before and after switching to Supabase).

Usage (from backend/):  python scripts/check_db.py
Prints server version, current Alembic revision, the repository head, and whether they match.
Never prints the connection string or password.
"""

import sys
from pathlib import Path

from alembic.config import Config
from alembic.script import ScriptDirectory
from sqlalchemy import inspect, text
from sqlalchemy.engine import make_url

from app.core.config import get_settings
from app.db.session import get_engine


def main() -> int:
    url = make_url(get_settings().database_url)
    print(f"host={url.host} port={url.port} database={url.database} user={url.username}")
    try:
        with get_engine().connect() as conn:
            version = conn.execute(text("select version()")).scalar_one()
            tables = set(inspect(conn).get_table_names())
            current = (
                conn.execute(text("select version_num from alembic_version")).scalar_one()
                if "alembic_version" in tables
                else None
            )
    except Exception as e:
        print(f"CONNECTION FAILED: {type(e).__name__}: {str(e).splitlines()[0]}")
        return 2
    head = ScriptDirectory.from_config(
        Config(str(Path(__file__).resolve().parents[1] / "alembic.ini"))
    ).get_current_head()
    print(f"server: {version.split(',')[0]}")
    print(f"migration: current={current} head={head}")
    if current != head:
        print("ACTION: run `alembic upgrade head`")
        return 1
    print("OK: connected and migrations up to date")
    return 0


if __name__ == "__main__":
    sys.exit(main())
