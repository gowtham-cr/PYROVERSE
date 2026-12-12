# ruff: noqa: E501  (long report text)
"""Report sections built from a saved workflow (PDF and Excel): row accounting, the profile of a measured time series,
engineering charts, methods and equations, model versions, limitations and conclusions.

Every number comes from the saved workflow (``dataset_summary`` and ``results``). The methods text describes the
models PYROVERSE uses; it contains no sample values. Conclusions are computed from the saved results and say what the
data do and do not support.
"""

from __future__ import annotations

import math
from typing import Any

from app.db.models import WorkflowRun

METHODS: list[tuple[str, str]] = [
    (
        "M1 basis conversion (ASTM D3180)",
        "x_db = x_ar * 100 / (100 - M);  x_daf = x_db * 100 / (100 - A_db);  FC and O by difference only where not reported (flagged). Closure: proximate M + VM + FC + A = 100 +/- tolerance (ar) or VM + FC + A (db); ultimate C + H + N + S + O + A_db = 100 +/- tolerance (db). Rows that do not close are refused, never adjusted.",
    ),
    (
        "M1 heating value",
        "Measured HHV preferred. Optional estimate (labelled): Channiwala & Parikh (2002), HHV_db = 0.3491 C + 1.1783 H + 0.1005 S - 0.1034 O - 0.0151 N - 0.0211 A (MJ/kg, wt% db), within its published ranges only. LHV at constant pressure from HHV, hydrogen and moisture, with constants derived from thermochemical data (heating-value MSD section 7; not copied from ISO 18125, whose text was not available).",
    ),
    (
        "M2 pyrolysis kinetics",
        "Thurner, Mann & Beck (1980): three parallel first-order reactions wood -> gas, tar, char, k_i = A_i exp(-E_i / RT), solved along the temperature programme (BDF). Validity 300-450 deg C (warned outside 325-385 deg C). 'Tar' is the primary condensable volatile fraction, not a measured bio-oil yield.",
    ),
    (
        "M3 flowsheet",
        "Sequential-modular template routes A-D over the M1, M2 and M4 models; unit and plant mass balances (relative 1e-8) and energy balances (relative 1e-6 of the feed chemical energy).",
    ),
    (
        "M4 gasification",
        "0-D Gibbs free-energy minimization (H2, CO, CO2, CH4, H2O, N2, O2 + graphite) at 600-1200 deg C. ER = O2 supplied / stoichiometric O2. Cold gas efficiency CGE = (dry gas flow x gas LHV) / (fuel flow x fuel LHV). Equilibrium over-predicts H2 and under-predicts CH4 against experiments (see validation report m4-gasification-equilibrium.md).",
    ),
    (
        "M5 engineering checks",
        "Element (C, H, O, N, S, ash), mass and energy closure per unit and plant; physics-based anomaly checks. For measured time series: cell validity, time axis, gas-fraction closure (sum of measured species <= 100 % + 0.5), values below -0.5 flagged as impossible for a gas fraction, measurement-minus-reference bias, MAE and RMSE.",
    ),
    (
        "M7 machine learning",
        "Random forest (selected on grouped validation) on open curated HHV datasets; group-disjoint train/test split; 90 % split-conformal interval; applicability-domain check. Predictions are labelled ml_prediction and never replace a measured HHV.",
    ),
    (
        "M8 optimization",
        "NSGA-II (pymoo 0.6.2) over gasifier temperature and ER; objectives maximize CGE and minimize external heat Q+; every candidate re-evaluated by the physics models and audited by M5. Search acceptance (team decision 2026-12-08): IGD+(front, reference grid) <= r, the reference grid's own resolution. Search settings and saving candidates as runs still await team approval.",
    ),
]


MAX_BARS = 20  # bars per chart in the PDF; every value is in the Excel export

SAME_FOR_EVERY_FEEDSTOCK = {
    "m2_char_yield_daf": (
        "the M2 kinetics (Thurner, Mann & Beck 1980, one oak-sawdust study) do not depend on composition, so on a daf "
        "basis every feedstock gets the same yields at the same temperature programme; the feedstock changes the "
        "product flows only through its moisture and ash, and the energy balance through its heating value. Measured "
        "product yields are needed to compare feedstocks"
    ),
}


def _num(v: Any) -> float | None:
    if isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(float(v)):
        return float(v)
    return None


def _model_versions(results: Any) -> list[tuple[str, str]]:
    """Distinct (model_id, model_version) pairs found in the saved results."""
    found: set[tuple[str, str]] = set()

    def walk(x: Any, depth: int) -> None:
        if depth > 6:
            return
        if isinstance(x, dict):
            mid, ver = x.get("model_id"), x.get("model_version")
            if isinstance(mid, str) and isinstance(ver, str):
                found.add((mid, ver))
            for v in x.values():
                walk(v, depth + 1)
        elif isinstance(x, list):
            for v in x[:200]:
                walk(v, depth + 1)

    walk(results, 0)
    return sorted(found)


# ---- PDF -------------------------------------------------------------------------------------------------------------


def add_dataset_sections(pdf: Any, wf: WorkflowRun) -> None:
    ds = wf.dataset_summary or {}
    acc = ds.get("accounting") or None
    if acc:
        pdf.heading("Data accounting: every uploaded row")
        pdf.kv_table(
            [
                ("Rows read", f"{acc.get('rows_read', 0)} (blank rows skipped: {acc.get('blank_rows_skipped', 0)}, header rows: {acc.get('header_rows', 0)})"),
                ("Data rows", str(acc.get("data_rows", 0))),
                (
                    "Outcome",
                    f"{acc.get('accepted_rows', 0)} accepted, {acc.get('rejected_rows', 0)} rejected, {acc.get('invalid_rows', 0)} invalid, {acc.get('duplicate_rows', 0)} duplicate",
                ),
                ("Reconciled", "Yes: every data row has a result" if acc.get("reconciled") else "No: see validation findings"),
            ]
        )
        sheets = [s for s in acc.get("sheets") or [] if s.get("name")]
        if sheets:
            pdf.simple_table(
                ["Worksheet", "Use", "Rows read", "Data rows", "Note"],
                [[s.get("name", ""), s.get("role", ""), str(s.get("rows_read", 0)), str(s.get("data_rows", 0)), s.get("reason") or ""] for s in sheets],
                col_widths=[80, 70, 55, 55, 251],
            )
        for note in acc.get("header_notes") or []:
            pdf.paragraph(f"Header: {note}")
    prof = (wf.results or {}).get("timeseries_profile")
    if prof:
        _timeseries_pdf(pdf, prof)


def _timeseries_pdf(pdf: Any, prof: dict[str, Any]) -> None:
    pdf.heading("Measured time-series profile (measured data; no simulation)")
    t = prof.get("time") or {}
    pdf.kv_table(
        [
            ("Rows x columns", f"{prof.get('rows')} x {prof.get('columns_count')}"),
            ("Rows with every cell valid", str(prof.get("rows_complete"))),
            ("Rows with invalid cells", f"{prof.get('rows_with_invalid_cells')} ({prof.get('invalid_cells')} cells; kept as read, flagged)"),
            ("Time axis", f"{t.get('column', '-')}: {t.get('first')} to {t.get('last')}, step {t.get('median_step')} ({t.get('unit', 'unit not stated')})" if t else "No time column"),
            ("Assumption", t.get("assumption") or "-"),
        ]
    )
    pdf.simple_table(
        ["Severity", "Check", "Finding"],
        [[c.get("severity", ""), c.get("code", ""), c.get("message", "")] for c in prof.get("checks") or []],
        col_widths=[50, 95, 366],
    )
    cols = prof.get("columns") or []
    pdf.simple_table(
        ["Column", "Role", "Valid", "Invalid", "Min", "Mean", "Max"],
        [
            [
                c.get("name", ""),
                c.get("role", ""),
                str(c.get("numeric", 0)),
                str((c.get("missing_marker") or 0) + (c.get("text") or 0) + (c.get("empty") or 0)),
                _f(c.get("min")),
                _f(c.get("mean")),
                _f(c.get("max")),
            ]
            for c in cols
        ],
        col_widths=[150, 70, 45, 45, 65, 65, 71],
    )
    impossible = [(c.get("column", ""), float(c.get("count", 0))) for c in prof.get("checks") or [] if c.get("code") == "TS_GAS_IMPOSSIBLE"]
    if impossible:
        pdf.bar_chart("Values impossible for a gas fraction (below -0.5) per column", impossible, "cells")
    invalid = [(c.get("name", ""), float((c.get("missing_marker") or 0) + (c.get("text") or 0) + (c.get("empty") or 0))) for c in cols]
    if any(v for _, v in invalid):
        pdf.bar_chart("Invalid cells (NaN, text, empty) per column", [x for x in invalid if x[1] > 0], "cells")
    closure = prof.get("gas_closure") or []
    if closure:
        pdf.simple_table(
            ["Group", "Rows used", "Excluded", "Sum min", "Sum mean", "Sum max", "Over 100 %"],
            [[g.get("group", ""), str(g.get("rows_used")), str(g.get("rows_excluded")), _f(g.get("sum_min")), _f(g.get("sum_mean")), _f(g.get("sum_max")), str(g.get("rows_over_100"))] for g in closure],
            col_widths=[110, 60, 60, 65, 65, 65, 86],
        )
        pdf.bar_chart("Mean sum of the measured gas species per group", [(g.get("group", ""), g.get("sum_mean")) for g in closure], "%")
        pdf.paragraph(closure[0].get("assumption", ""))
    tracking = prof.get("tracking") or []
    if tracking:
        pdf.simple_table(
            ["Quantity (measurement - reference)", "Rows", "Bias", "MAE", "RMSE", "Max |error|"],
            [[x.get("quantity", ""), str(x.get("rows_used")), _f(x.get("bias")), _f(x.get("mae")), _f(x.get("rmse")), _f(x.get("max_abs"))] for x in tracking],
            col_widths=[170, 55, 70, 70, 70, 76],
        )


def _f(v: Any, nd: int = 4) -> str:
    x = _num(v)
    return "-" if x is None else f"{x:.{nd}g}"


def add_closing_sections(pdf: Any, wf: WorkflowRun) -> None:
    res = wf.results or {}
    comp = res.get("comparison_table") or []
    if comp:
        pdf.heading("Engineering graphs (saved results)")
        for key, title, unit in (
            ("hhv_db_mj_kg", "M1 higher heating value (dry basis) per feedstock", "MJ/kg"),
            ("m2_char_yield_daf", "M2 char yield per feedstock (kg/kg daf)", "kg/kg"),
            ("m4_cge_lhv_pct", "M4 cold gas efficiency (LHV) per feedstock", "%"),
            ("m4_h2_dry_mol_pct", "M4 dry H2 fraction per feedstock", "mol%"),
        ):
            items = [(str(c.get("name", "")), _num(c.get(key))) for c in comp]
            items = [(n, v) for n, v in items if v is not None]
            if len(items) > 1 and max(v for _, v in items) - min(v for _, v in items) < 1e-9:
                # Identical bars would suggest a comparison the model cannot make: say why the values are equal.
                why = SAME_FOR_EVERY_FEEDSTOCK.get(key, "the model gives the same value for every feedstock")
                pdf.paragraph(f"{title}: {items[0][1]:.4g} {unit} for all {len(items)} feedstocks; {why}.")
            elif items:
                shown = items[:MAX_BARS]
                label = title if len(items) <= MAX_BARS else f"{title} (first {MAX_BARS} of {len(items)}; all in the Excel export)"
                pdf.bar_chart(label, shown, unit)
    pdf.heading("Methods, equations and model versions")
    for name, text in METHODS:
        pdf.paragraph(name, bold=True)
        pdf.paragraph(text, indent=8)
    versions = _model_versions(res)
    pdf.kv_table(
        [("Code version", wf.code_version)]
        + [(mid, ver) for mid, ver in versions[:20]]
        + ([] if versions else [("Model versions", "No model output in this workflow")])
    )
    pdf.heading("Units, provenance and assumptions")
    pdf.paragraph(
        "Compositions in wt% with their basis (ar, db, daf); heating values in MJ/kg with basis and measurement condition; temperatures in deg C; flows in kg/h. Provenance labels: user_input (as uploaded), engineering_calculation (derived), estimated_correlation (opt-in correlation), ml_prediction (M7). Measured time-series values keep the file's units, which the file does not state; any assumption made to run a check is printed with that check."
    )
    pdf.heading("Limitations")
    for line in limitations(wf):
        pdf.paragraph(f"- {line}")
    pdf.heading("Conclusions")
    for line in conclusions(wf):
        pdf.paragraph(f"- {line}")


def limitations(wf: WorkflowRun) -> list[str]:
    """What this report cannot support: modules not run (with what they need), then the caveats of the models that ran."""
    out: list[str] = []
    ran: set[str] = set()
    for m in wf.module_statuses or []:
        mod, status, msg = m.get("module", ""), m.get("status"), str(m.get("message") or "")
        if status in ("blocked", "failed"):
            needs = msg.split("Needs ", 1)[1] if "Needs " in msg else msg
            out.append(f"{mod} {status}: needs {needs}" if "Needs " in msg else f"{mod} {status}: {msg}")
        elif status in ("completed", "warning"):
            ran.add(mod)
    if (wf.results or {}).get("timeseries_profile"):
        out.append("The file states no units; percentages (gas fractions) and hours (time) are assumptions printed with each check.")
        out.append("The checks describe the measured data; they validate no model. Comparing them with M4 needs the feedstock analysis and the plant's operating conditions.")
    if ran & {"M2", "M3", "M4"}:
        out.append("No model in this report is calibrated to the uploaded data.")
    if "M4" in ran:
        out.append("M4 equilibrium over-predicts H2 and under-predicts CH4 against independent experiments (Gil et al. 2022 comparison).")
    if "M2" in ran:
        out.append("M2 kinetics come from one oak-sawdust study (Thurner, Mann & Beck 1980); yields for other feedstocks are extrapolated and need measured product data for the energy balance.")
    if "M8" in ran:
        out.append("M8 results are verified against an exhaustive search of the same model, not against experiments; its search settings and saving candidates as runs await team approval.")
    out.append("The uploaded file itself is not stored; its SHA-256 identifies it.")
    return out


def conclusions(wf: WorkflowRun) -> list[str]:
    ds = wf.dataset_summary or {}
    res = wf.results or {}
    prof = res.get("timeseries_profile")
    out: list[str] = []
    if prof:
        out.append(f"The file is a measured plant time series: {prof.get('rows')} rows, {prof.get('rows_complete')} with every cell valid and {prof.get('rows_with_invalid_cells')} with invalid cells; every row is accounted for and none was changed.")
        imp = [c for c in prof.get("checks") or [] if c.get("code") == "TS_GAS_IMPOSSIBLE"]
        if imp:
            out.append(f"{len(imp)} gas column(s) contain values that cannot be gas fractions (up to {max(int(c.get('count', 0)) for c in imp)} cells per column, mostly a repeated code such as -25); these readings should be treated as sensor faults before any further use.")
        for g in prof.get("gas_closure") or []:
            out.append(f"In {g.get('group')}, the measured species add up to {_f(g.get('sum_min'))}-{_f(g.get('sum_max'))} % (mean {_f(g.get('sum_mean'))} %); the remainder is the species not measured.")
        out.append("No biomass simulation (M1-M4, M6-M8) can be run from this file: it has no feedstock name, proximate or ultimate analysis. Upload the feedstock analysis to run them.")
        return out
    comp = res.get("comparison_table") or []
    out.append(f"{ds.get('accepted_count', 0)} of {ds.get('total_rows', 0)} uploaded rows passed validation and were characterized; rows that failed closure or had missing required values are listed with their reasons and were not adjusted.")
    hhv = [v for v in (_num(c.get("hhv_db_mj_kg")) for c in comp) if v is not None]
    if hhv:
        out.append(f"Higher heating value (dry basis) ranges from {min(hhv):.2f} to {max(hhv):.2f} MJ/kg across the characterized feedstocks.")
    cge = [(str(c.get("name")), v) for c, v in ((c, _num(c.get("m4_cge_lhv_pct"))) for c in comp) if v is not None]
    if cge:
        best = max(cge, key=lambda x: x[1])
        out.append(f"At the configured gasification conditions, equilibrium cold gas efficiency ranges from {min(v for _, v in cge):.1f} to {best[1]:.1f} % (highest: {best[0]}); these are equilibrium limits, not plant predictions.")
    for fs in res.get("feedstocks") or []:
        rec = (fs.get("m8") or {}).get("recommended_candidate") or {}
        rec_cge, q_plus = _num(rec.get("cge")), _num(rec.get("q_plus"))
        if rec_cge is None:
            continue
        line = (
            f"M8 for {fs.get('name')}: recommended {_f(rec.get('temperature_c'))} deg C and ER {_f(rec.get('equivalence_ratio'), 3)}, "
            f"CGE {rec_cge * 100:.1f} % with external heat Q+ {_f(q_plus)} MJ/kg"
        )
        if rec_cge > 1:
            line += "; a CGE above 100 % is possible only because CGE counts the fuel's LHV alone and the external heat supplies the rest"
        out.append(line + ". The point is verified against the physics model, not against experiments.")
    blocked = [m.get("module") for m in wf.module_statuses or [] if m.get("status") in ("blocked", "failed")]
    if blocked:
        out.append(f"Modules not run for this dataset: {', '.join(blocked)} (reasons in the module table).")
    return out


# ---- Excel -----------------------------------------------------------------------------------------------------------


def add_xlsx_sheets(wb: Any, wf: WorkflowRun, style: Any) -> None:
    ds = wf.dataset_summary or {}
    acc = ds.get("accounting") or None
    if acc:
        ws = wb.create_sheet("Row_Accounting")
        ws.append(["Item", "Value"])
        for k in ("rows_read", "blank_rows_skipped", "header_rows", "data_rows", "accepted_rows", "rejected_rows", "invalid_rows", "duplicate_rows", "reconciled"):
            ws.append([k, acc.get(k)])
        ws.append([])
        ws.append(["Worksheet", "Use", "Rows read", "Blank rows", "Header rows", "Data rows", "Note"])
        for s in acc.get("sheets") or []:
            ws.append([s.get("name"), s.get("role"), s.get("rows_read"), s.get("blank_rows"), s.get("header_rows"), s.get("data_rows"), s.get("reason")])
        for t in acc.get("title_rows") or []:
            ws.append(["Title row", t])
        for n in acc.get("header_notes") or []:
            ws.append(["Header note", n])
        style(ws)
    prof = (wf.results or {}).get("timeseries_profile")
    if prof:
        ws = wb.create_sheet("Timeseries_Checks")
        ws.append(["Severity", "Check", "Finding", "Count"])
        for c in prof.get("checks") or []:
            ws.append([c.get("severity"), c.get("code"), c.get("message"), c.get("count")])
        style(ws)
        ws = wb.create_sheet("Timeseries_Columns")
        ws.append(["Column", "Role", "Unit", "Valid", "NaN markers", "Text", "Empty", "Min", "Mean", "Std", "Max"])
        for c in prof.get("columns") or []:
            ws.append([c.get("name"), c.get("role"), c.get("unit"), c.get("numeric"), c.get("missing_marker"), c.get("text"), c.get("empty"), c.get("min"), c.get("mean"), c.get("std"), c.get("max")])
        style(ws)
        ws = wb.create_sheet("Timeseries_Closure_Tracking")
        ws.append(["Group", "Species", "Rows used", "Rows excluded", "Sum min", "Sum mean", "Sum max", "Rows over 100 %", "Assumption"])
        for g in prof.get("gas_closure") or []:
            ws.append([g.get("group"), ", ".join(g.get("species") or []), g.get("rows_used"), g.get("rows_excluded"), g.get("sum_min"), g.get("sum_mean"), g.get("sum_max"), g.get("rows_over_100"), g.get("assumption")])
        ws.append([])
        ws.append(["Quantity", "Measurement", "Reference", "Rows used", "Bias", "MAE", "RMSE", "Max |error|", "Unit"])
        for t in prof.get("tracking") or []:
            ws.append([t.get("quantity"), t.get("measurement"), t.get("reference"), t.get("rows_used"), t.get("bias"), t.get("mae"), t.get("rmse"), t.get("max_abs"), t.get("unit")])
        style(ws)
    ws = wb.create_sheet("Methods_Limitations")
    ws.append(["Section", "Text"])
    for name, text in METHODS:
        ws.append([name, text])
    for mid, ver in _model_versions(wf.results or {}):
        ws.append([f"Model version: {mid}", ver])
    for line in limitations(wf):
        ws.append(["Limitation", line])
    for line in conclusions(wf):
        ws.append(["Conclusion", line])
    style(ws)
