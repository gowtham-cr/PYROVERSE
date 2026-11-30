"""Curate the HHV dataset (M7, MSD docs/methodology/ml-baseline.md §3) from the Mendeley workbook.

Usage: python scripts/curate_hhv.py <path to BiomassDataSetUltimate.xlsx>

Source: A. Kijkarncharoensin, "Ultimate_Analysis", Mendeley Data v2 (2022), doi:10.17632/t8x96g88p3.2, MIT licence.
Download: https://data.mendeley.com/datasets/t8x96g88p3/2 (file BiomassDataSetUltimate.xlsx). Needs openpyxl.
Writes src/pyroverse_ml/data/hhv_ultimate_v1.csv and hhv_ultimate_v1_curation.json.
"""

from __future__ import annotations

import csv
import hashlib
import json
import re
import sys
from pathlib import Path

import openpyxl

EXPECTED_SHA256 = "ff82a9e2e9d9bb9a36e58bacc863534b3d51f9e2f5b0686facbe10db0d9a10bb"
OUT = Path(__file__).resolve().parents[1] / "src" / "pyroverse_ml" / "data"
#: Sheet -> source id, in deduplication priority order (first occurrence kept).
SHEETS = [("Qian2016", "qian2016"), ("NhuchhenS2", "nhuchhen2017"), ("GhugareS2", "ghugare2014")]
ELEMENTS = ("C", "H", "O", "N", "S")


def norm_name(n: str) -> str:
    n = n.lower()
    n = re.sub(r"\(.*?\)", " ", n)
    n = re.sub(r"[^a-z0-9 ]", " ", n)
    n = re.sub(r"\s+", " ", n).strip()
    return re.sub(r"(es|s)$", "", n)


def num(v) -> float | None:
    try:
        return float(v)
    except (TypeError, ValueError):
        return None


def read_sheet(ws, source: str) -> list[dict]:
    data = list(ws.iter_rows(values_only=True))
    out = []
    for i, r in enumerate(data[1:], start=2):
        if all(v is None for v in r):
            continue
        v = list(r) + [None] * 10
        if source == "qian2016":  # biomass, VM, FC, ASH, C, H, O, N, S, HHV
            rec = {"name": v[0], "ASH": v[3], "C": v[4], "H": v[5], "O": v[6], "N": v[7], "S": v[8], "HHV": v[9]}
        elif source == "nhuchhen2017":  # header shifted by one: name, HHV, VM, FC, ASH, C, H, N, O, S
            rec = {"name": v[0], "HHV": v[1], "ASH": v[4], "C": v[5], "H": v[6], "N": v[7], "O": v[8], "S": v[9]}
        else:  # Biomass, C, H, O, N, S, HHV
            rec = {"name": v[0], "ASH": None, "C": v[1], "H": v[2], "O": v[3], "N": v[4], "S": v[5], "HHV": v[6]}
        out.append(
            {
                "source": source,
                "sheet": ws.title,
                "sheet_row": i,
                "name": str(rec["name"]).strip(),
                **{k: num(rec[k]) for k in (*ELEMENTS, "HHV", "ASH")},
            }
        )
    return out


def main(path: str) -> None:
    raw = Path(path).read_bytes()
    sha = hashlib.sha256(raw).hexdigest()
    if sha != EXPECTED_SHA256:
        sys.exit(f"workbook SHA-256 {sha} differs from the curated version {EXPECTED_SHA256}")
    wb = openpyxl.load_workbook(path, read_only=True, data_only=True)
    rows = [r for sheet, src in SHEETS for r in read_sheet(wb[sheet], src)]
    excluded, kept = [], []
    for r in rows:
        why = None
        if any(r[k] is None for k in (*ELEMENTS, "HHV")):
            why = "missing value"
        else:
            s = sum(r[k] for k in ELEMENTS)
            if not 40 <= s <= 100.5:
                why = f"C+H+O+N+S = {s:.2f} wt% outside 40-100.5"
            elif not 5 <= r["HHV"] <= 40:
                why = f"HHV {r['HHV']} outside 5-40 MJ/kg"
            elif r["ASH"] is not None and abs(s + r["ASH"] - 100) > 2:
                why = f"C+H+O+N+S+ash = {s + r['ASH']:.2f} wt% (inconsistent basis)"
        if why:
            excluded.append({"source": r["source"], "sheet_row": r["sheet_row"], "name": r["name"], "reason": why})
        else:
            kept.append(r)
    unique, seen = [], {}
    for r in kept:
        key = tuple(round(r[k], 2) for k in (*ELEMENTS, "HHV"))
        g = norm_name(r["name"])
        dup = seen.get(key)
        if dup is None:
            for u in unique:
                if (
                    u["source"] != r["source"]
                    and u["group"] == g
                    and abs(u["HHV"] - r["HHV"]) <= 0.1
                    and max(abs(u[k] - r[k]) for k in ("C", "H", "O")) <= 1.5
                ):
                    dup = u
                    break
        if dup is not None:
            reason = f"duplicate of {dup['source']} row {dup['sheet_row']}"
            excluded.append({"source": r["source"], "sheet_row": r["sheet_row"], "name": r["name"], "reason": reason})
            continue
        r["group"] = g
        seen[key] = r
        unique.append(r)

    OUT.mkdir(parents=True, exist_ok=True)
    with (OUT / "hhv_ultimate_v1.csv").open("w", newline="", encoding="utf-8") as f:
        w = csv.writer(f, lineterminator="\n")
        w.writerow(["source", "sheet_row", "name", "group", *ELEMENTS, "HHV", "data_origin"])
        for r in unique:
            origin = "experimental (literature compilation)"
            w.writerow(
                [r["source"], r["sheet_row"], r["name"], r["group"], *(r[k] for k in ELEMENTS), r["HHV"], origin]
            )
    counts = {
        src: {"read": sum(r["source"] == src for r in rows), "kept": sum(r["source"] == src for r in unique)}
        for _, src in SHEETS
    }
    reasons: dict[str, int] = {}
    for e in excluded:
        r = e["reason"]
        cat = (
            "duplicate"
            if r.startswith("duplicate")
            else "missing value"
            if r == "missing value"
            else "inconsistent basis"
            if "inconsistent basis" in r
            else "closure outside 40-100.5 wt%"
            if r.startswith("C+H+O+N+S =")
            else "HHV outside 5-40 MJ/kg"
        )
        reasons[cat] = reasons.get(cat, 0) + 1
    summary = {
        "dataset": "hhv_ultimate_v1",
        "source_file": "BiomassDataSetUltimate.xlsx",
        "source_sha256": sha,
        "rows_read": len(rows),
        "rows_kept": len(unique),
        "groups": len({r["group"] for r in unique}),
        "by_source": counts,
        "exclusions_by_reason": reasons,
        "excluded": excluded,
    }
    curation = OUT / "hhv_ultimate_v1_curation.json"
    curation.write_text(json.dumps(summary, indent=1) + "\n", encoding="utf-8", newline="\n")
    print(json.dumps({k: v for k, v in summary.items() if k != "excluded"}, indent=1))


if __name__ == "__main__":
    main(sys.argv[1])
