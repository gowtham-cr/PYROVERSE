"""Seed reference data into the database named by DATABASE_URL (idempotent).

Usage (from backend/):  python scripts/seed.py
"""

from app.db.session import get_sessionmaker
from app.services.seed import load_reference_seeds, seed_references


def main() -> None:
    with get_sessionmaker()() as db:
        print("references:", seed_references(db, load_reference_seeds()))


if __name__ == "__main__":
    main()
