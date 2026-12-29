"""Text from users and uploaded files must reach a spreadsheet as text, never as a formula."""

import csv
import io

import openpyxl
import pytest

from app.services.exports import _FORMULA_START

SAMPLE = {"proximate_basis": "db", "volatile_matter": 75, "ash": 5}


def test_exports_store_formula_like_and_control_characters_as_text(client):
    name = '=HYPERLINK("http://x","y")\x01'
    r = client.post("/api/v1/runs/biomass", json={**SAMPLE, "name": name, "data_source": "@SUM(1)"})
    assert r.status_code == 201, r.text
    url = f"/api/v1/runs/{r.json()['id']}/export"
    x = client.get(f"{url}/xlsx")
    assert x.status_code == 200
    cells = [c for ws in openpyxl.load_workbook(io.BytesIO(x.content)) for row in ws for c in row]
    assert not [c.coordinate for c in cells if c.data_type == "f"]
    assert '=HYPERLINK("http://x","y")' in [c.value for c in cells]
    rows = list(csv.reader(io.StringIO(client.get(f"{url}/csv").content.decode("utf-8-sig"))))
    assert ["metadata", "name", "'" + name] in rows
    assert not [v for row in rows for v in row if v.startswith(("=", "@"))]


@pytest.mark.parametrize("text", ["-1.5", "-1.5 MJ/kg [engineering_calculation]", "+3", "-2e-05 1", "-1, 2", "0.4"])
def test_numbers_are_not_prefixed(text):
    assert not _FORMULA_START.match(text)


@pytest.mark.parametrize("text", ["=1", "@x", "-2+3|cmd", "+cmd", "\t=1"])
def test_formula_like_text_is_recognised(text):
    assert _FORMULA_START.match(text)
