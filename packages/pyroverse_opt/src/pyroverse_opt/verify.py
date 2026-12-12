"""Post-search verification of the Pareto set (MSD optimization.md §7.3, §11.2–§11.5, §16 item 8).

Verification runs in mandatory order (§7.3):
1. Independent re-evaluation of every Pareto candidate (§11.2, mandatory — failure marks candidate ``verified=False``;
   running out of time before finishing marks the whole study ``failed`` with "verification incomplete").
2. 2D exhaustive grid check within remaining reserve (§11.4).
3. Local interpretation flags (§11.3): ``at bound``, ``at constraint``, ``locally dominated``, ``failure-adjacent``,
   and ``not checked`` whenever a non-mandatory check was skipped for lack of time.
"""

from __future__ import annotations

import math
import time
from collections.abc import Callable, Sequence
from dataclasses import dataclass, field

from pyroverse_opt.evaluate import AGREEMENT_TOL, Evaluation, StudyFeed, evaluate
from pyroverse_opt.pareto import dominates, hypervolume_2d, non_dominated_indices, scaled_igd
from pyroverse_opt.problems import SCALES, G1Problem
from pyroverse_opt.search import CandidateRecord, evaluate_grid

BOUND_TOL_FRAC = 0.001
"""0.1 % of each variable's search range (D-OP-17, G-5; provisional, no source)."""
CONSTRAINT_TOL_FRAC = 0.001
"""0.1 % of each active constraint's fixed physical scale s_j (D-OP-17, G-5)."""
NEIGHBOUR_DELTA_FRAC = 0.01
"""±1 % of each variable's search range for local non-dominance and failure-adjacency checks (D-OP-17)."""


@dataclass
class CandidateVerification:
    ordinal: int
    verified: bool
    max_diff: float
    worst_quantity: str | None
    reason: str | None = None
    flags: list[str] = field(default_factory=list)
    audit_passed: bool | None = None


@dataclass
class VerificationResult:
    complete: bool
    """False only if mandatory re-evaluation of the Pareto set could not finish before the deadline."""
    reason: str | None
    candidate_results: dict[int, CandidateVerification]
    """Keyed by archived candidate ordinal."""
    extra_candidates: list[CandidateRecord]
    """Grid and neighbour evaluations appended to the archive."""
    grid_check: dict
    seed_stability: dict | None = None


def _scaled_diff(a: float | None, b: float | None) -> float:
    if a is None or b is None:
        return 0.0 if a is None and b is None else math.inf
    return abs(a - b) / max(1.0, abs(a), abs(b))


def reevaluate_candidate(
    rec: CandidateRecord,
    feed: StudyFeed,
    problem: G1Problem,
    *,
    evaluator: Callable[[StudyFeed, object, float, float], Evaluation] = evaluate,
) -> CandidateVerification:
    """Independent re-evaluation of one Pareto candidate with no shared cache (MSD §11.2, R-23)."""
    fresh = evaluator(feed, problem.fixed, rec.temperature_c, rec.equivalence_ratio)
    fresh_cl = problem.classify(fresh)
    if fresh.outcome != "ok" or fresh_cl.outcome != "ok":
        return CandidateVerification(
            ordinal=rec.ordinal,
            verified=False,
            max_diff=math.inf,
            worst_quantity="outcome",
            reason=f"re-evaluation gave outcome {fresh_cl.outcome!r}: {fresh.detail}",
            audit_passed=fresh.audit_passed,
        )

    old = rec.evaluation
    fields = (
        "cge",
        "q_plus",
        "q",
        "q_minus",
        "gas_lhv_mj_nm3",
        "carbon_conversion",
        "solid_carbon_kg_per_kg",
        "dry_gas_nm3_per_kg",
        "sulfur_term_mj_per_kg",
    )
    diffs: dict[str, float] = {k: _scaled_diff(getattr(old, k), getattr(fresh, k)) for k in fields}
    # Also verify constraint values match.
    for ck in set(rec.classified.g) | set(fresh_cl.g):
        diffs[f"g[{ck}]"] = _scaled_diff(rec.classified.g.get(ck), fresh_cl.g.get(ck))
    diffs["cv"] = _scaled_diff(rec.classified.cv, fresh_cl.cv)

    worst_k, worst_d = max(diffs.items(), key=lambda kv: kv[1])
    if worst_d > AGREEMENT_TOL:
        return CandidateVerification(
            ordinal=rec.ordinal,
            verified=False,
            max_diff=worst_d,
            worst_quantity=worst_k,
            reason=f"re-evaluation disagrees on {worst_k} (scaled difference {worst_d:.3e} > {AGREEMENT_TOL:g})",
            audit_passed=fresh.audit_passed,
        )
    return CandidateVerification(
        ordinal=rec.ordinal,
        verified=True,
        max_diff=worst_d,
        worst_quantity=worst_k,
        audit_passed=fresh.audit_passed,
    )


def static_flags(rec: CandidateRecord, problem: G1Problem) -> list[str]:
    """Bound-activity and constraint-activity flags (§11.3 items 1–2)."""
    flags: list[str] = []
    t_lo, t_hi = problem.bounds["temperature_c"]
    er_lo, er_hi = problem.bounds["equivalence_ratio"]
    t_tol = BOUND_TOL_FRAC * (t_hi - t_lo)
    er_tol = BOUND_TOL_FRAC * (er_hi - er_lo)
    if (
        rec.temperature_c <= t_lo + t_tol
        or rec.temperature_c >= t_hi - t_tol
        or rec.equivalence_ratio <= er_lo + er_tol
        or rec.equivalence_ratio >= er_hi - er_tol
    ):
        flags.append("at bound")

    for ck, gv in rec.classified.g.items():
        scale = SCALES[ck.split(" ")[0]]
        if -CONSTRAINT_TOL_FRAC * scale <= gv <= 0.0:
            flags.append("at constraint")
            break
    return flags


def _in_delta_box(
    a: CandidateRecord,
    b: CandidateRecord,
    dt: float,
    der: float,
) -> bool:
    return abs(a.temperature_c - b.temperature_c) <= dt and abs(a.equivalence_ratio - b.equivalence_ratio) <= der


def compute_seed_stability(repeat_fronts: Sequence[Sequence[tuple[float, float]]]) -> dict | None:
    """Seed-stability metrics when multiple repeats were run (§11.3 item 5)."""
    if len(repeat_fronts) <= 1:
        return None
    all_pts = [p for f in repeat_fronts for p in f]
    if not all_pts:
        return {"repeats": len(repeat_fronts), "feasible": False}
    max_x = max(p[0] for p in all_pts)
    max_y = max(p[1] for p in all_pts)
    min_x = min(p[0] for p in all_pts)
    min_y = min(p[1] for p in all_pts)
    ref = (max_x + 0.1 * max(1e-12, max_x - min_x), max_y + 0.1 * max(1e-12, max_y - min_y))
    per_repeat = []
    for i, front in enumerate(repeat_fronts):
        others = [p for j, f in enumerate(repeat_fronts) if j != i for p in f]
        if not front:
            per_repeat.append({"repeat": i, "front_size": 0, "hypervolume": 0.0, "undominated_share": 0.0})
            continue
        undom = sum(1 for p in front if not any(dominates(q, p) for q in others))
        per_repeat.append(
            {
                "repeat": i,
                "front_size": len(front),
                "hypervolume": hypervolume_2d(front, ref),
                "undominated_share": undom / len(front),
            }
        )
    return {"repeats": len(repeat_fronts), "feasible": True, "reference_point_min": list(ref), "per_repeat": per_repeat}


def verify_pareto(
    archive: Sequence[CandidateRecord],
    front_ordinals: Sequence[int],
    feed: StudyFeed,
    problem: G1Problem,
    *,
    grid_side: int = 11,
    repeat_fronts: Sequence[Sequence[tuple[float, float]]] = (),
    evaluator: Callable[[StudyFeed, object, float, float], Evaluation] = evaluate,
    should_cancel: Callable[[], bool] | None = None,
    time_deadline: float | None = None,
    on_batch: Callable[[str, list[CandidateRecord]], None] | None = None,
    clock: Callable[[], float] = time.monotonic,
) -> VerificationResult:
    """Run mandatory re-evaluation, 2D grid check, and local neighbour/flag checks in §7.3 order."""
    by_ord = {c.ordinal: c for c in archive}
    front_recs = [by_ord[o] for o in front_ordinals if o in by_ord]
    max_ord = max((c.ordinal for c in archive), default=0)
    max_batch = max((c.batch for c in archive), default=0)

    results: dict[int, CandidateVerification] = {}
    extra: list[CandidateRecord] = []

    # ---- Step 1: Mandatory re-evaluation of every Pareto candidate (§11.2) ----
    for rec in front_recs:
        if time_deadline is not None and clock() >= time_deadline:
            return VerificationResult(
                complete=False,
                reason="verification incomplete: time budget exhausted during Pareto re-evaluation",
                candidate_results=results,
                extra_candidates=extra,
                grid_check={"status": "not_checked", "reason": "verification incomplete"},
                seed_stability=compute_seed_stability(repeat_fronts),
            )
        ver = reevaluate_candidate(rec, feed, problem, evaluator=evaluator)
        ver.flags = static_flags(rec, problem)
        results[rec.ordinal] = ver

    verified_recs = [rec for rec in front_recs if results[rec.ordinal].verified]
    verified_pts = [rec.obj_min for rec in verified_recs if rec.obj_min is not None]

    # ---- Step 2: 2D Grid check (§11.4) ----
    grid_check: dict
    if grid_side <= 0:
        grid_check = {"status": "not_checked", "reason": "grid check disabled"}
    elif (should_cancel and should_cancel()) or (time_deadline is not None and clock() >= time_deadline):
        grid_check = {"status": "not_checked", "reason": "skipped: time budget or cancel"}
    else:
        grid_recs, grid_done, grid_stop = evaluate_grid(
            feed,
            problem,
            grid_side,
            grid_side,
            start_ordinal=max_ord,
            start_batch=max_batch,
            evaluator=evaluator,
            should_cancel=should_cancel,
            time_deadline=time_deadline,
            on_batch=(lambda _b, recs: on_batch("grid", recs)) if on_batch else None,
            clock=clock,
        )
        extra.extend(grid_recs)
        max_ord = max((c.ordinal for c in extra), default=max_ord)
        max_batch = max((c.batch for c in extra), default=max_batch)
        if not grid_done:
            grid_check = {
                "status": "not_checked",
                "reason": grid_stop or "incomplete",
                "grid_side": grid_side,
                "points_evaluated": len(grid_recs),
            }
        else:
            grid_feas = [c.obj_min for c in grid_recs if c.obj_min is not None]
            g_idx = non_dominated_indices(grid_feas)
            grid_front = [grid_feas[i] for i in g_idx]
            igd_info = scaled_igd(verified_pts, grid_front)
            dominated_by_grid = sum(1 for p in verified_pts if any(dominates(gp, p, eps=1e-9) for gp in grid_front))
            grid_check = {
                "status": "search_incomplete" if dominated_by_grid > 0 else "checked",
                "grid_side": grid_side,
                "points_evaluated": len(grid_recs),
                "grid_feasible": len(grid_feas),
                "grid_front_size": len(grid_front),
                "dominated_front_candidates": dominated_by_grid,
                "grid_front_physical": [{"cge": float(-p[0]), "q_plus": float(p[1])} for p in grid_front],
                **igd_info,
            }

    # ---- Step 3: Local non-dominance & failure-adjacency checks (§11.3) ----
    t_lo, t_hi = problem.bounds["temperature_c"]
    er_lo, er_hi = problem.bounds["equivalence_ratio"]
    dt = NEIGHBOUR_DELTA_FRAC * (t_hi - t_lo)
    der = NEIGHBOUR_DELTA_FRAC * (er_hi - er_lo)

    all_failed = [c for c in archive if c.classified.outcome == "failed"] + [
        c for c in extra if c.classified.outcome == "failed"
    ]

    for rec in verified_recs:
        ver = results[rec.ordinal]
        if (should_cancel and should_cancel()) or (time_deadline is not None and clock() >= time_deadline):
            if "not checked" not in ver.flags:
                ver.flags.append("not checked")
            continue

        neighbours: list[CandidateRecord] = []
        max_batch += 1
        probes = [
            (max(t_lo, rec.temperature_c - dt), rec.equivalence_ratio),
            (min(t_hi, rec.temperature_c + dt), rec.equivalence_ratio),
            (rec.temperature_c, max(er_lo, rec.equivalence_ratio - der)),
            (rec.temperature_c, min(er_hi, rec.equivalence_ratio + der)),
        ]
        # Skip degenerate probes equal to the candidate itself (when candidate sits on a bound).
        unique_probes: list[tuple[float, float]] = []
        for pt_t, pt_er in probes:
            if abs(pt_t - rec.temperature_c) < 1e-12 and abs(pt_er - rec.equivalence_ratio) < 1e-12:
                continue
            unique_probes.append((pt_t, pt_er))

        for pt_t, pt_er in unique_probes:
            ev = evaluator(feed, problem.fixed, pt_t, pt_er)
            cl = problem.classify(ev)
            max_ord += 1
            nrec = CandidateRecord(
                ordinal=max_ord,
                batch=max_batch,
                source="neighbour",
                temperature_c=pt_t,
                equivalence_ratio=pt_er,
                evaluation=ev,
                classified=cl,
            )
            neighbours.append(nrec)
            extra.append(nrec)
            if cl.outcome == "failed":
                all_failed.append(nrec)

        if on_batch and neighbours:
            on_batch("neighbour", neighbours)

        cand_pt = rec.obj_min
        if cand_pt is not None and any(
            nrec.obj_min is not None and dominates(nrec.obj_min, cand_pt, eps=1e-9) for nrec in neighbours
        ):
            ver.flags.append("locally dominated")

        if any(_in_delta_box(rec, fail_rec, dt, der) for fail_rec in all_failed):
            ver.flags.append("failure-adjacent")

    return VerificationResult(
        complete=True,
        reason=None,
        candidate_results=results,
        extra_candidates=extra,
        grid_check=grid_check,
        seed_stability=compute_seed_stability(repeat_fronts),
    )
