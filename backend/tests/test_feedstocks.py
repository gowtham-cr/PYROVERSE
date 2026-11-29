"""Feedstock library: data integrity (no invented or altered values) and API behaviour."""

import json

import pytest

from app.services.feedstocks import LIBRARY_FILE, LibraryError, load_library

RAW = json.loads(LIBRARY_FILE.read_text(encoding="utf-8"))
LIB = load_library()

TARGET_TYPES = {"Rice husk", "Coconut shell", "Sugarcane bagasse", "Wood chips", "Sawdust"}

# Map calculator inputs to the key used for the same quantity in 'reported'.
REPORTED_KEY = {"moisture_ar": "moisture"}


def _reported_values(raw_record) -> dict[str, float]:
    out = {}
    for group in ("proximate", "ultimate"):
        for k, v in raw_record["reported"].get(group, {}).items():
            if isinstance(v, (int, float)):
                out[k] = v
    return out


@pytest.mark.parametrize("raw", RAW["records"], ids=lambda r: r["id"])
def test_every_loaded_value_is_copied_exactly_from_the_publication(raw):
    reported = _reported_values(raw)
    for field, value in raw["inputs"].items():
        if value is None or isinstance(value, str):
            continue
        key = REPORTED_KEY.get(field, field)
        assert key in reported, f"{raw['id']}: input '{field}' has no published value"
        assert value == reported[key], f"{raw['id']}: input '{field}'={value} differs from published {reported[key]}"


@pytest.mark.parametrize("rec", LIB.records, ids=lambda r: r.id)
def test_every_record_passes_closure_checks_as_published(rec):
    assert rec.check.passes, f"{rec.id}: {rec.check.message}"


def test_every_record_has_a_resolvable_reference_and_basis_note():
    for rec in LIB.records:
        assert rec.reference.citation and (rec.reference.doi or rec.reference.url)
        assert rec.basis_note
        assert rec.location


def test_target_feedstocks_are_covered_or_explicitly_missing():
    covered = {r.feedstock_type for r in LIB.records}
    missing = {n.feedstock_type for n in LIB.no_verified_record}
    assert TARGET_TYPES <= covered | missing
    assert covered & missing == set()


def test_screened_out_records_really_fail_the_closure_check():
    # The two single-sample records rejected for closure must indeed fail at 0.5 wt%.
    rejected = {s.reference.key: s for s in LIB.screened_out}
    rh = rejected["jiang2024"].reported
    assert abs(rh["volatile_matter"] + rh["ash"] + rh["fixed_carbon"] - 100) > 0.5
    sd = rejected["ali2021"].reported
    assert abs(sd["moisture"] + sd["volatile_matter"] + sd["fixed_carbon"] + sd["ash"] - 100) > 0.5


def test_unknown_reference_is_rejected(tmp_path):
    bad = dict(RAW)
    bad["records"] = [dict(RAW["records"][0], reference_key="nope")]
    p = tmp_path / "lib.json"
    p.write_text(json.dumps(bad), encoding="utf-8")
    with pytest.raises(LibraryError, match="nope"):
        load_library(p)


# ---- API --------------------------------------------------------------------


def test_library_endpoint_lists_records_with_checks(client):
    body = client.get("/api/v1/feedstocks").json()
    assert [r["id"] for r in body["records"]] == [r.id for r in LIB.records]
    rh = next(r for r in body["records"] if r["feedstock_type"] == "Rice husk")
    assert rh["reference"]["doi"] == "10.3390/en5124941"
    assert rh["check"]["passes"] is True
    assert rh["check"]["proximate_total"] == pytest.approx(100.1)
    assert {n["feedstock_type"] for n in body["no_verified_record"]} >= {"Wood chips"}


def test_unknown_record_is_404(client):
    assert client.get("/api/v1/feedstocks/nope").status_code == 404


def _payload(rec_id: str, **override):
    rec = next(r for r in LIB.records if r.id == rec_id)
    return {"name": rec.label, "feedstock_id": rec.id, **rec.inputs.model_dump(), **override}


def test_loading_a_record_is_traced_in_the_result(client):
    r = client.post("/api/v1/biomass/characterize", json=_payload("rice-husk-paethanom-2012"))
    assert r.status_code == 200, r.text
    body = r.json()
    assert any("rice-husk-paethanom-2012" in a for a in body["assumptions"])
    assert not any("differ from library record" in w for w in body["warnings"])
    # Oxygen by difference on dry basis: 100 − 37.9 − 3.9 − 0.4 − 20.6 = 37.2
    assert body["ultimate"]["db"]["oxygen"]["value"] == pytest.approx(37.2)


def test_edited_library_values_are_flagged(client):
    r = client.post("/api/v1/biomass/characterize", json=_payload("rice-husk-paethanom-2012", ash=20.0))
    body = r.json()
    assert any("differ from library record" in w and "ash" in w for w in body["warnings"])


def test_unknown_feedstock_id_is_a_field_error(client):
    r = client.post("/api/v1/biomass/characterize", json=_payload("rice-husk-paethanom-2012", feedstock_id="nope"))
    assert r.status_code == 422
    assert r.json()["errors"][0]["field"] == "feedstock_id"


def test_saved_run_keeps_the_library_record_id(client):
    r = client.post("/api/v1/runs/biomass", json=_payload("sugarcane-bagasse-nunes-2021"))
    assert r.status_code == 201, r.text
    assert r.json()["inputs"]["feedstock_id"] == "sugarcane-bagasse-nunes-2021"
