import json

import pytest

from app.services.seed import load_reference_seeds, seed_references
from pyroverse_sim.biomass import METHOD_REFERENCES


def test_seed_is_idempotent_and_updates_changes(client, maker):
    refs = load_reference_seeds()
    with maker() as db:
        assert seed_references(db, refs)["created"] == len(refs)
    with maker() as db:
        assert seed_references(db, refs) == {"created": 0, "updated": 0, "unchanged": len(refs)}
    changed = [{**refs[0], "notes": "edited"}, *refs[1:]]
    with maker() as db:
        assert seed_references(db, changed)["updated"] == 1
    listed = client.get("/api/v1/references").json()
    assert [r["key"] for r in listed] == sorted(r["key"] for r in refs)
    assert client.get(f"/api/v1/references/{refs[0]['key']}").json()["notes"] == "edited"


def test_every_source_cited_by_models_is_in_the_seed_file():
    keys = {r["key"] for r in load_reference_seeds()}
    assert set(METHOD_REFERENCES) <= keys


def test_seed_file_rejects_duplicates(tmp_path):
    p = tmp_path / "refs.json"
    p.write_text(json.dumps({"references": [{"key": "a", "citation": "x"}, {"key": "a", "citation": "y"}]}))
    with pytest.raises(ValueError, match="duplicate"):
        load_reference_seeds(p)


def test_unknown_reference_is_404(client):
    assert client.get("/api/v1/references/nope").status_code == 404
