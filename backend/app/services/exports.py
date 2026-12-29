"""Traceable PDF, Excel (.xlsx), and CSV report exports for M0–M8 workflows and individual simulation runs."""

from __future__ import annotations

import csv
import io
import math
import re
import textwrap
from datetime import UTC, datetime
from typing import Any

import openpyxl
from openpyxl.cell.cell import ILLEGAL_CHARACTERS_RE
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.worksheet.worksheet import Worksheet

from app.db.models import SimulationRun, WorkflowRun
from app.services import report_sections

# ---- Safe spreadsheet output --------------------------------------------------------------------------------------
# Names, citations and column titles come from users and uploaded files. A spreadsheet would run text such as
# "=HYPERLINK(...)" as a formula, and control characters make openpyxl refuse the whole workbook.

_FORMULA_START = re.compile(r"^(?:[=@\t\r]|[+-](?!(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?(?:[\s,]|$)))")


class _ReportSheet(Worksheet):
    """Worksheet whose appended text is always stored as text. Reports contain no formulas."""

    def append(self, iterable: Any) -> None:
        super().append([ILLEGAL_CHARACTERS_RE.sub("", v) if isinstance(v, str) else v for v in iterable])
        for cell in self[self._current_row] if self._cells else ():
            if cell.data_type == "f":
                cell.data_type = "s"


class _ReportWorkbook(openpyxl.Workbook):
    def __init__(self) -> None:
        super().__init__()
        self.active.__class__ = _ReportSheet

    def create_sheet(self, title: str | None = None, index: int | None = None) -> Worksheet:
        ws = super().create_sheet(title, index)
        ws.__class__ = _ReportSheet
        return ws


class _ReportCsv:
    """CSV writer that prefixes formula-like text with an apostrophe (OWASP); numbers, with or without unit, stay."""

    def __init__(self, buf: io.StringIO) -> None:
        self._writer = csv.writer(buf)

    def writerow(self, row: list[Any]) -> None:
        self._writer.writerow([f"'{v}" if isinstance(v, str) and _FORMULA_START.match(v) else v for v in row])


# ---- Pure-Python spec-compliant PDF 1.4 builder (zero native dependencies) ----------------------------------------


def _pdf_escape(text: str) -> str:
    # Map common scientific Unicode glyphs to Latin-1/ASCII-safe PDF WinAnsi equivalents
    replacements = {
        "°": " deg ",
        "₂": "2",
        "₃": "3",
        "₄": "4",
        "⁺": "+",
        "⁻": "-",
        "³": "3",
        "²": "2",
        "μ": "u",
        "µ": "u",
        "—": "-",
        "–": "-",
        "≥": ">=",
        "≤": "<=",
        "±": "+/-",
        "×": "x",
        "≈": "~=",
        "→": "->",
        "•": "*",
        "“": '"',
        "”": '"',
        "’": "'",
    }
    for src, dst in replacements.items():
        text = text.replace(src, dst)
    safe = text.encode("latin-1", errors="replace").decode("latin-1")
    return safe.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")


class _SimplePdfReport:
    """Clean multi-page A4 engineering PDF report writer (PDF 1.4, Helvetica family)."""

    PAGE_W = 595.0
    PAGE_H = 842.0
    MARGIN_X = 42.0
    TOP_Y = 790.0
    BOTTOM_Y = 52.0

    def __init__(self, title: str, subtitle: str) -> None:
        self.title = title
        self.subtitle = subtitle
        self.pages: list[list[str]] = []
        self._cur: list[str] = []
        self._y = self.TOP_Y
        self._new_page(first=True)

    def _new_page(self, first: bool = False) -> None:
        if self._cur:
            self.pages.append(self._cur)
        self._cur = []
        if first:
            # Dark navy engineering banner
            self._cur.append("0.04 0.08 0.16 rg")
            self._cur.append(f"0 {self.PAGE_H - 78:.1f} {self.PAGE_W:.1f} 78 re f")
            self._cur.append("0.24 0.62 1.00 rg")
            self._cur.append(f"0 {self.PAGE_H - 81:.1f} {self.PAGE_W:.1f} 3 re f")
            self._cur.append("1 1 1 rg")
            self._cur.append(
                f"BT /F2 15 Tf {self.MARGIN_X:.1f} {self.PAGE_H - 36:.1f} Td ({_pdf_escape(self.title)}) Tj ET"
            )
            self._cur.append("0.82 0.88 0.96 rg")
            self._cur.append(
                f"BT /F1 9 Tf {self.MARGIN_X:.1f} {self.PAGE_H - 56:.1f} Td ({_pdf_escape(self.subtitle[:105])}) Tj ET"
            )
            self._cur.append("0.1 0.12 0.16 rg")
            self._y = self.PAGE_H - 102.0
        else:
            self._cur.append("0.04 0.08 0.16 rg")
            self._cur.append(f"0 {self.PAGE_H - 32:.1f} {self.PAGE_W:.1f} 32 re f")
            self._cur.append("0.88 0.92 0.98 rg")
            self._cur.append(
                f"BT /F2 9 Tf {self.MARGIN_X:.1f} {self.PAGE_H - 21:.1f} Td ({_pdf_escape(self.title[:95])}) Tj ET"
            )
            self._cur.append("0.1 0.12 0.16 rg")
            self._y = self.PAGE_H - 54.0

    def _ensure_space(self, needed: float) -> None:
        if self._y - needed < self.BOTTOM_Y:
            self._new_page(first=False)

    def heading(self, text: str) -> None:
        self._ensure_space(28.0)
        self._y -= 6.0
        self._cur.append("0.08 0.18 0.34 rg")
        self._cur.append(f"{self.MARGIN_X:.1f} {self._y - 3:.1f} {self.PAGE_W - 2 * self.MARGIN_X:.1f} 17 re f")
        self._cur.append("1 1 1 rg")
        self._cur.append(f"BT /F2 10 Tf {self.MARGIN_X + 6:.1f} {self._y + 2:.1f} Td ({_pdf_escape(text[:92])}) Tj ET")
        self._cur.append("0.1 0.12 0.16 rg")
        self._y -= 18.0

    def paragraph(self, text: str, *, bold: bool = False, indent: float = 0.0) -> None:
        font = "/F2" if bold else "/F1"
        max_chars = max(40, int((self.PAGE_W - 2 * self.MARGIN_X - indent) / 4.8))
        for line in textwrap.wrap(text, width=max_chars) or [""]:
            self._ensure_space(13.0)
            self._cur.append(
                f"BT {font} 8.5 Tf {self.MARGIN_X + indent:.1f} {self._y:.1f} Td ({_pdf_escape(line)}) Tj ET"
            )
            self._y -= 12.0

    def kv_table(self, pairs: list[tuple[str, str]]) -> None:
        for k, v in pairs:
            self._ensure_space(14.0)
            k_str = _pdf_escape(k[:36])
            v_lines = textwrap.wrap(v, width=64) or ["—"]
            self._cur.append(f"BT /F2 8.5 Tf {self.MARGIN_X + 4:.1f} {self._y:.1f} Td ({k_str}:) Tj ET")
            self._cur.append(
                f"BT /F1 8.5 Tf {self.MARGIN_X + 185:.1f} {self._y:.1f} Td ({_pdf_escape(v_lines[0])}) Tj ET"
            )
            self._y -= 12.5
            for extra in v_lines[1:4]:
                self._ensure_space(12.5)
                self._cur.append(
                    f"BT /F1 8.5 Tf {self.MARGIN_X + 185:.1f} {self._y:.1f} Td ({_pdf_escape(extra)}) Tj ET"
                )
                self._y -= 12.5

    def simple_table(self, headers: list[str], rows: list[list[str]], col_widths: list[float] | None = None) -> None:
        usable = self.PAGE_W - 2 * self.MARGIN_X
        widths = col_widths or [usable / max(1, len(headers))] * len(headers)
        self._ensure_space(28.0)
        self._cur.append("0.91 0.94 0.98 rg")
        self._cur.append(f"{self.MARGIN_X:.1f} {self._y - 3:.1f} {usable:.1f} 14 re f")
        self._cur.append("0.08 0.14 0.24 rg")
        x = self.MARGIN_X + 3
        for h, w in zip(headers, widths, strict=False):
            max_c = max(6, int((w - 4) / 4.6))
            self._cur.append(f"BT /F2 8 Tf {x:.1f} {self._y + 1:.1f} Td ({_pdf_escape(h[:max_c])}) Tj ET")
            x += w
        self._y -= 15.0
        self._cur.append("0.12 0.14 0.18 rg")
        for r_idx, row in enumerate(rows):
            self._ensure_space(14.0)
            if r_idx % 2 == 1:
                self._cur.append("0.97 0.98 0.995 rg")
                self._cur.append(f"{self.MARGIN_X:.1f} {self._y - 3:.1f} {usable:.1f} 13 re f")
                self._cur.append("0.12 0.14 0.18 rg")
            x = self.MARGIN_X + 3
            for val, w in zip(row, widths, strict=False):
                max_c = max(6, int((w - 4) / 4.4))
                self._cur.append(f"BT /F1 7.8 Tf {x:.1f} {self._y:.1f} Td ({_pdf_escape(str(val)[:max_c])}) Tj ET")
                x += w
            self._y -= 13.0
        self._y -= 4.0

    def bar_chart(self, title: str, items: list[tuple[str, float | None]], unit: str) -> None:
        """Horizontal bar chart drawn with PDF vector operators; one bar per (label, value) of the saved results."""
        finite = [(lbl, v) for lbl, v in items if isinstance(v, (int, float)) and math.isfinite(v)]
        rows = [(str(lbl), float(v)) for lbl, v in finite]
        if not rows:
            return
        self._ensure_space(min(30.0 + 12.0 * len(rows), 220.0))
        self.paragraph(title, bold=True)
        label_w = 150.0
        x0 = self.MARGIN_X + label_w
        span = self.PAGE_W - 2 * self.MARGIN_X - label_w - 70.0
        vmax = max(abs(v) for _, v in rows) or 1.0
        for lbl, v in rows:
            self._ensure_space(12.0)
            w = max(0.5, span * abs(v) / vmax)
            self._cur.append("0.24 0.52 0.86 rg" if v >= 0 else "0.85 0.33 0.33 rg")
            self._cur.append(f"{x0:.1f} {self._y - 2:.1f} {w:.1f} 8.5 re f")
            self._cur.append("0.12 0.14 0.18 rg")
            self._cur.append(f"BT /F1 7.5 Tf {self.MARGIN_X + 2:.1f} {self._y:.1f} Td ({_pdf_escape(lbl[:34])}) Tj ET")
            value_text = _pdf_escape(f"{v:.4g} {unit}")
            self._cur.append(f"BT /F1 7.5 Tf {x0 + w + 4:.1f} {self._y:.1f} Td ({value_text}) Tj ET")
            self._y -= 12.0
        self._cur.append("0.55 0.6 0.68 RG 0.4 w")
        self._cur.append(f"{x0:.1f} {self._y + 9:.1f} m {x0:.1f} {self._y + 12.0 * len(rows) + 9:.1f} l S")
        self._y -= 6.0

    def build(self) -> bytes:
        if self._cur:
            self.pages.append(self._cur)
            self._cur = []
        total = len(self.pages)
        generated = datetime.now(UTC).strftime("%Y-%m-%d %H:%M UTC")
        for idx, ops in enumerate(self.pages, start=1):
            ops.append("0.45 0.50 0.58 rg")
            footer = f"PYROVERSE Engineering Report | Generated {generated} | Page {idx} of {total}"
            ops.append(f"BT /F1 7.5 Tf {self.MARGIN_X:.1f} 24.0 Td ({_pdf_escape(footer)}) Tj ET")

        # Assemble PDF 1.4 objects
        objects: list[bytes] = []
        # 1: Catalog, 2: Pages, 3: Helvetica, 4: Helvetica-Bold
        objects.append(b"<< /Type /Catalog /Pages 2 0 R >>")
        page_obj_nums = [5 + 2 * i for i in range(total)]
        kids = " ".join(f"{n} 0 R" for n in page_obj_nums)
        objects.append(f"<< /Type /Pages /Kids [{kids}] /Count {total} >>".encode("ascii"))
        objects.append(b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>")
        objects.append(b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>")

        for i, ops in enumerate(self.pages):
            page_num = 5 + 2 * i
            content_num = page_num + 1
            stream_bytes = "\n".join(ops).encode("latin-1", errors="replace")
            page_dict = (
                f"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 {self.PAGE_W:.0f} {self.PAGE_H:.0f}] "
                f"/Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents {content_num} 0 R >>"
            ).encode("ascii")
            content_obj = f"<< /Length {len(stream_bytes)} >>\nstream\n".encode("ascii") + stream_bytes + b"\nendstream"
            objects.append(page_dict)
            objects.append(content_obj)

        out = bytearray(b"%PDF-1.4\n%\xe2\xe3\xcf\xd3\n")
        offsets: list[int] = [0]
        for idx, obj in enumerate(objects, start=1):
            offsets.append(len(out))
            out.extend(f"{idx} 0 obj\n".encode("ascii"))
            out.extend(obj)
            out.extend(b"\nendobj\n")

        xref_pos = len(out)
        out.extend(f"xref\n0 {len(objects) + 1}\n".encode("ascii"))
        out.extend(b"0000000000 65535 f \n")
        for off in offsets[1:]:
            out.extend(f"{off:010d} 00000 n \n".encode("ascii"))
        out.extend(
            f"trailer\n<< /Size {len(objects) + 1} /Root 1 0 R >>\nstartxref\n{xref_pos}\n%%EOF\n".encode("ascii")
        )
        return bytes(out)


def _fmt(v: Any, digits: int = 3) -> str:
    if v is None:
        return "—"
    if isinstance(v, bool):
        return "Yes" if v else "No"
    if isinstance(v, (int, float)):
        return f"{v:.{digits}f}" if isinstance(v, float) else str(v)
    return str(v)


def _qstr(q: dict[str, Any] | None, digits: int = 3) -> str:
    if not isinstance(q, dict) or q.get("value") is None:
        return "—"
    unit = q.get("unit") or ""
    prov = q.get("provenance") or ""
    suffix = f" {unit}" if unit and unit != "1" else ""
    tag = " [est]" if "estimate" in prov else ""
    return f"{float(q['value']):.{digits}f}{suffix}{tag}"


# ---- Workflow Exports (PDF, XLSX, CSV) ----------------------------------------------------------------------------


def build_workflow_pdf(wf: WorkflowRun) -> bytes:
    ds = wf.dataset_summary or {}
    res = wf.results or {}
    summary = res.get("final_summary") or {}
    feedstocks = res.get("feedstocks") or []
    statuses = wf.module_statuses or []
    ml_cards = res.get("ml_model_cards") or []

    pdf = _SimplePdfReport(
        title="PYROVERSE End-to-End Engineering Report (M0-M8)",
        subtitle=f"{wf.name} | Source: {wf.filename} ({wf.file_format.upper()}) | Code: {wf.code_version}",
    )

    pdf.heading("1. Executive Summary & Dataset Provenance")
    pdf.kv_table(
        [
            ("Workflow ID", str(wf.id)),
            ("Status", wf.status),
            ("Source dataset", f"{wf.filename} ({wf.file_format.upper()}, {ds.get('file_size_bytes', 0)} bytes)"),
            ("SHA-256 checksum", wf.file_sha256 or "—"),
            ("Sheet name", wf.sheet_name or "Default / CSV"),
            (
                "Records validated",
                f"{ds.get('accepted_count', 0)} accepted / {ds.get('total_rows', 0)} total "
                f"({ds.get('rejected_count', 0)} rejected, {ds.get('invalid_count', 0)} invalid, "
                f"{ds.get('duplicate_count', 0)} duplicate)",
            ),
            (
                "Validation findings",
                f"{ds.get('critical_count', 0)} critical, {ds.get('warning_count', 0)} warnings, "
                f"{ds.get('info_count', 0)} info",
            ),
            (
                "Balance closure status",
                "All passed" if summary.get("all_balance_closures_passed") else "Review required",
            ),
            ("Primary 3D Twin Run ID", str(res.get("primary_twin_run_id") or "—")),
        ]
    )
    if summary.get("provenance_note"):
        pdf.paragraph(summary["provenance_note"])

    pdf.heading("2. M0-M8 Module Execution Status")
    pdf.simple_table(
        ["Module", "Status", "Time (s)", "Summary"],
        [
            [
                m.get("module", ""),
                m.get("status", ""),
                _fmt(m.get("elapsed_s"), 2),
                m.get("message", ""),
            ]
            for m in statuses
        ],
        col_widths=[52, 72, 52, 335],
    )
    report_sections.add_dataset_sections(pdf, wf)

    comp = res.get("comparison_table") or []
    if comp:
        pdf.heading("3. Multi-Feedstock Comparison Overview")
        pdf.simple_table(
            ["Feedstock", "VM db%", "Ash db%", "HHV MJ/kg", "M2 Char", "M4 CGE%", "M4 LHV", "M7 ML HHV"],
            [
                [
                    c.get("name", ""),
                    _fmt(c.get("volatile_matter_db_wt"), 1),
                    _fmt(c.get("ash_db_wt"), 1),
                    _fmt(c.get("hhv_db_mj_kg"), 2),
                    _fmt(c.get("m2_char_yield_daf"), 3),
                    _fmt(c.get("m4_cge_lhv_pct"), 1),
                    _fmt(c.get("m4_gas_lhv_mj_nm3"), 2),
                    _fmt(c.get("m7_ml_hhv_ult_mj_kg") or c.get("m7_ml_hhv_prox_mj_kg"), 2),
                ]
                for c in comp[:25]
            ],
            col_widths=[125, 48, 48, 60, 52, 56, 56, 66],
        )

    for fs in feedstocks[:12]:
        pdf.heading(f"Feedstock: {fs.get('name')} ({fs.get('feedstock_type') or 'Biomass'})")
        m1 = fs.get("m1") or {}
        m2 = fs.get("m2") or {}
        m3 = fs.get("m3") or {}
        m4 = fs.get("m4") or {}
        m5 = fs.get("m5") or {}
        m7 = fs.get("m7") or {}
        m8 = fs.get("m8") or {}

        char = m1.get("characterization") or {}
        prox_db = (char.get("proximate") or {}).get("db") or {}
        ult_db = (char.get("ultimate") or {}).get("db") or {}
        hv = char.get("heating_value") or {}
        yd = m2.get("yields_daf") or {}
        cd = m4.get("composition_dry") or {}

        pdf.kv_table(
            [
                (
                    "M1 Proximate (db)",
                    f"VM={_qstr(prox_db.get('volatile_matter'), 2)}, "
                    f"FC={_qstr(prox_db.get('fixed_carbon'), 2)}, Ash={_qstr(prox_db.get('ash'), 2)}",
                ),
                (
                    "M1 Ultimate (db)",
                    f"C={_qstr(ult_db.get('carbon'), 2)}, H={_qstr(ult_db.get('hydrogen'), 2)}, "
                    f"O={_qstr(ult_db.get('oxygen'), 2)}, N={_qstr(ult_db.get('nitrogen'), 2)}"
                    if ult_db
                    else "Not reported",
                ),
                (
                    "M1 HHV / LHV",
                    f"HHV_V(db)={_qstr((hv.get('hhv_constant_volume') or {}).get('db'), 2)}, "
                    f"LHV_P(db)={_qstr((hv.get('lhv_constant_pressure') or {}).get('db'), 2)} "
                    f"({fs.get('hhv_label', '')})",
                ),
                (
                    "M2 Pyrolysis (daf)",
                    f"Char={_qstr(yd.get('char'), 3)}, Bio-oil/Tar={_qstr(yd.get('tar'), 3)}, "
                    f"Gas={_qstr(yd.get('gas'), 3)}; "
                    f"Mass residual={_fmt(m2.get('mass_balance_residual_kg_h'), 6)} kg/h"
                    if m2.get("status") == "completed"
                    else m2.get("message", "—"),
                ),
                (
                    "M3 Flowsheet",
                    f"Route {m3.get('route')}: Mass in={_fmt(m3.get('mass_in_kg_h'), 2)} kg/h, "
                    f"Out={_fmt(m3.get('mass_out_kg_h'), 2)} kg/h, "
                    f"Checks passed={_fmt(m3.get('checks_passed'))}"
                    if m3.get("run_id")
                    else m3.get("message", "—"),
                ),
                (
                    "M4 Gasification",
                    f"Agent={m4.get('agent')}, T={_qstr(m4.get('temperature_c'), 1)}, "
                    f"H2={_fmt((cd.get('H2') or {}).get('value', 0) * 100, 1)}%, "
                    f"CO={_fmt((cd.get('CO') or {}).get('value', 0) * 100, 1)}%, "
                    f"CO2={_fmt((cd.get('CO2') or {}).get('value', 0) * 100, 1)}%, "
                    f"CH4={_fmt((cd.get('CH4') or {}).get('value', 0) * 100, 2)}%, "
                    f"Gas LHV={_qstr(m4.get('gas_lhv_mj_nm3'), 2)}, "
                    f"CGE(LHV)={_fmt((m4.get('cold_gas_efficiency_lhv') or {}).get('value', 0) * 100, 1)}%"
                    if m4.get("run_id")
                    else m4.get("message", "—"),
                ),
                (
                    "M5 Validation",
                    f"Closures passed={_fmt(m5.get('all_closures_passed'))}, "
                    f"Anomaly status={m5.get('anomaly_status', '—')}, Findings={m5.get('findings_count', 0)}",
                ),
                (
                    "M7 AI/ML HHV",
                    f"Ultimate ML={_fmt((m7.get('hhv_ultimate') or {}).get('hhv_mj_kg'), 2)} MJ/kg, "
                    f"Proximate ML={_fmt((m7.get('hhv_proximate') or {}).get('hhv_mj_kg'), 2)} MJ/kg "
                    "(provenance: ml_prediction)",
                ),
                (
                    "M8 Optimization",
                    (
                        f"Recommended: T={_fmt((m8.get('recommended_candidate') or {}).get('temperature_c'), 1)}"
                        " deg C, "
                        f"ER={_fmt((m8.get('recommended_candidate') or {}).get('equivalence_ratio'), 3)}, "
                        f"CGE={_fmt(((m8.get('recommended_candidate') or {}).get('cge') or 0) * 100, 2)}%, "
                        f"Q+={_fmt((m8.get('recommended_candidate') or {}).get('q_plus'), 3)} MJ/kg "
                        f"({m8.get('verified_count', 0)}/{m8.get('n_front', 0)} Pareto verified)"
                        if m8.get("recommended_candidate")
                        else m8.get("message", "—")
                    ),
                ),
            ]
        )

    if ml_cards:
        pdf.heading("4. M7 Trained ML Model Cards & Limitations")
        pdf.simple_table(
            ["Task", "Algorithm", "Dataset (rows)", "Test MAE", "Test R2", "90% Coverage"],
            [
                [
                    c.get("task_id", ""),
                    c.get("selected_algorithm", ""),
                    f"{c.get('dataset', '')} ({c.get('n_rows', '')})",
                    _fmt((c.get("test_metrics") or {}).get("mae"), 3),
                    _fmt((c.get("test_metrics") or {}).get("r2"), 3),
                    _fmt((c.get("conformal_90") or {}).get("empirical_coverage"), 3),
                ]
                for c in ml_cards
            ],
            col_widths=[90, 115, 130, 58, 55, 63],
        )

    report_sections.add_closing_sections(pdf, wf)
    return pdf.build()


def _style_sheet(ws: Any) -> None:
    header_fill = PatternFill(start_color="0F2440", end_color="0F2440", fill_type="solid")
    header_font = Font(color="FFFFFF", bold=True, size=10)
    ws.freeze_panes = "A2"
    for cell in ws[1]:
        cell.fill = header_fill
        cell.font = header_font
        cell.alignment = Alignment(horizontal="left", vertical="center")
    for col in ws.columns:
        col_letter = col[0].column_letter
        max_len = max((len(str(c.value or "")) for c in col), default=10)
        ws.column_dimensions[col_letter].width = min(max(max_len + 3, 12), 48)


def build_workflow_xlsx(wf: WorkflowRun) -> bytes:
    wb = _ReportWorkbook()
    ds = wf.dataset_summary or {}
    res = wf.results or {}
    summary = res.get("final_summary") or {}
    feedstocks = res.get("feedstocks") or []
    comp = res.get("comparison_table") or []
    statuses = wf.module_statuses or []
    ml_cards = res.get("ml_model_cards") or []

    # Sheet 1: Executive Summary
    ws = wb.active
    ws.title = "Executive_Summary"
    ws.append(["Field", "Value"])
    ws.append(["Workflow ID", str(wf.id)])
    ws.append(["Workflow Name", wf.name])
    ws.append(["Status", wf.status])
    ws.append(["Source File", wf.filename])
    ws.append(["Format", wf.file_format])
    ws.append(["File SHA-256", wf.file_sha256])
    ws.append(["Sheet", wf.sheet_name or ""])
    ws.append(["Code Version", wf.code_version])
    ws.append(["Total Rows", ds.get("total_rows", 0)])
    ws.append(["Accepted Feedstocks", ds.get("accepted_count", 0)])
    ws.append(["Rejected Rows", ds.get("rejected_count", 0)])
    ws.append(["Invalid Rows", ds.get("invalid_count", 0)])
    ws.append(["Duplicate Rows", ds.get("duplicate_count", 0)])
    ws.append(["All Balance Closures Passed", str(summary.get("all_balance_closures_passed"))])
    ws.append(["Primary 3D Twin Run ID", str(res.get("primary_twin_run_id") or "")])
    ws.append(["Provenance Note", summary.get("provenance_note", "")])
    ws.append([])
    ws.append(["Module", "Label", "Status", "Elapsed (s)", "Message"])
    for m in statuses:
        ws.append([m.get("module"), m.get("label"), m.get("status"), m.get("elapsed_s"), m.get("message")])
    _style_sheet(ws)

    # Sheet 2: Dataset Validation
    ws_val = wb.create_sheet("Dataset_Validation")
    ws_val.append(
        ["Sheet", "Line", "Sample Name", "Status", "HHV Label", "Unit Conversions", "Estimated Fields", "Detail"]
    )
    for r in ds.get("validation_rows") or []:
        ws_val.append(
            [
                r.get("sheet_name") or "",
                r.get("line"),
                r.get("name"),
                r.get("status"),
                r.get("hhv_label"),
                "; ".join(r.get("unit_conversions") or []),
                "; ".join(r.get("estimated_fields") or []),
                r.get("detail"),
            ]
        )
    _style_sheet(ws_val)

    # Sheet 3: Comparison M1-M8
    ws_cmp = wb.create_sheet("Comparison_M1_M8")
    if comp:
        keys = list(comp[0].keys())
        ws_cmp.append(keys)
        for row in comp:
            ws_cmp.append([row.get(k) for k in keys])
    else:
        ws_cmp.append(["message"])
        ws_cmp.append(["No validated feedstocks"])
    _style_sheet(ws_cmp)

    # Sheet 4: M1 Biomass
    ws_m1 = wb.create_sheet("M1_Biomass")
    ws_m1.append(
        [
            "Feedstock",
            "Run ID",
            "Moisture ar (wt%)",
            "VM db (wt%)",
            "FC db (wt%)",
            "Ash db (wt%)",
            "C db (wt%)",
            "H db (wt%)",
            "O db (wt%)",
            "N db (wt%)",
            "S db (wt%)",
            "H/C",
            "O/C",
            "Empirical Formula",
            "HHV_V db (MJ/kg)",
            "HHV Provenance",
            "LHV_P db (MJ/kg)",
        ]
    )
    for fs in feedstocks:
        m1 = fs.get("m1") or {}
        char = m1.get("characterization") or {}
        p_ar = (char.get("proximate") or {}).get("ar") or {}
        p_db = (char.get("proximate") or {}).get("db") or {}
        u_db = (char.get("ultimate") or {}).get("db") or {}
        ar = char.get("atomic_ratios") or {}
        hv = char.get("heating_value") or {}
        hhv_db = (hv.get("hhv_constant_volume") or {}).get("db") or {}
        lhv_db = (hv.get("lhv_constant_pressure") or {}).get("db") or {}
        ws_m1.append(
            [
                fs.get("name"),
                m1.get("run_id"),
                (p_ar.get("moisture") or {}).get("value"),
                (p_db.get("volatile_matter") or {}).get("value"),
                (p_db.get("fixed_carbon") or {}).get("value"),
                (p_db.get("ash") or {}).get("value"),
                (u_db.get("carbon") or {}).get("value"),
                (u_db.get("hydrogen") or {}).get("value"),
                (u_db.get("oxygen") or {}).get("value"),
                (u_db.get("nitrogen") or {}).get("value"),
                (u_db.get("sulfur") or {}).get("value"),
                (ar.get("H/C") or {}).get("value"),
                (ar.get("O/C") or {}).get("value"),
                char.get("empirical_formula"),
                hhv_db.get("value"),
                hhv_db.get("provenance"),
                lhv_db.get("value"),
            ]
        )
    _style_sheet(ws_m1)

    # Sheet 5: M2 Pyrolysis
    ws_m2 = wb.create_sheet("M2_Pyrolysis")
    ws_m2.append(
        [
            "Feedstock",
            "Status",
            "Run ID",
            "Char Yield (daf)",
            "Bio-oil/Tar Yield (daf)",
            "Gas Yield (daf)",
            "Char Flow (kg/h)",
            "Tar Flow (kg/h)",
            "Gas Flow (kg/h)",
            "Mass Residual (kg/h)",
        ]
    )
    for fs in feedstocks:
        m2 = fs.get("m2") or {}
        yd = m2.get("yields_daf") or {}
        fl = m2.get("flows_kg_h") or {}
        ws_m2.append(
            [
                fs.get("name"),
                m2.get("status"),
                m2.get("run_id"),
                (yd.get("char") or {}).get("value"),
                (yd.get("tar") or {}).get("value"),
                (yd.get("gas") or {}).get("value"),
                (fl.get("char") or {}).get("value"),
                (fl.get("tar") or {}).get("value"),
                (fl.get("gas") or {}).get("value"),
                m2.get("mass_balance_residual_kg_h"),
            ]
        )
    _style_sheet(ws_m2)

    # Sheet 6: M3 Flowsheet Streams
    ws_m3 = wb.create_sheet("M3_Flowsheet")
    ws_m3.append(
        [
            "Feedstock",
            "Route",
            "Stream ID",
            "Stream Name",
            "Kind",
            "Source",
            "Target",
            "Mass (kg/h)",
            "Temp (C)",
            "Energy (kW)",
            "Provenance",
        ]
    )
    for fs in feedstocks:
        m3 = fs.get("m3") or {}
        for s in m3.get("streams") or []:
            ws_m3.append(
                [
                    fs.get("name"),
                    m3.get("route"),
                    s.get("id"),
                    s.get("name"),
                    s.get("kind"),
                    s.get("source"),
                    s.get("target"),
                    s.get("mass_kg_h"),
                    s.get("temperature_c"),
                    s.get("energy_kw"),
                    s.get("provenance"),
                ]
            )
    _style_sheet(ws_m3)

    # Sheet 7: M4 Gasification
    ws_m4 = wb.create_sheet("M4_Gasification")
    ws_m4.append(
        [
            "Feedstock",
            "Status",
            "Run ID",
            "Agent",
            "Temp (C)",
            "ER",
            "H2 dry (mol%)",
            "CO dry (mol%)",
            "CO2 dry (mol%)",
            "CH4 dry (mol%)",
            "N2 dry (mol%)",
            "Dry Gas Yield (Nm3/kg)",
            "Gas LHV (MJ/Nm3)",
            "Carbon Conv (%)",
            "CGE LHV (%)",
            "Heat Duty (MJ/kg)",
        ]
    )
    for fs in feedstocks:
        m4 = fs.get("m4") or {}
        cd = m4.get("composition_dry") or {}
        ws_m4.append(
            [
                fs.get("name"),
                m4.get("status"),
                m4.get("run_id"),
                m4.get("agent"),
                (m4.get("temperature_c") or {}).get("value"),
                m4.get("equivalence_ratio"),
                ((cd.get("H2") or {}).get("value") or 0) * 100 if cd else None,
                ((cd.get("CO") or {}).get("value") or 0) * 100 if cd else None,
                ((cd.get("CO2") or {}).get("value") or 0) * 100 if cd else None,
                ((cd.get("CH4") or {}).get("value") or 0) * 100 if cd else None,
                ((cd.get("N2") or {}).get("value") or 0) * 100 if cd else None,
                (m4.get("gas_yield_dry_nm3_per_kg") or {}).get("value"),
                (m4.get("gas_lhv_mj_nm3") or {}).get("value"),
                ((m4.get("carbon_conversion") or {}).get("value") or 0) * 100 if m4.get("carbon_conversion") else None,
                ((m4.get("cold_gas_efficiency_lhv") or {}).get("value") or 0) * 100
                if m4.get("cold_gas_efficiency_lhv")
                else None,
                (m4.get("heat_duty_mj_per_kg") or {}).get("value"),
            ]
        )
    _style_sheet(ws_m4)

    # Sheet 8: M5 Engineering Validation
    ws_m5 = wb.create_sheet("M5_Validation")
    ws_m5.append(["Feedstock", "Run Kind", "Check Code", "Severity", "Category", "Message", "Metric", "Threshold"])
    for fs in feedstocks:
        m5 = fs.get("m5") or {}
        for an in m5.get("anomalies") or []:
            findings = an.get("findings") or []
            if not findings:
                ws_m5.append(
                    [fs.get("name"), an.get("run_kind"), "OK", "info", "closure", "No anomalies detected", None, None]
                )
            for f in findings:
                ws_m5.append(
                    [
                        fs.get("name"),
                        an.get("run_kind"),
                        f.get("code"),
                        f.get("severity"),
                        f.get("category"),
                        f.get("message"),
                        f.get("metric_value"),
                        f.get("threshold"),
                    ]
                )
    _style_sheet(ws_m5)

    # Sheet 9: M7 AI/ML
    ws_m7 = wb.create_sheet("M7_AI_ML")
    ws_m7.append(
        [
            "Feedstock",
            "Measured HHV db (MJ/kg)",
            "Ultimate ML HHV (MJ/kg)",
            "Ultimate ML 90% CI Low",
            "Ultimate ML 90% CI High",
            "Ultimate In-Domain",
            "Proximate ML HHV (MJ/kg)",
            "Proximate ML 90% CI Low",
            "Proximate ML 90% CI High",
            "Proximate In-Domain",
        ]
    )
    for fs in feedstocks:
        m7 = fs.get("m7") or {}
        u = m7.get("hhv_ultimate") or {}
        p = m7.get("hhv_proximate") or {}
        ws_m7.append(
            [
                fs.get("name"),
                m7.get("measured_hhv_db_mj_kg"),
                u.get("hhv_mj_kg"),
                u.get("lower_mj_kg"),
                u.get("upper_mj_kg"),
                u.get("in_domain"),
                p.get("hhv_mj_kg"),
                p.get("lower_mj_kg"),
                p.get("upper_mj_kg"),
                p.get("in_domain"),
            ]
        )
    if ml_cards:
        ws_m7.append([])
        ws_m7.append(["Model Task", "Algorithm", "Dataset", "SHA-256", "Test MAE", "Test R2", "90% Coverage"])
        for c in ml_cards:
            ws_m7.append(
                [
                    c.get("task_id"),
                    c.get("selected_algorithm"),
                    c.get("dataset"),
                    c.get("dataset_sha256"),
                    (c.get("test_metrics") or {}).get("mae"),
                    (c.get("test_metrics") or {}).get("r2"),
                    (c.get("conformal_90") or {}).get("empirical_coverage"),
                ]
            )
    _style_sheet(ws_m7)

    # Sheet 10: M8 Optimization
    ws_m8 = wb.create_sheet("M8_Optimization")
    ws_m8.append(
        [
            "Feedstock",
            "Study ID",
            "Agent",
            "Ordinal",
            "Temp (C)",
            "ER",
            "CGE (LHV)",
            "Q+ (MJ/kg)",
            "Gas LHV (MJ/Nm3)",
            "Carbon Conv",
            "Verified",
            "Flags",
        ]
    )
    for fs in feedstocks:
        m8 = fs.get("m8") or {}
        for p in m8.get("pareto_candidates") or []:
            ws_m8.append(
                [
                    fs.get("name"),
                    m8.get("study_id"),
                    m8.get("agent"),
                    p.get("ordinal"),
                    p.get("temperature_c"),
                    p.get("equivalence_ratio"),
                    p.get("cge"),
                    p.get("q_plus"),
                    p.get("gas_lhv_mj_nm3"),
                    p.get("carbon_conversion"),
                    p.get("verified"),
                    ", ".join(p.get("flags") or []),
                ]
            )
    _style_sheet(ws_m8)
    report_sections.add_xlsx_sheets(wb, wf, _style_sheet)

    buf = io.BytesIO()
    wb.save(buf)
    wb.close()
    return buf.getvalue()


def build_workflow_csv(wf: WorkflowRun) -> bytes:
    res = wf.results or {}
    comp = res.get("comparison_table") or []
    buf = io.StringIO()
    writer = _ReportCsv(buf)
    if comp:
        headers = ["workflow_id", "source_file", "file_sha256", *list(comp[0].keys())]
        writer.writerow(headers)
        for row in comp:
            writer.writerow([str(wf.id), wf.filename, wf.file_sha256, *[row.get(k) for k in comp[0].keys()]])
    else:
        writer.writerow(["workflow_id", "source_file", "status", "message"])
        writer.writerow([str(wf.id), wf.filename, wf.status, "No validated feedstocks"])
    return ("\ufeff" + buf.getvalue()).encode("utf-8")


# ---- Single-Run Exports (for ReportsPage /runs/{id}/export/{pdf|xlsx|csv}) ----------------------------------------


def _flatten_dict(d: Any, prefix: str = "") -> list[tuple[str, str]]:
    rows: list[tuple[str, str]] = []
    if isinstance(d, dict):
        if "value" in d and "unit" in d and "provenance" in d:
            rows.append((prefix, f"{d['value']} {d['unit']} [{d['provenance']}]"))
            return rows
        for k, v in d.items():
            key = f"{prefix}.{k}" if prefix else str(k)
            rows.extend(_flatten_dict(v, key))
    elif isinstance(d, list):
        if len(d) <= 10 and all(not isinstance(x, (dict, list)) for x in d):
            rows.append((prefix, ", ".join(str(x) for x in d)))
        else:
            rows.append((prefix, f"[{len(d)} items]"))
    else:
        rows.append((prefix, str(d) if d is not None else "—"))
    return rows


def build_run_pdf(run: SimulationRun) -> bytes:
    pdf = _SimplePdfReport(
        title=f"PYROVERSE Run Report — {run.name}",
        subtitle=f"Kind: {run.kind} | Model: {run.model_id} v{run.model_version} | Code: {run.code_version}",
    )
    pdf.heading("Run Metadata")
    pdf.kv_table(
        [
            ("Run ID", str(run.id)),
            ("Name", run.name),
            ("Kind", run.kind),
            ("Status", run.status),
            ("Model", f"{run.model_id} ({run.model_version})"),
            ("Code Version", run.code_version),
            ("Created At", run.created_at.isoformat() if run.created_at else "—"),
        ]
    )
    pdf.heading("Inputs")
    pdf.kv_table(_flatten_dict(run.inputs)[:60])
    pdf.heading("Computed Outputs (Traceable)")
    pdf.kv_table(_flatten_dict(run.outputs)[:100])
    return pdf.build()


def build_run_xlsx(run: SimulationRun) -> bytes:
    wb = _ReportWorkbook()
    ws = wb.active
    ws.title = "Metadata_and_Inputs"
    ws.append(["Section", "Parameter", "Value"])
    ws.append(["Metadata", "run_id", str(run.id)])
    ws.append(["Metadata", "name", run.name])
    ws.append(["Metadata", "kind", run.kind])
    ws.append(["Metadata", "model_id", run.model_id])
    ws.append(["Metadata", "model_version", run.model_version])
    ws.append(["Metadata", "code_version", run.code_version])
    for k, v in _flatten_dict(run.inputs):
        ws.append(["Input", k, v])
    _style_sheet(ws)

    ws_out = wb.create_sheet("Outputs")
    ws_out.append(["Metric", "Value"])
    for k, v in _flatten_dict(run.outputs):
        ws_out.append([k, v])
    _style_sheet(ws_out)

    buf = io.BytesIO()
    wb.save(buf)
    wb.close()
    return buf.getvalue()


def build_run_csv(run: SimulationRun) -> bytes:
    buf = io.StringIO()
    writer = _ReportCsv(buf)
    writer.writerow(["section", "parameter", "value"])
    writer.writerow(["metadata", "run_id", str(run.id)])
    writer.writerow(["metadata", "name", run.name])
    writer.writerow(["metadata", "kind", run.kind])
    writer.writerow(["metadata", "model_id", run.model_id])
    writer.writerow(["metadata", "model_version", run.model_version])
    writer.writerow(["metadata", "code_version", run.code_version])
    for k, v in _flatten_dict(run.inputs):
        writer.writerow(["input", k, v])
    for k, v in _flatten_dict(run.outputs):
        writer.writerow(["output", k, v])
    return ("\ufeff" + buf.getvalue()).encode("utf-8")
