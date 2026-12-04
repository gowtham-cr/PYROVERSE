SAMPLE = {
    "name": "Test sample A",
    "proximate_basis": "ar",
    "moisture_ar": 10,
    "volatile_matter": 63,
    "fixed_carbon": 18,
    "ash": 9,
    "ultimate_basis": "db",
    "carbon": 45,
    "hydrogen": 5.5,
    "nitrogen": 0.6,
    "sulfur": 0.1,
}


def test_characterize_returns_all_bases_with_provenance(client):
    r = client.post("/api/v1/biomass/characterize", json=SAMPLE)
    assert r.status_code == 200, r.text
    body = r.json()
    assert set(body["proximate"]) == {"ar", "db", "daf"}
    vm_db = body["proximate"]["db"]["volatile_matter"]
    assert vm_db["value"] == 70.0
    assert vm_db["unit"] == "wt%"
    assert vm_db["provenance"] == "engineering_calculation"
    assert vm_db["source"] == "astm_d3180"
    assert body["proximate"]["ar"]["volatile_matter"]["provenance"] == "user_input"
    assert body["ultimate"]["db"]["oxygen"]["assumptions"] == ["by difference"]
    assert body["checks"][0]["passed"] is True
    assert "astm_d3180" in body["references"]


def test_physics_errors_are_422_and_name_the_field(client):
    bad = {**SAMPLE, "fixed_carbon": 30}
    r = client.post("/api/v1/biomass/characterize", json=bad)
    assert r.status_code == 422
    err = r.json()["errors"][0]
    assert err["loc"] == ["body", "fixed_carbon"]
    assert "outside 100" in err["message"]


def test_schema_errors_are_422(client):
    r = client.post("/api/v1/biomass/characterize", json={**SAMPLE, "ash": -1})
    assert r.status_code == 422
    assert r.json()["errors"][0]["loc"] == ["body", "ash"]


def test_saved_run_is_listed_retrievable_and_counted(client):
    r = client.post("/api/v1/runs/biomass", json=SAMPLE)
    assert r.status_code == 201, r.text
    run = r.json()
    assert run["kind"] == "biomass_characterization"
    assert run["model_id"] == "biomass.characterization.definitional"
    assert run["inputs"]["moisture_ar"] == 10
    assert run["outputs"]["proximate"]["db"]["ash"]["value"] == 10.0

    listed = client.get("/api/v1/runs").json()
    assert [x["id"] for x in listed] == [run["id"]]
    assert client.get(f"/api/v1/runs/{run['id']}").json()["outputs"] == run["outputs"]
    assert client.get("/api/v1/runs/full?kind=biomass_characterization").json()[0]["id"] == run["id"]

    ov = client.get("/api/v1/overview").json()
    assert ov["total_runs"] == 1
    assert ov["runs_by_kind"] == {"biomass_characterization": 1}
    assert ov["latest_run"]["id"] == run["id"]


def test_invalid_run_is_not_saved(client):
    r = client.post("/api/v1/runs/biomass", json={**SAMPLE, "moisture_ar": None})
    assert r.status_code == 422
    assert client.get("/api/v1/overview").json()["total_runs"] == 0


def test_unknown_run_is_404(client):
    assert client.get("/api/v1/runs/00000000-0000-0000-0000-000000000000").status_code == 404


def test_run_lists_page_with_limit_and_offset_without_repeats_or_gaps(client):
    ids = {client.post("/api/v1/runs/biomass", json={**SAMPLE, "name": f"Paging {i}"}).json()["id"] for i in range(5)}
    for path in ("/api/v1/runs", "/api/v1/runs/full"):
        everything = [x["id"] for x in client.get(f"{path}?limit=50").json()]
        pages = [[x["id"] for x in client.get(f"{path}?limit=2&offset={o}").json()] for o in (0, 2, 4, 6)]
        assert [len(p) for p in pages] == [2, 2, 1, 0]
        assert sum(pages, []) == everything
        assert set(everything) == ids
    # The default (no offset) is unchanged: the newest runs first.
    assert [x["id"] for x in client.get("/api/v1/runs").json()] == everything
    assert client.get("/api/v1/runs?offset=-1").status_code == 422
