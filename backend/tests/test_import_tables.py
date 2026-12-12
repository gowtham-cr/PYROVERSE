"""Table reading with row provenance (M0): declared sheet size, row numbers, worksheets, header repair."""

from __future__ import annotations

import io
import re
import zipfile

import openpyxl
import pytest

from app.services.import_tables import (
    assemble_sheets,
    cell_text,
    detect_header_index,
    infer_label_from_values,
    read_csv_rows,
    read_xlsx_sheets,
    repair_header,
)
from pyroverse_sim.biomass import CharacterizationError


def _err(field: str, msg: str) -> Exception:
    return CharacterizationError(field, msg)


def _xlsx(sheets: dict[str, list[list]]) -> bytes:
    wb = openpyxl.Workbook()
    wb.remove(wb.active)
    for name, rows in sheets.items():
        ws = wb.create_sheet(name)
        for r in rows:
            ws.append(r)
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


def _with_declared_dimension(raw: bytes, ref: str) -> bytes:
    """The same workbook, but every sheet declares a smaller size than it holds (as some exporters write it)."""
    src = zipfile.ZipFile(io.BytesIO(raw))
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as dst:
        for item in src.infolist():
            data = src.read(item.filename)
            if item.filename.startswith("xl/worksheets/sheet"):
                data = re.sub(rb'<dimension ref="[^"]+"', f'<dimension ref="{ref}"'.encode(), data)
            dst.writestr(item, data)
    return out.getvalue()


def _score(row) -> int:
    known = {"name", "c", "h", "ash", "vm"}
    return sum(2 for c in row if isinstance(c, str) and c.strip().lower() in known)


def test_a_sheet_that_declares_less_than_it_holds_is_read_in_full():
    raw = _xlsx({"S": [["name", "c", "h", "n", "s", "o", "ash"], ["a", 1, 2, 3, 4, 5, 6], ["b", 7, 8, 9, 10, 11, 12]]})
    assert 'ref="A1:G3"' in zipfile.ZipFile(io.BytesIO(raw)).read("xl/worksheets/sheet1.xml").decode()
    narrow = _with_declared_dimension(raw, "A1:B3")
    sheets, _ = read_xlsx_sheets(narrow, None, _err)
    assert [len(r) for r in sheets[0].rows] == [7, 7, 7]  # nothing lost although the file says A1:B3


def test_rows_keep_their_original_row_numbers_and_blank_rows_are_counted():
    raw = _xlsx({"Data": [["name", "c"], [None, None], ["a", 1], ["b", 2], [None, None], [None, None], ["c", 3]]})
    sd = read_xlsx_sheets(raw, None, _err)[0][0]
    assert [r.src for r in sd.rows] == [1, 3, 4, 7]
    assert all(r.sheet == "Data" for r in sd.rows)
    assert (sd.rows_read, sd.blank_rows) == (7, 3)


def test_csv_rows_keep_their_line_numbers():
    sd = read_csv_rows(b"name,c\n\na,1\n\n\nb,2\n", _err)
    assert [r.src for r in sd.rows] == [1, 3, 6]
    assert sd.blank_rows == 3


def test_a_byte_order_mark_is_not_part_of_a_header():
    assert cell_text("﻿BIOMASS_name") == "BIOMASS_name"
    # What a CSV with a BOM becomes after being opened and saved as .xlsx: the three BOM bytes as Latin-1 text.
    assert cell_text("ï»¿BIOMASS_name") == "BIOMASS_name"


def test_a_headerless_continuation_sheet_is_recognised_when_numbers_are_stored_as_text():
    header = ["name", "c", "h", "ash", "vm"]
    raw = _xlsx({"One": [header, ["a", "1.5", "2", "3", "4"]], "Two": [["b", "5.5", "6", "7", "8"]]})
    sheets, names = read_xlsx_sheets(raw, None, _err)
    table, label, roles = assemble_sheets(sheets, names, None, _score)
    assert label == "One + Two" and [r[0] for r in table] == ["name", "a", "b"]


def test_a_second_sheet_with_the_same_header_or_no_header_is_appended_and_a_different_one_is_reported():
    header = ["name", "c", "h", "ash", "vm"]
    raw = _xlsx(
        {
            "One": [header, ["a", 1, 2, 3, 4]],
            "Two": [header, ["b", 5, 6, 7, 8], ["c", 9, 10, 11, 12]],  # same header
            "Three": [["d", 13, 14, 15, 16]],  # no header, same width
            "Other": [["sample", "temperature", "pressure"], ["x", 1, 2]],  # different structure
        }
    )
    sheets, names = read_xlsx_sheets(raw, None, _err)
    table, label, roles = assemble_sheets(sheets, names, None, _score)
    assert label == "One + Two + Three"
    assert [r[0] for r in table] == ["name", "a", "b", "c", "d"]
    assert [(r.sheet, r.src) for r in table][1:] == [("One", 2), ("Two", 2), ("Two", 3), ("Three", 1)]
    by_name = {r.name: r for r in roles}
    assert by_name["Two"].role == "continuation" and by_name["Two"].data_rows == 2
    assert by_name["Three"].role == "continuation" and by_name["Three"].header_rows == 0
    assert by_name["Other"].role == "not_combined" and "differs" in by_name["Other"].reason


def test_a_sheet_chosen_by_the_user_is_imported_alone_and_the_rest_are_listed():
    raw = _xlsx({"One": [["name", "c"], ["a", 1]], "Two": [["name", "c"], ["b", 2]]})
    sheets, names = read_xlsx_sheets(raw, "Two", _err)
    table, label, roles = assemble_sheets(sheets, names, "Two", _score)
    assert label == "Two" and [r[0] for r in table] == ["name", "b"]
    assert {r.name: r.role for r in roles} == {"One": "not_selected", "Two": "primary"}


def test_an_unknown_sheet_is_refused_with_the_available_names():
    raw = _xlsx({"One": [["name"], ["a"]]})
    with pytest.raises(CharacterizationError) as e:
        read_xlsx_sheets(raw, "Missing", _err)
    assert "One" in e.value.message


def test_a_group_title_row_above_the_header_is_skipped():
    table = [["", "Ultimate analysis (wt.%, dry basis)", ""], ["name", "c", "ash"], ["a", 1, 2]]
    assert detect_header_index(table, _score, True) == 1
    assert detect_header_index(table, _score, False) == 0


def test_labels_jammed_into_one_cell_are_split_when_the_data_width_agrees():
    # Like a published table: "Volatile matterFixed carbonTemperature (°C)" is three headers, and so is the last cell.
    header = ["C", "H", "Volatile matterFixed carbonTemperature (°C)", "S/B", "Tar (g/Nm3)Gas (Nm3/kg) Char (g/kg)"]
    body = [[48.9, 5.4, 79.9, 14.5, 700.0, 1.2, 94.1, 0.9, 175.0, "10.1016/j.energy.2012.06.016"]] * 3
    fixed, notes = repair_header(header, body)
    assert fixed == [
        "C",
        "H",
        "Volatile matter",
        "Fixed carbon",
        "Temperature (°C)",
        "S/B",
        "Tar (g/Nm3)",
        "Gas (Nm3/kg)",
        "Char (g/kg)",
        "DOI",
    ]
    assert any("held 3 labels" in n and "please confirm" in n for n in notes)
    assert any('labelled "DOI"' in n for n in notes)


def test_a_cell_followed_by_blank_cells_may_hold_identifiers_separated_by_spaces():
    header = [
        "BIOMASS_na BIOMASS_name BIOMASS",
        "",
        "",
        "ORIGIN",
        "HHVbiom (MJ/kg T (K)",
        "SR",
        "ash (%)",
        "",
        "REFERENCE",
    ]
    body = [["almond hulls", "almond hulls (ALH)", "ALH", "fruit", 18.77, 1173, 0.25, 6.18, "https://phyllis.nl/"]] * 3
    fixed, notes = repair_header(header, body)
    assert fixed[:3] == ["BIOMASS_na", "BIOMASS_name", "BIOMASS"]
    assert fixed[3:] == [
        "ORIGIN",
        "HHVbiom (MJ/kg",
        "T (K)",
        "SR",
        "ash (%)",
        "REFERENCE",
    ]  # the stray blank cell dropped
    assert any("blank header cell" in n for n in notes)


def test_a_header_that_cannot_be_made_to_agree_with_the_data_is_left_as_written():
    header = ["Volatile matterFixed carbon", "Ash"]  # would give 3 labels
    body = [[1, 2, 3, 4, 5]] * 3  # but the data has 5 columns
    fixed, notes = repair_header(header, body)
    assert fixed[:2] == ["Volatile matterFixed carbon", "Ash"] and fixed[2:] == ["", "", ""]
    assert any("left as written" in n for n in notes)


def test_unlabeled_columns_are_kept_and_never_named_without_proof():
    fixed, notes = repair_header(["a", "b"], [[1, 2, "x", 4], [5, 6, "y", 8]])
    assert fixed == ["a", "b", "", ""]
    assert any("Column(s) 3, 4" in n for n in notes)
    assert (
        infer_label_from_values(["10.1021/ie00005a006", "10.4081/jae.2013.358", "10.1016/j.energy.2012.06.016"])
        == "DOI"
    )
    assert infer_label_from_values(["10.1021/ie00005a006", "no", "10.4081/jae.2013.358"]) is None
