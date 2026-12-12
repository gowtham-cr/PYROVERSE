"""Reading uploaded tables (CSV, .xlsx, .xls) with full row provenance (M0 dataset management).

What this module guarantees, so the import never loses data silently:

* every row carries its original row number in its worksheet (or line in the CSV) and the worksheet name;
* every skipped blank row is counted, and every worksheet is accounted for: combined with the main table, or
  reported as not combined with the reason;
* Excel sheets are read by their real extent. Some files declare a smaller sheet size than they hold (for example
  ``A1:B62`` for 20 columns), which makes a size-trusting reader drop the other columns;
* a header that has fewer cells than the data has columns is repaired only when the repair can be checked against the
  data (cell counts, content pattern), and every repair is reported as a note for the user to confirm. Nothing is
  guessed otherwise: unlabeled columns keep their position and show as "Column N".

No scientific value is read, changed or estimated here.
"""

from __future__ import annotations

import csv
import io
import re
from collections.abc import Callable, Sequence
from dataclasses import dataclass, field
from typing import Any

import openpyxl
import xlrd

BOM = "﻿"
# The UTF-8 byte-order mark read as Latin-1 text: what a CSV with a BOM becomes when it is opened and saved as .xlsx.
MOJIBAKE_BOM = "ï»¿"
_NUMBER = re.compile(r"^[+-]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?$")


def _strip_bom(text: str) -> str:
    text = text.strip()
    while text.startswith((BOM, MOJIBAKE_BOM)):
        text = text[len(MOJIBAKE_BOM) :] if text.startswith(MOJIBAKE_BOM) else text[1:]
        text = text.strip()
    return text


class Row(list):
    """A table row that remembers its origin: 1-based row number in its sheet (or line in the CSV) and sheet name."""

    __slots__ = ("src", "sheet")

    def __init__(self, values: Sequence[Any] = (), src: int | None = None, sheet: str | None = None) -> None:
        super().__init__(values)
        self.src = src
        self.sheet = sheet


def is_blank_row(row: Sequence[Any]) -> bool:
    return all(c is None or (isinstance(c, str) and _strip_bom(c) == "") for c in row)


def cell_text(c: Any) -> str:
    """Header-style text of a cell: no BOM, no surrounding whitespace, whole numbers without a decimal point."""
    if c is None:
        return ""
    if isinstance(c, float) and c.is_integer():
        return str(int(c))
    return _strip_bom(str(c))


def trimmed(row: Sequence[Any]) -> list[Any]:
    out = list(row)
    while out and (out[-1] is None or (isinstance(out[-1], str) and _strip_bom(out[-1]) == "")):
        out.pop()
    return out


@dataclass
class SheetData:
    name: str
    rows: list[Row]
    rows_read: int  # physical rows read, blank ones included
    blank_rows: int


@dataclass
class SheetRole:
    name: str
    role: str  # primary | continuation | not_combined | not_selected
    rows_read: int = 0
    blank_rows: int = 0
    header_rows: int = 0
    data_rows: int = 0
    reason: str | None = None


# ---- Reading ---------------------------------------------------------------------------------------------------------


def read_csv_rows(text_bytes: bytes, decode_error: Callable[[str], Exception]) -> SheetData:
    """CSV rows with their physical line numbers. Comma, semicolon or tab delimited."""
    try:
        text = text_bytes.decode("utf-8-sig")
    except UnicodeDecodeError as e:
        raise decode_error("CSV file must be UTF-8 encoded") from e

    def _read(delimiter: str) -> tuple[list[Row], int, int]:
        reader = csv.reader(io.StringIO(text, newline=""), delimiter=delimiter, strict=True)
        rows: list[Row] = []
        blank = 0
        read = 0
        for values in reader:
            read += 1
            if is_blank_row(values):
                blank += 1
                continue
            rows.append(Row(values, src=reader.line_num, sheet=None))
        return rows, read, blank

    try:
        rows, read, blank = _read(",")
    except csv.Error as e:
        raise decode_error(f"CSV syntax error: {e}") from e
    if rows and len(rows[0]) == 1:
        first = str(rows[0][0])
        for delim in (";", "\t"):
            if delim in first:
                try:
                    alt, a_read, a_blank = _read(delim)
                except csv.Error:
                    continue
                if alt and len(alt[0]) > 1:
                    return SheetData("", alt, a_read, a_blank)
    return SheetData("", rows, read, blank)


def _load_xlsx_sheet(ws: Any, name: str) -> SheetData:
    # Read-only worksheets trust the declared dimension; files that declare less than they hold lose columns.
    if hasattr(ws, "reset_dimensions"):
        ws.reset_dimensions()
    rows: list[Row] = []
    blank = 0
    read = 0
    for i, raw in enumerate(ws.iter_rows(values_only=True), start=1):
        read += 1
        values = list(raw)
        if is_blank_row(values):
            blank += 1
            continue
        rows.append(Row(values, src=i, sheet=name))
    return SheetData(name, rows, read, blank)


def read_xlsx_sheets(
    raw: bytes, only: str | None, error: Callable[[str, str], Exception]
) -> tuple[list[SheetData], list[str]]:
    try:
        wb = openpyxl.load_workbook(io.BytesIO(raw), read_only=True, data_only=True)
    except Exception as e:  # noqa: BLE001
        raise error("file", f"Could not read Excel (.xlsx) workbook: {type(e).__name__}") from e
    try:
        names = [ws.title for ws in wb.worksheets]
        if not names:
            raise error("file", "The workbook contains no sheets.")
        if only is not None and only not in names:
            raise error("sheet_name", f'Sheet "{only}" not found; available: {", ".join(names)}')
        return [_load_xlsx_sheet(wb[n], n) for n in names if only is None or n == only], names
    finally:
        wb.close()


def read_xls_sheets(
    raw: bytes, only: str | None, error: Callable[[str, str], Exception]
) -> tuple[list[SheetData], list[str]]:
    try:
        wb = xlrd.open_workbook(file_contents=raw)
    except Exception as e:  # noqa: BLE001
        raise error("file", f"Could not read legacy Excel (.xls) workbook: {type(e).__name__}") from e
    names = list(wb.sheet_names())
    if not names:
        raise error("file", "The workbook contains no sheets.")
    if only is not None and only not in names:
        raise error("sheet_name", f'Sheet "{only}" not found; available: {", ".join(names)}')
    out: list[SheetData] = []
    for name in names:
        if only is not None and name != only:
            continue
        ws = wb.sheet_by_name(name)
        rows: list[Row] = []
        blank = 0
        for r in range(ws.nrows):
            values: list[Any] = []
            for c in range(ws.ncols):
                cell = ws.cell(r, c)
                if cell.ctype in (xlrd.XL_CELL_EMPTY, xlrd.XL_CELL_BLANK):
                    values.append(None)
                elif cell.ctype == xlrd.XL_CELL_BOOLEAN:
                    values.append(bool(cell.value))
                elif cell.ctype == xlrd.XL_CELL_NUMBER:
                    values.append(float(cell.value))
                else:
                    values.append(str(cell.value))
            if is_blank_row(values):
                blank += 1
                continue
            rows.append(Row(values, src=r + 1, sheet=name))
        out.append(SheetData(name, rows, ws.nrows, blank))
    return out, names


# ---- Header detection ------------------------------------------------------------------------------------------------


def detect_header_index(table: Sequence[Sequence[Any]], score: Callable[[list[Any]], int], detect: bool) -> int:
    """Index of the header row. With detection on, a title or group row above the real header is skipped."""
    if not detect or len(table) < 2:
        return 0
    row0_score = score(list(table[0]))
    if row0_score >= 3:
        return 0
    row0_non_empty = sum(1 for c in table[0] if cell_text(c) != "")
    best_idx, best_score = 0, row0_score
    for r_i in range(1, min(6, len(table) - 1)):
        cand = score(list(table[r_i]))
        cand_non_empty = sum(1 for c in table[r_i] if cell_text(c) != "")
        if cand >= 4 and cand > best_score and cand_non_empty >= row0_non_empty:
            best_idx, best_score = r_i, cand
    return best_idx


# ---- Combining worksheets --------------------------------------------------------------------------------------------


def _signature(row: Sequence[Any]) -> tuple[str, ...]:
    return tuple(cell_text(c).lower() for c in trimmed(row))


def _looks_like_data(row: Sequence[Any], width: int) -> bool:
    cells = trimmed(row)
    if len(cells) < max(2, width - 1) or len(cells) > width + 1:
        return False
    # Some workbooks store every number as text, so numeric-looking text counts as a number.
    numeric = sum(
        1
        for c in cells
        if (isinstance(c, (int, float)) and not isinstance(c, bool))
        or (isinstance(c, str) and bool(_NUMBER.match(c.strip())))
    )
    return numeric / len(cells) >= 0.4


def assemble_sheets(
    sheets: list[SheetData],
    all_names: list[str],
    selected: str | None,
    score: Callable[[list[Any]], int],
) -> tuple[list[Row], str | None, list[SheetRole]]:
    """One table from the worksheets: the main sheet, plus every sheet that continues it (same header, or no header
    and the same width). A sheet that does not fit is reported, never dropped silently. A sheet named by the user is
    imported alone."""
    roles: list[SheetRole] = []
    if selected is not None:
        sd = sheets[0]
        for n in all_names:
            if n != selected:
                roles.append(SheetRole(n, "not_selected", reason=f'Sheet "{selected}" was chosen explicitly.'))
        roles.append(SheetRole(sd.name, "primary", sd.rows_read, sd.blank_rows, data_rows=len(sd.rows)))
        return list(sd.rows), selected, roles

    def sheet_score(sd: SheetData) -> int:
        rows = sd.rows
        return max((score(list(r)) for r in rows[: min(6, max(len(rows) - 1, 0))]), default=0) if len(rows) >= 2 else 0

    primary = sheets[0]
    best = sheet_score(primary)
    if best < 4:
        for cand in sheets[1:]:
            sc = sheet_score(cand)
            if sc > best:
                primary, best = cand, sc
    table = list(primary.rows)
    p_idx = detect_header_index(table, score, True) if table else 0
    p_sig = _signature(table[p_idx]) if table else ()
    p_width = len(p_sig)
    names = [primary.name]
    pr = SheetRole(
        primary.name,
        "primary",
        primary.rows_read,
        primary.blank_rows,
        header_rows=p_idx + 1,
        data_rows=max(len(table) - p_idx - 1, 0),
    )
    roles.append(pr)
    for sd in sheets:
        if sd is primary:
            continue
        rows = sd.rows
        if not rows:
            roles.append(
                SheetRole(sd.name, "not_combined", sd.rows_read, sd.blank_rows, reason="The sheet has no data.")
            )
            continue
        c_idx = detect_header_index(rows, score, True)
        if _signature(rows[c_idx]) == p_sig and p_sig:
            body = rows[c_idx + 1 :]
            table.extend(body)
            names.append(sd.name)
            roles.append(
                SheetRole(
                    sd.name,
                    "continuation",
                    sd.rows_read,
                    sd.blank_rows,
                    header_rows=c_idx + 1,
                    data_rows=len(body),
                    reason="Same header as the main sheet; its rows are appended.",
                )
            )
        elif score(list(rows[0])) < 3 and _looks_like_data(rows[0], p_width):
            table.extend(rows)
            names.append(sd.name)
            roles.append(
                SheetRole(
                    sd.name,
                    "continuation",
                    sd.rows_read,
                    sd.blank_rows,
                    header_rows=0,
                    data_rows=len(rows),
                    reason=(
                        f"No header row; the {len(trimmed(rows[0]))} columns match the main sheet "
                        f'"{primary.name}", so its rows are appended.'
                    ),
                )
            )
        else:
            roles.append(
                SheetRole(
                    sd.name,
                    "not_combined",
                    sd.rows_read,
                    sd.blank_rows,
                    data_rows=len(rows),
                    reason=(
                        f'Structure differs from the main sheet "{primary.name}" (different header). '
                        "Not imported with it: choose this sheet to import it on its own."
                    ),
                )
            )
    label = " + ".join(names) if len(names) > 1 else primary.name
    return table, label, roles


# ---- Header repair ---------------------------------------------------------------------------------------------------

# A boundary inside one cell that holds several labels: lowercase, digit or closing bracket directly followed by a
# capitalised word ("matterFixed", "(°C)Gas"), ")" and a space before a capitalised word, or a space before a single
# capital letter and an opening bracket ("kg T (K)").
_BOUNDARY = re.compile(r"(?<=[a-z0-9\]°%])(?=[A-Z][a-z(])|(?<=\))\s*(?=[A-Z][a-z(])|\s+(?=[A-Z]\s*\()")
_IDENT = re.compile(r"^[A-Za-z0-9_]+$")
_DOI = re.compile(r"^10\.\d{4,9}/\S+$")
_URL = re.compile(r"^https?://", re.IGNORECASE)


def _split_cell(text: str, followers_blank: int) -> list[str] | None:
    """The labels inside one header cell, or None when the cell holds a single label. A cell followed by blank cells
    (the remains of a merged cell) may also hold identifier-like words separated by spaces."""
    parts = [p.strip() for p in _BOUNDARY.split(text) if p and p.strip()]
    if len(parts) >= 2:
        return parts
    if followers_blank >= 1 and "(" not in text:
        words = text.split()
        if len(words) == followers_blank + 1 and all(_IDENT.match(w) for w in words):
            return words
    return None


def infer_label_from_values(values: Sequence[Any]) -> str | None:
    """A label for an unlabeled column, only when its values prove what it is (a DOI or a link)."""
    vals = [cell_text(v) for v in values if cell_text(v) != ""]
    if len(vals) < 3:
        return None
    if sum(bool(_DOI.match(v)) for v in vals) / len(vals) >= 0.9:
        return "DOI"
    if sum(bool(_URL.match(v)) for v in vals) / len(vals) >= 0.9:
        return "Reference (link)"
    return None


def repair_header(header_cells: Sequence[Any], body: Sequence[Sequence[Any]]) -> tuple[list[str], list[str]]:
    """Header labels as wide as the data, and notes on every repair.

    Returns ``(header, notes)``. ``header`` has one entry per data column; an entry is "" when the column has no
    label (it is shown as "Column N" and can be mapped by hand). The header is widened or realigned only when the
    result is checked against the data: labels split out of one cell must account for the data width exactly, and an
    inferred label (DOI, link) needs the column's values to match. Otherwise nothing is changed and a note says why.
    """
    cells = [cell_text(c) for c in header_cells]
    while cells and cells[-1] == "":
        cells.pop()
    width = max((len(trimmed(r)) for r in body), default=0)
    width = max(width, len(cells))
    notes: list[str] = []
    if len(cells) == width and all(cells):
        return cells, notes

    def column(j: int) -> list[Any]:
        return [r[j] if j < len(r) else None for r in body]

    # 1. Cells that hold several labels.
    out: list[str] = []
    split_notes: list[str] = []
    i = 0
    while i < len(cells):
        text = cells[i]
        followers = 0
        while i + 1 + followers < len(cells) and cells[i + 1 + followers] == "":
            followers += 1
        parts = _split_cell(text, followers) if text else None
        if parts:
            used_blank = min(followers, len(parts) - 1)
            out.extend(parts)
            split_notes.append(f'header cell {i + 1} "{text}" held {len(parts)} labels: {" | ".join(parts)}')
            i += 1 + used_blank
        else:
            out.append(text)
            i += 1
    candidate = out
    if len(candidate) > width:
        # Blank header cells between labels that have no data column (stray remains of merged cells) are dropped,
        # only if that makes the header exactly as wide as the data.
        blanks = [k for k, t in enumerate(candidate) if t == "" and k < len(candidate) - 1]
        extra = len(candidate) - width
        if 0 < extra <= len(blanks):
            for k in reversed(blanks[:extra]):
                candidate = candidate[:k] + candidate[k + 1 :]
            split_notes.append(f"{extra} blank header cell(s) with no data column were dropped")

    # 2. Columns still missing a label at the end are named only when their values prove it (a DOI, a link).
    header = candidate + [""] * max(0, width - len(candidate))
    inferred: list[str] = []
    for j in range(len(candidate) if split_notes else 0, width):
        if header[j] == "":
            label = infer_label_from_values(column(j))
            if label:
                header[j] = label
                inferred.append(_inferred_note(j, label))

    # 3. A split is kept only if the result agrees with the data: as wide as the data, every column labelled.
    agrees = len(candidate) == width or all(header[j] for j in range(len(candidate), width))
    if split_notes and not agrees:
        notes.append(
            "A header cell appears to hold several labels ("
            + "; ".join(split_notes)
            + f") but splitting them does not match the {width} data columns, so the header was left as written. "
            "Map the columns by hand."
        )
        header = cells + [""] * (width - len(cells))
        inferred = []
        for j in range(len(cells), width):
            label = infer_label_from_values(column(j))
            if label:
                header[j] = label
                inferred.append(_inferred_note(j, label))
    repairs = [*split_notes, *inferred] if (agrees or not split_notes) else inferred
    if repairs:
        notes.append(
            "Header repaired so labels and data columns agree (please confirm the mapping): " + "; ".join(repairs) + "."
        )
    unlabeled = [j + 1 for j, t in enumerate(header) if t == ""]
    if unlabeled:
        cols = ", ".join(map(str, unlabeled))
        notes.append(f'Column(s) {cols} have no header and are shown as "Column N"; map them by hand if needed.')
    return header, notes


def _inferred_note(j: int, label: str) -> str:
    kind = "DOIs" if label == "DOI" else "links"
    return f'column {j + 1} has no header and its values are all {kind}: labelled "{label}"'


@dataclass
class TableAccounting:
    """What was read and what became of it. All numbers refer to rows of the uploaded file."""

    sheets: list[SheetRole] = field(default_factory=list)
    title_rows: list[str] = field(default_factory=list)
    header_notes: list[str] = field(default_factory=list)
    rows_read: int = 0
    blank_rows_skipped: int = 0
    header_rows: int = 0
    data_rows: int = 0
