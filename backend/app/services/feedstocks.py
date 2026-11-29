"""Feedstock library: published compositions with full traceability.

The library is a version-controlled data file (data/seeds/feedstocks.json).
Loading validates its structure, checks every reference exists, and runs each
record's inputs through the characterization model so the API can report
whether the record passes PYROVERSE's closure checks. Values are never altered.
"""

import json
from functools import lru_cache
from pathlib import Path

from app.schemas.feedstock import (
    FeedstockInputs,
    FeedstockLibraryOut,
    FeedstockRecordOut,
    LibraryCheck,
    NoVerifiedRecord,
    ReferenceInfo,
    ScreenedOut,
)
from app.services.seed import SEEDS_DIR, load_reference_seeds
from pyroverse_sim.biomass import BiomassSample, CharacterizationError, characterize

LIBRARY_FILE = SEEDS_DIR / "feedstocks.json"
INPUT_FIELDS = tuple(FeedstockInputs.model_fields)


class LibraryError(ValueError):
    """The library data file is invalid."""


def check_inputs(inputs: FeedstockInputs, name: str) -> LibraryCheck:
    try:
        r = characterize(BiomassSample(name=name, **inputs.model_dump()))
    except CharacterizationError as e:
        return LibraryCheck(passes=False, proximate_total=None, ultimate_total=None, message=f"{e.field}: {e.message}")
    totals = {("prox" if c.name.startswith("Proximate") else "ult"): c.total for c in r.checks}
    return LibraryCheck(passes=True, proximate_total=totals.get("prox"), ultimate_total=totals.get("ult"))


def _reference(refs: dict[str, dict], key: str, where: str) -> ReferenceInfo:
    if key not in refs:
        raise LibraryError(f"{where}: reference '{key}' is not in references.json")
    r = refs[key]
    return ReferenceInfo(key=key, citation=r["citation"], doi=r.get("doi"), url=r.get("url"))


def load_library(path: Path = LIBRARY_FILE, references: list[dict] | None = None) -> FeedstockLibraryOut:
    data = json.loads(path.read_text(encoding="utf-8"))
    refs = {r["key"]: r for r in (references if references is not None else load_reference_seeds())}
    seen: set[str] = set()
    records = []
    for raw in data["records"]:
        rid = raw["id"]
        if rid in seen:
            raise LibraryError(f"duplicate record id '{rid}'")
        seen.add(rid)
        inputs = FeedstockInputs.model_validate(raw["inputs"])
        records.append(
            FeedstockRecordOut(
                id=rid,
                feedstock_type=raw["feedstock_type"],
                label=raw["label"],
                reference=_reference(refs, raw["reference_key"], rid),
                location=raw["location"],
                reported=raw["reported"],
                basis_note=raw["basis_note"],
                inputs=inputs,
                notes=raw.get("notes", []),
                check=check_inputs(inputs, raw["label"]),
            )
        )
    screened = [
        ScreenedOut(
            reference=_reference(refs, s["reference_key"], "screened_out"),
            location=s["location"],
            reported=s["reported"],
            reason=s["reason"],
        )
        for s in data.get("screened_out", [])
    ]
    return FeedstockLibraryOut(
        version=data["version"],
        records=records,
        no_verified_record=[NoVerifiedRecord(**n) for n in data.get("no_verified_record", [])],
        screened_out=screened,
    )


@lru_cache
def get_library() -> FeedstockLibraryOut:
    return load_library()


def get_record(record_id: str) -> FeedstockRecordOut | None:
    return next((r for r in get_library().records if r.id == record_id), None)


def differing_fields(record: FeedstockRecordOut, values: dict) -> list[str]:
    """Input fields whose value differs from the library record (None means 'not reported')."""
    out = []
    for f in INPUT_FIELDS:
        a, b = getattr(record.inputs, f), values.get(f)
        if a is None or b is None or isinstance(a, str) or isinstance(b, str):
            if a != b:
                out.append(f)
        elif abs(float(a) - float(b)) > 1e-9:
            out.append(f)
    return out
