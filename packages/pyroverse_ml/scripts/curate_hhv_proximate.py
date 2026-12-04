"""Curate the HHV-from-proximate dataset (M7, MSD docs/methodology/ml-baseline.md §11) from the Mendeley workbook.

Usage: python scripts/curate_hhv_proximate.py <path to BiomassDataSetProximate.xlsx>

Source: A. Kijkarncharoensin, "Proximate_Analysis", Mendeley Data v2 (2022), doi:10.17632/g36dhg826s.2, MIT licence.
Download: https://data.mendeley.com/datasets/g36dhg826s/2 (file BiomassDataSetProximate.xlsx; Mendeley lists its
SHA-256 as EXPECTED_SHA256 below). Needs openpyxl.
Writes src/pyroverse_ml/data/hhv_proximate_v1.csv and hhv_proximate_v1_curation.json.

The rules mirror the ultimate-analysis curation (curate_hhv.py, MSD §3) with the proximate analysis in place of the
elements: the same three compilations, the same deduplication priority, the same group label.
"""

from __future__ import annotations

import csv
import hashlib
import json
import sys
from pathlib import Path

import openpyxl

sys.path.insert(0, str(Path(__file__).resolve().parent))
from curate_hhv import norm_name, num  # noqa: E402  (same group label and number parsing as the ultimate dataset)

EXPECTED_SHA256 = "b0a1431910af629263ac27f6e14e3d65915a9bf0939c6f30f1f04ced166ff663"
OUT = Path(__file__).resolve().parents[1] / "src" / "pyroverse_ml" / "data"
#: Sheet -> source id, in deduplication priority order (first occurrence kept), as for the ultimate dataset.
SHEETS = [("Qian2016", "qian2016"), ("NhuchhenS2", "nhuchhen2017"), ("GhugareS1", "ghugare2014")]
NOT_USED = {
    "DashtiS1": "no source is attributed to this sheet by the dataset author (the residual sheet lists only the "
    "three compilations used here); not used",
    "Proximate": "merged sheet whose reference numbers cannot be resolved to a published reference list; not used",
    "Full Residuals": "model residuals of the dataset author's study, not measurements",
}
COMPONENTS = ("VM", "FC", "ASH")
CLOSURE_TOL = 2.0  # wt%: VM + FC + ash on a dry basis must close to 100 ± 2


def read_sheet(ws, source: str) -> list[dict]:
    data = list(ws.iter_rows(values_only=True))
    out = []
    for i, r in enumerate(data[1:], start=2):
        if all(v is None for v in r):
            continue
        v = list(r) + [None] * 10
        if source == "qian2016":  # biomass, VM, FC, ASH, C, H, O, N, S, HHV
            rec = {"name": v[0], "VM": v[1], "FC": v[2], "ASH": v[3], "HHV": v[9]}
        elif source == "nhuchhen2017":  # (name), HHV, VM, FC, ASH, C, H, N, O, S
            rec = {"name": v[0], "HHV": v[1], "VM": v[2], "FC": v[3], "ASH": v[4]}
        else:  # GhugareS1: Biomass, FC, VM, ASH, HHV
            rec = {"name": v[0], "FC": v[1], "VM": v[2], "ASH": v[3], "HHV": v[4]}
        out.append(
            {
                "source": source,
                "sheet": ws.title,
                "sheet_row": i,
                "name": str(rec["name"]).strip(),
                **{k: num(rec[k]) for k in (*COMPONENTS, "HHV")},
            }
        )
    return out


def reason_category(r: str) -> str:
    if r.startswith("duplicate"):
        return "duplicate"
    if r == "missing value":
        return "missing value"
    if r.startswith("VM+FC+ash"):
        return "closure outside 100 ± 2 wt%"
    if r.startswith("HHV"):
        return "HHV outside 5-40 MJ/kg"
    return "component outside 0-100 wt%"


def main(path: str) -> None:
    raw = Path(path).read_bytes()
    sha = hashlib.sha256(raw).hexdigest()
    if sha != EXPECTED_SHA256:
        sys.exit(f"workbook SHA-256 {sha} differs from the published version {EXPECTED_SHA256}")
    wb = openpyxl.load_workbook(path, read_only=True, data_only=True)
    rows = [r for sheet, src in SHEETS for r in read_sheet(wb[sheet], src)]
    excluded, kept = [], []
    for r in rows:
        why = None
        if any(r[k] is None for k in (*COMPONENTS, "HHV")):
            why = "missing value"
        elif any(not 0 <= r[k] <= 100 for k in COMPONENTS):
            why = "component outside 0-100 wt%"
        else:
            s = sum(r[k] for k in COMPONENTS)
            if abs(s - 100) > CLOSURE_TOL:
                why = f"VM+FC+ash = {s:.2f} wt% outside 100 ± {CLOSURE_TOL:g}"
            elif not 5 <= r["HHV"] <= 40:
                why = f"HHV {r['HHV']} outside 5-40 MJ/kg"
        if why:
            excluded.append({"source": r["source"], "sheet_row": r["sheet_row"], "name": r["name"], "reason": why})
        else:
            kept.append(r)
    unique, seen = [], {}
    for r in kept:
        key = tuple(round(r[k], 2) for k in (*COMPONENTS, "HHV"))
        g = norm_name(r["name"])
        dup = seen.get(key)
        if dup is None:
            for u in unique:
                if (
                    u["source"] != r["source"]
                    and u["group"] == g
                    and abs(u["HHV"] - r["HHV"]) <= 0.1
                    and max(abs(u[k] - r[k]) for k in COMPONENTS) <= 1.5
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
    with (OUT / "hhv_proximate_v1.csv").open("w", newline="", encoding="utf-8") as f:
        w = csv.writer(f, lineterminator="\n")
        w.writerow(["source", "sheet_row", "name", "group", *COMPONENTS, "HHV", "data_origin"])
        for r in unique:
            origin = "experimental (literature compilation)"
            w.writerow(
                [r["source"], r["sheet_row"], r["name"], r["group"], *(r[k] for k in COMPONENTS), r["HHV"], origin]
            )
    counts = {
        src: {"read": sum(r["source"] == src for r in rows), "kept": sum(r["source"] == src for r in unique)}
        for _, src in SHEETS
    }
    reasons: dict[str, int] = {}
    for e in excluded:
        c = reason_category(e["reason"])
        reasons[c] = reasons.get(c, 0) + 1
    curation = {
        "dataset": "hhv_proximate_v1",
        "source_file": "BiomassDataSetProximate.xlsx",
        "source_sha256": sha,
        "rows_read": len(rows),
        "rows_kept": len(unique),
        "groups": len({r["group"] for r in unique}),
        "by_source": counts,
        "exclusions_by_reason": reasons,
        "sheets_used": {sheet: src for sheet, src in SHEETS},
        "sheets_not_used": NOT_USED,
        "rules": [
            "reject a missing VM, FC, ash or HHV",
            "reject a component outside 0-100 wt%",
            f"reject VM + FC + ash outside 100 ± {CLOSURE_TOL:g} wt% (dry basis)",
            "reject HHV outside 5-40 MJ/kg",
            "remove exact duplicates (VM, FC, ash, HHV equal to 0.01)",
            "remove cross-compilation near-duplicates: same normalised name, |dHHV| <= 0.1 MJ/kg, "
            "|dVM|, |dFC|, |dash| <= 1.5 wt%; first occurrence kept in the order qian2016, nhuchhen2017, ghugare2014",
        ],
        "excluded": excluded,
    }
    (OUT / "hhv_proximate_v1_curation.json").write_text(
        json.dumps(curation, indent=1, ensure_ascii=False) + "\n", encoding="utf-8"
    )
    print(json.dumps({k: v for k, v in curation.items() if k not in ("excluded", "rules")}, indent=1))


if __name__ == "__main__":
    main(sys.argv[1])
