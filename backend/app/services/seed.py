"""Idempotent seeding of reference data (upsert by key)."""

import json
from pathlib import Path
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.db.models import Reference

SEEDS_DIR = Path(__file__).resolve().parents[3] / "data" / "seeds"
REFERENCE_FIELDS = ("citation", "doi", "url", "notes")


def load_reference_seeds(path: Path | None = None) -> list[dict[str, Any]]:
    data = json.loads((path or SEEDS_DIR / "references.json").read_text(encoding="utf-8"))
    refs = data["references"]
    keys = [r["key"] for r in refs]
    if len(keys) != len(set(keys)):
        raise ValueError("duplicate reference keys in seed file")
    for r in refs:
        if not r.get("key") or not r.get("citation"):
            raise ValueError(f"reference seed missing key or citation: {r}")
    return refs


def seed_references(db: Session, refs: list[dict[str, Any]]) -> dict[str, int]:
    """Insert new references and update changed ones. Never deletes."""
    existing = {r.key: r for r in db.scalars(select(Reference))}
    created = updated = 0
    for r in refs:
        row = existing.get(r["key"])
        if row is None:
            db.add(Reference(key=r["key"], **{f: r.get(f) for f in REFERENCE_FIELDS}))
            created += 1
        elif any(getattr(row, f) != r.get(f) for f in REFERENCE_FIELDS):
            for f in REFERENCE_FIELDS:
                setattr(row, f, r.get(f))
            updated += 1
    db.commit()
    return {"created": created, "updated": updated, "unchanged": len(refs) - created - updated}
