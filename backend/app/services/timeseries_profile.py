# ruff: noqa: E501  (long user-facing message text)
"""Measured plant time series (syngas, methanation, sensor logs) in the M0 dataset workflow.

A time series is not a table of feedstock analyses: it has no sample name, no proximate or ultimate analysis and no
heating value, so the biomass models (M1–M4, M7, M8) cannot run on it, and PYROVERSE never invents those inputs. What
it can do is register the data, account for every row, and check the measurements themselves:

* cell-level data quality (NaN or text in numeric columns, empty cells, values a physical quantity cannot take);
* time axis (increasing, regular sampling);
* gas-fraction closure per sample point (the measured species cannot add up to more than 100 %);
* measurement against reference (set point) tracking error;
* frozen-sensor runs.

Nothing is changed, removed or filled in. Cells that are not valid numbers stay as read and are left out of the
statistics only, and every such cell is listed with its sheet and row number. Units are never assumed silently:
columns without a stated unit say so, and an assumption made to run a check is written next to that check.
"""

from __future__ import annotations

import math
import re
from collections import Counter
from collections.abc import Sequence
from typing import Any

import numpy as np

from app.services.import_tables import Row, cell_text

MISSING_MARKERS = {"nan", "n/a", "na", "#n/a", "null", "none", "-", "inf", "-inf", "+inf", "#div/0!", "#value!"}
GAS_TOKEN = re.compile(r"(^|_)(h2|co|co2|ch4|c2h4|c2h6|c3h8|n2|o2|h2s|nh3|ar)$", re.IGNORECASE)
_NUMBER = re.compile(r"^[+-]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?$")
#: Gas fractions below this are instrument noise around zero (info); further below they cannot be a fraction (warning).
NOISE_FLOOR = -0.5
#: A sum of measured species above 100 % by more than this is impossible (rounding and calibration noise allowed).
CLOSURE_TOLERANCE = 0.5
#: Rows listed per finding; the counts always cover every row.
MAX_LISTED = 20


def _role(name: str) -> str:
    n = name.strip().lower()
    if n in ("time", "t", "timestamp", "date", "datetime", "elapsed") or re.search(r"(^|_)(time|timestamp)$", n):
        return "time"
    if "reference" in n or n.endswith("_ref") or "setpoint" in n or "set_point" in n:
        return "reference"
    if "measurement" in n or n.endswith("_meas"):
        return "measurement"
    if GAS_TOKEN.search(n):
        return "gas_fraction"
    return "other"


def _stem(name: str) -> str:
    return re.sub(r"(?i)_?(measurement|reference|meas|ref|setpoint)$", "", name.strip())


def _classify(cell: Any) -> tuple[str, float]:
    """(kind, value): number | missing_marker | text | empty."""
    if cell is None or (isinstance(cell, str) and cell_text(cell) == ""):
        return "empty", math.nan
    if isinstance(cell, bool):
        return "text", math.nan
    if isinstance(cell, (int, float)):
        return ("number", float(cell)) if math.isfinite(float(cell)) else ("missing_marker", math.nan)
    s = cell_text(cell)
    if s.lower() in MISSING_MARKERS:
        return "missing_marker", math.nan
    if _NUMBER.match(s):
        return "number", float(s)
    return "text", math.nan


def _r(x: float | None, nd: int = 6) -> float | None:
    if x is None or not math.isfinite(x):
        return None
    return round(float(x), nd)


def _where(row: Row, fallback: int) -> dict[str, Any]:
    return {"sheet": getattr(row, "sheet", None), "row": getattr(row, "src", None) or fallback}


def build_profile(
    header: Sequence[str],
    body: Sequence[Row],
    *,
    sheet_label: str | None,
    header_notes: Sequence[str] = (),
) -> dict[str, Any]:
    """Row accounting, data-quality checks and statistics of a measured time series. Pure; never modifies the data."""
    names = [h if h else f"Column {i + 1}" for i, h in enumerate(header)]
    n_rows, n_cols = len(body), len(names)
    values = np.full((n_rows, n_cols), np.nan)
    kinds = np.empty((n_rows, n_cols), dtype="U14")
    for i, row in enumerate(body):
        for j in range(n_cols):
            kind, v = _classify(row[j] if j < len(row) else None)
            kinds[i, j] = kind
            values[i, j] = v
    finite = np.isfinite(values)
    bad = ~finite
    row_complete = finite.all(axis=1)
    roles = [_role(n) for n in names]
    checks: list[dict[str, Any]] = []

    def check(code: str, severity: str, message: str, **extra: Any) -> None:
        checks.append({"code": code, "severity": severity, "message": message, **extra})

    # ---- columns ----------------------------------------------------------------------------------------------------
    columns: list[dict[str, Any]] = []
    for j, name in enumerate(names):
        col = values[:, j]
        ok = col[finite[:, j]]
        counts = Counter(kinds[:, j].tolist())
        columns.append(
            {
                "index": j,
                "name": name,
                "role": roles[j],
                "unit": "not stated in the file",
                "numeric": int(counts.get("number", 0)),
                "missing_marker": int(counts.get("missing_marker", 0)),
                "text": int(counts.get("text", 0)),
                "empty": int(counts.get("empty", 0)),
                "min": _r(float(ok.min())) if ok.size else None,
                "mean": _r(float(ok.mean())) if ok.size else None,
                "std": _r(float(ok.std())) if ok.size else None,
                "max": _r(float(ok.max())) if ok.size else None,
            }
        )

    # ---- rows and cells ---------------------------------------------------------------------------------------------
    bad_rows = np.flatnonzero(~row_complete)
    listed = []
    for i in bad_rows[:MAX_LISTED]:
        cols = np.flatnonzero(bad[i])
        listed.append(
            {
                **_where(body[i], int(i) + 2),
                "cells": [
                    {"column": names[j], "value": cell_text(body[i][j]) if j < len(body[i]) else ""} for j in cols
                ],
            }
        )
    n_bad_cells = int(bad.sum())
    if n_bad_cells:
        check(
            "TS_INVALID_CELLS",
            "warning",
            f"{n_bad_cells} cell(s) in {bad_rows.size} row(s) are not valid numbers (NaN, text or empty). They are kept as "
            "read and left out of the statistics and checks; none was replaced.",
            count=n_bad_cells,
            rows=int(bad_rows.size),
            examples=listed,
        )
    else:
        check("TS_INVALID_CELLS", "info", "Every cell is a valid number.", count=0)

    # ---- time axis --------------------------------------------------------------------------------------------------
    time = None
    t_idx = next((j for j, r in enumerate(roles) if r == "time"), None)
    if t_idx is not None and finite[:, t_idx].sum() >= 3:
        t = values[finite[:, t_idx], t_idx]
        dt = np.diff(t)
        med = float(np.median(dt))
        non_increasing = int((dt <= 0).sum())
        irregular = int((np.abs(dt - med) > 0.01 * abs(med)).sum()) if med else int(dt.size)
        time = {
            "column": names[t_idx],
            "first": _r(float(t[0])),
            "last": _r(float(t[-1])),
            "span": _r(float(t[-1] - t[0])),
            "median_step": _r(med, 10),
            "non_increasing_steps": non_increasing,
            "irregular_steps": irregular,
            "unit": "not stated in the file",
            "assumption": (
                f"If the time unit is hours, the median step is {med * 3600:.3f} s and the span {(t[-1] - t[0]):.3f} h."
                if 0 < med < 1
                else None
            ),
        }
        if non_increasing:
            check(
                "TS_TIME_ORDER",
                "critical",
                f"The time column is not strictly increasing ({non_increasing} step(s)).",
                count=non_increasing,
            )
        elif irregular:
            check(
                "TS_TIME_REGULAR",
                "warning",
                f"Sampling is irregular: {irregular} of {dt.size} steps differ from the median by more than 1 %.",
                count=irregular,
            )
        else:
            check(
                "TS_TIME_REGULAR",
                "info",
                f"Time is strictly increasing with a constant step of {med:.6g} (every one of {dt.size} steps within 1 %).",
                count=0,
            )
    else:
        check("TS_TIME_MISSING", "info", "No time column was recognised; time-based checks were skipped.")

    # ---- gas fractions: impossible values and closure ---------------------------------------------------------------
    gas_cols = [j for j, r in enumerate(roles) if r == "gas_fraction"]
    for j in gas_cols:
        col = values[:, j]
        neg = finite[:, j] & (col < 0)
        low = finite[:, j] & (col < NOISE_FLOOR)
        if low.any():
            vals = Counter(_r(float(v)) for v in col[low])
            top, top_n = vals.most_common(1)[0]
            check(
                "TS_GAS_IMPOSSIBLE",
                "warning",
                f'"{names[j]}": {int(low.sum())} value(s) below {NOISE_FLOOR} cannot be a gas fraction'
                + (
                    f"; {top_n} of them are exactly {top}, which looks like a sensor error code rather than a reading"
                    if top_n >= 3
                    else ""
                )
                + ". They are left in the data and excluded from the closure check.",
                column=names[j],
                count=int(low.sum()),
                most_common=[{"value": v, "rows": n} for v, n in vals.most_common(3)],
                examples=[_where(body[i], int(i) + 2) for i in np.flatnonzero(low)[:5]],
            )
        noise = neg & ~low
        if noise.any():
            check(
                "TS_GAS_NOISE",
                "info",
                f'"{names[j]}": {int(noise.sum())} slightly negative value(s) (minimum {float(col[noise].min()):.3f}), '
                "within instrument noise around zero.",
                column=names[j],
                count=int(noise.sum()),
            )
    groups: dict[str, list[int]] = {}
    for j in gas_cols:
        groups.setdefault(names[j].rsplit("_", 1)[0], []).append(j)
    closure = []
    for group, cols in groups.items():
        if len(cols) < 3:
            continue
        # A row counts for this group when each of the group's species is a valid number not below the noise floor;
        # a fault in another group's sensors does not remove it.
        grp = values[:, cols]
        usable = np.isfinite(grp).all(axis=1) & ~(grp < NOISE_FLOOR).any(axis=1)
        if not usable.any():
            continue
        s = values[usable][:, cols].sum(axis=1)
        over = int((s > 100 + CLOSURE_TOLERANCE).sum())
        entry = {
            "group": group,
            "species": [names[j] for j in cols],
            "rows_used": int(usable.sum()),
            "rows_excluded": int(n_rows - usable.sum()),
            "sum_min": _r(float(s.min()), 3),
            "sum_mean": _r(float(s.mean()), 3),
            "sum_max": _r(float(s.max()), 3),
            "rows_over_100": over,
            "assumption": "Values are read as % by volume (they range from "
            f"{float(values[usable][:, cols].min()):.3g} to {float(values[usable][:, cols].max()):.3g}); the file does not state a unit.",
        }
        closure.append(entry)
        if over:
            check(
                "TS_GAS_CLOSURE",
                "warning",
                f'"{group}": the {len(cols)} measured species add up to more than 100 % in {over} row(s) (maximum {s.max():.2f} %).',
                group=group,
                count=over,
            )
        else:
            check(
                "TS_GAS_CLOSURE",
                "info",
                f'"{group}": the {len(cols)} measured species add up to {s.min():.2f}–{s.max():.2f} % (mean {s.mean():.2f} %), never above 100 %; '
                "the remainder is the species that are not measured.",
                group=group,
                count=0,
            )

    # ---- tracking: measurement against reference -------------------------------------------------------------------
    by_stem: dict[str, dict[str, int]] = {}
    for j, r in enumerate(roles):
        if r in ("measurement", "reference"):
            by_stem.setdefault(_stem(names[j]), {})[r] = j
    tracking = []
    for stem, pair in by_stem.items():
        if len(pair) != 2:
            continue
        m, r = pair["measurement"], pair["reference"]
        ok = finite[:, m] & finite[:, r]
        if ok.sum() < 3:
            continue
        err = values[ok, m] - values[ok, r]
        tracking.append(
            {
                "quantity": stem,
                "measurement": names[m],
                "reference": names[r],
                "rows_used": int(ok.sum()),
                "bias": _r(float(err.mean()), 5),
                "mae": _r(float(np.abs(err).mean()), 5),
                "rmse": _r(float(np.sqrt((err**2).mean())), 5),
                "max_abs": _r(float(np.abs(err).max()), 5),
                "unit": "same as the column (not stated in the file)",
            }
        )
        check(
            "TS_TRACKING",
            "info",
            f'"{stem}": measurement minus reference over {int(ok.sum())} rows: mean absolute error {np.abs(err).mean():.4g}, RMSE {np.sqrt((err**2).mean()):.4g}, bias {err.mean():+.4g}.',
            quantity=stem,
        )

    # ---- frozen sensors ---------------------------------------------------------------------------------------------
    frozen = []
    for j, name in enumerate(names):
        if roles[j] == "time" or not finite[:, j].any():
            continue
        col = values[:, j]
        same = (col[1:] == col[:-1]) & finite[1:, j] & finite[:-1, j]
        longest = run = 0
        for flag in same:
            run = run + 1 if flag else 0
            longest = max(longest, run)
        frozen.append({"column": name, "longest_constant_run": longest + 1 if longest else 1})
    top_frozen = sorted(frozen, key=lambda f: -f["longest_constant_run"])[:3]
    if top_frozen and top_frozen[0]["longest_constant_run"] >= 3:
        check(
            "TS_FROZEN",
            "info",
            "Longest runs of identical consecutive values: "
            + "; ".join(f"{f['column']} {f['longest_constant_run']} samples" for f in top_frozen)
            + ".",
            runs=top_frozen,
        )

    first_row = getattr(body[0], "src", None) or 2 if body else None
    last_row = getattr(body[-1], "src", None) or (len(body) + 1) if body else None
    check(
        "TS_ROWS",
        "info",
        f"{n_rows} data row(s) read from {sheet_label or 'the file'} (rows {first_row}–{last_row}): {int(row_complete.sum())} with every cell valid, {bad_rows.size} with at least one invalid cell. No row was dropped.",
        count=n_rows,
    )
    return {
        "kind": "syngas_timeseries",
        "sheet": sheet_label,
        "rows": n_rows,
        "columns_count": n_cols,
        "rows_complete": int(row_complete.sum()),
        "rows_with_invalid_cells": int(bad_rows.size),
        "invalid_cells": n_bad_cells,
        "columns": columns,
        "time": time,
        "gas_closure": closure,
        "tracking": tracking,
        "checks": checks,
        "header_notes": list(header_notes),
        "provenance": "measured",
    }


def module_eligibility(profile: dict[str, Any]) -> list[dict[str, Any]]:
    """Per module: what it needs, what this file lacks, and whether it ran. A module that cannot run is blocked with the
    exact missing inputs; none is marked successful."""
    cols = [c["name"] for c in profile["columns"]]
    have = ", ".join(cols[:6]) + (f" … ({len(cols)} columns)" if len(cols) > 6 else "")
    feed = "a feedstock sample name, a proximate analysis (volatile matter and ash, wt%) and, for gasification, an ultimate analysis (carbon and hydrogen, wt%)"
    blocked = f"Blocked: the file is a measured plant time series (columns: {have}) and contains none of the biomass inputs this module starts from"

    def b(needs: str) -> dict[str, Any]:
        return {"status": "blocked", "message": f"{blocked}. Needs {needs}."}

    ts = profile
    warn = any(c["severity"] in ("warning", "critical") for c in ts["checks"])
    return [
        {
            "module": "M0",
            "status": "warning" if warn else "completed",
            "message": f"Dataset registered as a measured time series: {ts['rows']} row(s) accounted for, {ts['rows_with_invalid_cells']} with invalid cells (kept, flagged).",
        },
        {"module": "M1", **b(feed)},
        {"module": "M2", **b("a characterized feedstock from M1 (" + feed + ") and a pyrolysis temperature programme")},
        {"module": "M3", **b("a characterized feedstock from M1 (" + feed + ")")},
        {
            "module": "M4",
            **b("a characterized feedstock with an ultimate analysis (carbon and hydrogen, wt%), from M1"),
        },
        {
            "module": "M5",
            "status": "warning" if warn else "completed",
            "message": (
                "Measured-data checks only: cell validity, time axis, gas-fraction closure, measurement-vs-reference tracking and "
                "frozen sensors (see the time-series profile). The mass and energy balance audit needs a saved M2–M4 simulation run and was not run."
            ),
        },
        {
            "module": "M6",
            **b(
                "a saved M2, M3 or M4 simulation run to display; the Digital Twin does not draw measured sensor data as simulation results"
            ),
        },
        {
            "module": "M7",
            **b(
                "an ultimate analysis (C, H, O, N, S) or a proximate analysis (volatile matter, fixed carbon, ash) per sample"
            ),
        },
        {
            "module": "M8",
            **b(
                "a characterized feedstock with an ultimate analysis and a heating value, and a gasification case from M4"
            ),
        },
    ]


def summary_columns(profile: dict[str, Any]) -> list[dict[str, Any]]:
    """The profile's columns in the shape of an import preview's detected columns (no field is suggested)."""
    return [
        {
            "index": c["index"],
            "name": c["name"],
            "detected_type": "number" if c["numeric"] else "text",
            "non_empty_count": c["numeric"],
            "missing_count": c["missing_marker"] + c["empty"] + c["text"],
            "sample_values": [],
            "suggested_field": None,
            "match_confidence": "none",
        }
        for c in profile["columns"]
    ]


def summary_issues(profile: dict[str, Any]) -> list[dict[str, Any]]:
    """The profile's checks as file-level validation issues."""
    return [
        {"severity": c["severity"], "code": c["code"], "message": c["message"], "affected_modules": []}
        for c in profile["checks"]
    ]
