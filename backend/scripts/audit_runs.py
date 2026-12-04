"""Check that every stored run still reproduces with the current code (read-only).

Usage (from backend/):  python scripts/audit_runs.py [--kind KIND] [--csv FILE]

Runs inside a read-only transaction on PostgreSQL and rolls back at the end, so it cannot change a record. Prints one
line per run and a summary; exits with status 1 if any run differs from its stored outputs or cannot be re-solved.
Run it after any change to a model, and before and after a deployment.
"""

from __future__ import annotations

import argparse
import csv
import sys
from collections import Counter
from collections.abc import Sequence
from dataclasses import asdict

from sqlalchemy import text
from sqlalchemy.orm import Session

from app.db.session import get_engine
from app.services.run_audit import RunCheck, check_all


def audit(kind: str | None = None) -> list[RunCheck]:
    with get_engine().connect() as conn:
        if conn.dialect.name == "postgresql":
            conn.execute(text("SET TRANSACTION READ ONLY"))
        try:
            with Session(bind=conn) as db:
                return list(check_all(db, kind))
        finally:
            conn.rollback()


def main(argv: Sequence[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--kind", help="only runs of this kind, e.g. flowsheet")
    ap.add_argument("--csv", help="also write the results to this CSV file")
    args = ap.parse_args(argv)
    rows = audit(args.kind)
    for r in rows:
        run = f"{r.run_id[:8]}  {r.kind:<25} {r.model_version:<8} {r.code_version:<16} {r.name[:40]:<40}"
        print(f"{r.status:<12} {run}  {r.detail}")
    counts = Counter(r.status for r in rows)
    print(f"\n{len(rows)} runs: " + ", ".join(f"{n} {s}" for s, n in sorted(counts.items())))
    if args.csv:
        with open(args.csv, "w", newline="", encoding="utf-8") as f:
            w = csv.DictWriter(f, fieldnames=list(RunCheck.__dataclass_fields__))
            w.writeheader()
            w.writerows(asdict(r) for r in rows)
    return 1 if counts["differs"] or counts["error"] else 0


if __name__ == "__main__":
    sys.exit(main())
