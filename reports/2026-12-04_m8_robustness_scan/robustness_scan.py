"""M8 G1 robustness scan (MSD docs/methodology/optimization.md §3.4), as decided by the team on 2026-12-04.

Conditions (D-OP-28, D-OP-4, D-OP-5, D-OP-7a): agents air and oxygen; 101.325 kPa; agent at 25 °C; the five cited
library feeds of data/seeds/feedstocks.json, each characterized by M1 with the Channiwala & Parikh HHV estimate (no
record carries a measured HHV); T 600–1200 °C in 5 °C steps × ER 0.01–0.99 in 0.01 steps.

Every point is a full two-call evaluation (pyroverse_opt.evaluate: M4 direct, M3 route A, M5 audit). The models are
deterministic, so a rerun with the same code reproduces every value.

Usage, from the repository root:  .venv\\Scripts\\python.exe reports/2026-12-04_m8_robustness_scan/robustness_scan.py
Writes points.csv.gz (one row per point) and summary.json next to this script.
"""

from __future__ import annotations

import csv
import gzip
import json
import math
import os
import platform
import sys
import time
from collections import Counter
from multiprocessing import Pool
from pathlib import Path

import pyroverse_opt
import pyroverse_sim
from pyroverse_sim.biomass.characterization import BiomassSample, characterize
from pyroverse_sim.biomass.heating_value import HeatingValueInput, heating_value
from pyroverse_sim.gasification import equilibrium as geq

from pyroverse_opt.evaluate import AGREEMENT_TOL, FixedInputs, StudyFeed, evaluate

HERE = Path(__file__).resolve().parent
SEEDS = HERE.parents[1] / "data" / "seeds" / "feedstocks.json"
AGENTS = ("air", "oxygen")
TEMPERATURES = [600.0 + 5.0 * i for i in range(121)]  # 600 … 1200 °C
RATIOS = [round(0.01 * j, 2) for j in range(1, 100)]  # 0.01 … 0.99
SCALES = {"C-G1": 0.01, "C-G2": 1.0, "C-G3": 0.1}  # §5 fixed scales (D-OP-9, approved 2026-12-04)
FIELDS = [
    "feed", "agent", "temperature_c", "equivalence_ratio", "outcome", "detail", "cge", "q", "q_plus", "q_minus",
    "gas_lhv_mj_nm3", "carbon_conversion", "solid_carbon_kg_per_kg", "dry_gas_nm3_per_kg", "sulfur_term_mj_per_kg",
    "post_check_kj", "element_residual", "route_checks_passed", "audit_passed", "worst_agreement_quantity",
    "worst_agreement", "hhv_estimated",
]  # fmt: skip

_FEEDS: dict[str, StudyFeed] = {}


def records() -> list[dict]:
    return json.loads(SEEDS.read_text(encoding="utf-8"))["records"]


def study_feed(rec: dict) -> StudyFeed:
    c = characterize(BiomassSample(name=rec["label"], **rec["inputs"]))
    return StudyFeed(c, heating_value(HeatingValueInput(estimate_method="channiwala_parikh_2002"), c))


def scan_line(task: tuple[dict, str, float]) -> tuple[list[dict], float]:
    """All ER values at one feed, agent and temperature (one task per worker call)."""
    rec, agent, t = task
    feed = _FEEDS.setdefault(rec["id"], study_feed(rec))
    fixed = FixedInputs(agent)
    rows, start = [], time.perf_counter()
    for er in RATIOS:
        e = evaluate(feed, fixed, t, er)
        worst = e.worst_agreement
        rows.append(
            {
                "feed": rec["id"],
                "agent": agent,
                "temperature_c": t,
                "equivalence_ratio": er,
                "outcome": e.outcome,
                "detail": e.detail,
                "cge": e.cge,
                "q": e.q,
                "q_plus": e.q_plus,
                "q_minus": e.q_minus,
                "gas_lhv_mj_nm3": e.gas_lhv_mj_nm3,
                "carbon_conversion": e.carbon_conversion,
                "solid_carbon_kg_per_kg": e.solid_carbon_kg_per_kg,
                "dry_gas_nm3_per_kg": e.dry_gas_nm3_per_kg,
                "sulfur_term_mj_per_kg": e.sulfur_term_mj_per_kg,
                "post_check_kj": e.post_check_kj,
                "element_residual": e.element_residual,
                "route_checks_passed": e.route_checks_passed,
                "audit_passed": e.audit_passed,
                "worst_agreement_quantity": worst[0] if worst else None,
                "worst_agreement": worst[1] if worst else None,
                "hhv_estimated": e.hhv_estimated,
            }
        )
    return rows, time.perf_counter() - start


def front(points: list[dict]) -> list[dict]:
    """Non-dominated set for (max CGE, min Q⁺); equal objective pairs counted once."""
    best, out = -math.inf, []
    for p in sorted(points, key=lambda p: (p["q_plus"], -p["cge"])):
        if p["cge"] > best:
            out.append(p)
            best = p["cge"]
    return out


def resolution(fr: list[dict]) -> float | None:
    """Q7(b) reference resolution r: mean neighbour distance along the front, objectives scaled by the front's range."""
    if len(fr) < 2:
        return None
    c = [p["cge"] for p in fr]
    q = [p["q_plus"] for p in fr]
    dc, dq = (max(c) - min(c)) or 1.0, (max(q) - min(q)) or 1.0
    pts = sorted(((ci - min(c)) / dc, (qi - min(q)) / dq) for ci, qi in zip(c, q, strict=True))
    return sum(math.dist(a, b) for a, b in zip(pts, pts[1:], strict=False)) / (len(pts) - 1)


def summarise(rows: list[dict]) -> dict:
    counts = Counter(r["outcome"] for r in rows)
    ok = [r for r in rows if r["outcome"] == "ok"]
    s: dict = {"points": len(rows), "outcomes": dict(sorted(counts.items()))}
    s["not_ok"] = [
        {k: r[k] for k in ("temperature_c", "equivalence_ratio", "outcome", "detail")}
        for r in rows
        if r["outcome"] != "ok"
    ][:20]
    if not ok:
        return s

    def rng(k):
        v = [r[k] for r in ok]
        return [min(v), max(v)]

    worst = max(ok, key=lambda r: r["worst_agreement"])
    s["max_post_check_kj"] = max(r["post_check_kj"] for r in ok)
    s["max_element_residual"] = max(r["element_residual"] for r in ok)
    s["max_scaled_agreement"] = {"value": worst["worst_agreement"], "quantity": worst["worst_agreement_quantity"]}
    s["route_checks_all_passed"] = all(r["route_checks_passed"] for r in ok)
    s["audits_all_passed"] = all(r["audit_passed"] for r in ok)
    for k in ("cge", "q", "gas_lhv_mj_nm3", "carbon_conversion", "sulfur_term_mj_per_kg"):
        s[f"range_{k}"] = rng(k)
    s["share_q_le_0"] = sum(r["q"] <= 0 for r in ok) / len(ok)
    fr = front(ok)
    t_lo, t_hi, er_lo, er_hi = TEMPERATURES[0], TEMPERATURES[-1], RATIOS[0], RATIOS[-1]
    s["grid_front"] = {
        "size": len(fr),
        "at_grid_bound": sum(
            p["temperature_c"] in (t_lo, t_hi) or p["equivalence_ratio"] in (er_lo, er_hi) for p in fr
        ),
        "range_cge": [min(p["cge"] for p in fr), max(p["cge"] for p in fr)],
        "range_q_plus": [min(p["q_plus"] for p in fr), max(p["q_plus"] for p in fr)],
        "min_carbon_conversion": min(p["carbon_conversion"] for p in fr),
        "reference_resolution_r": resolution(fr),
    }
    # Largest violation any admissible threshold can produce in this box (G-4): X_C,min ≤ 1; C-G2 thresholds and
    # LHV_min within the scanned range of their quantity (outside it, no candidate or every candidate is feasible).
    q, x, lhv = s["range_q"], s["range_carbon_conversion"], s["range_gas_lhv_mj_nm3"]
    v = {
        "C-G1": (1.0 - x[0]) / SCALES["C-G1"],
        "C-G2": (q[1] - q[0]) / SCALES["C-G2"],
        "C-G3": (lhv[1] - lhv[0]) / SCALES["C-G3"],
    }
    s["max_violation_by_constraint"] = v
    s["max_violation_all_constraints"] = sum(v.values())
    return s


def main() -> int:
    recs = records()
    tasks = [(rec, agent, t) for rec in recs for agent in AGENTS for t in TEMPERATURES]
    workers = max(1, (os.cpu_count() or 2) - 1)
    print(f"{len(tasks)} lines × {len(RATIOS)} ER values = {len(tasks) * len(RATIOS)} points on {workers} processes")
    rows: list[dict] = []
    busy = 0.0
    start = time.perf_counter()
    with Pool(workers) as pool:
        for i, (line, secs) in enumerate(pool.imap_unordered(scan_line, tasks, chunksize=2), 1):
            rows.extend(line)
            busy += secs
            if i % 50 == 0 or i == len(tasks):
                print(f"  {i}/{len(tasks)} lines, {time.perf_counter() - start:.0f} s", flush=True)
    wall = time.perf_counter() - start
    order = {(r["id"], a): k for k, (r, a) in enumerate((r, a) for r in recs for a in AGENTS)}
    rows.sort(key=lambda r: (order[(r["feed"], r["agent"])], r["temperature_c"], r["equivalence_ratio"]))

    with gzip.open(HERE / "points.csv.gz", "wt", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=FIELDS)
        w.writeheader()
        w.writerows(rows)

    combos = {}
    for rec in recs:
        for agent in AGENTS:
            combos[f"{rec['id']} / {agent}"] = summarise(
                [r for r in rows if r["feed"] == rec["id"] and r["agent"] == agent]
            )
    total = Counter(r["outcome"] for r in rows)
    summary = {
        "date": time.strftime("%Y-%m-%d"),
        "conditions": {
            "agents": AGENTS,
            "pressure_kpa": 101.325,
            "agent_temperature_c": 25.0,
            "feeds": [r["id"] for r in recs],
            "feed_hhv": "Channiwala & Parikh (2002) estimate for every feed (no measured HHV in the library records)",
            "temperature_c": [TEMPERATURES[0], TEMPERATURES[-1], 5.0],
            "equivalence_ratio": [RATIOS[0], RATIOS[-1], 0.01],
            "agreement_tolerance": AGREEMENT_TOL,
            "constraint_scales": SCALES,
        },
        "environment": {
            "python": sys.version.split()[0],
            "platform": platform.platform(),
            "processes": workers,
            "pyroverse_sim": pyroverse_sim.__version__ if hasattr(pyroverse_sim, "__version__") else None,
            "pyroverse_opt": pyroverse_opt.__version__,
            "m4": f"{geq.MODEL_ID} {geq.MODEL_VERSION}",
        },
        "points": len(rows),
        "outcomes": dict(sorted(total.items())),
        "wall_time_s": wall,
        "mean_evaluation_ms": 1000 * busy / len(rows),
        "max_violation_all_constraints": max(
            c.get("max_violation_all_constraints", 0.0) for c in combos.values()
        ),
        "combinations": combos,
    }
    (HERE / "summary.json").write_text(json.dumps(summary, indent=1), encoding="utf-8")
    print(json.dumps({k: summary[k] for k in ("points", "outcomes", "wall_time_s", "mean_evaluation_ms")}, indent=1))
    return 0 if set(total) == {"ok"} else 1


if __name__ == "__main__":
    sys.exit(main())
