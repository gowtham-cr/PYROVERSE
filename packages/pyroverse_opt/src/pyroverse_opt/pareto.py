"""Pareto dominance, non-dominated sorting, 2D hypervolume and Q7(b) scaled IGD (MSD optimization.md §9, §11.4, §16).

All internal computations operate in minimization space: for G1, ``(-cge, q_plus)``.
"""

from __future__ import annotations

import math
from collections.abc import Sequence

import numpy as np

HV_REF_MARGIN = 0.10
"""Default outward reference-point margin for normalized 2D hypervolume (MSD §9, D-OP-15; provisional, no source)."""


def dominates(a: tuple[float, float], b: tuple[float, float], eps: float = 0.0) -> bool:
    """True when ``a`` weakly beats ``b`` on both objectives and strictly beats ``b`` on at least one (minimization)."""
    return (a[0] <= b[0] + eps and a[1] <= b[1] + eps) and (a[0] < b[0] - eps or a[1] < b[1] - eps)


def non_dominated_indices(points: Sequence[tuple[float, float]]) -> list[int]:
    """Indices of non-dominated points (minimization). Exact tie on both objectives keeps the first index."""
    n = len(points)
    if n == 0:
        return []
    # Sort ascending by objective 0, then objective 1, then original index for determinism.
    order = sorted(range(n), key=lambda i: (points[i][0], points[i][1], i))
    front: list[int] = []
    best_y = math.inf
    last_xy: tuple[float, float] | None = None
    for idx in order:
        x, y = points[idx]
        if last_xy is not None and x == last_xy[0] and y == last_xy[1]:
            continue
        if y < best_y:
            front.append(idx)
            best_y = y
            last_xy = (x, y)
    return front


def non_dominated_ranks(points: Sequence[tuple[float, float]]) -> list[int]:
    """0-based Pareto front rank of each point (minimization). Identical objective pairs get the same rank."""
    n = len(points)
    ranks = [-1] * n
    remaining = list(range(n))
    rank = 0
    while remaining:
        sub = [points[i] for i in remaining]
        front_local = non_dominated_indices(sub)
        front_vals = {sub[k] for k in front_local}
        next_remaining: list[int] = []
        for orig_idx in remaining:
            if points[orig_idx] in front_vals:
                ranks[orig_idx] = rank
            else:
                next_remaining.append(orig_idx)
        remaining = next_remaining
        rank += 1
    return ranks


def hypervolume_2d(points: Sequence[tuple[float, float]], ref: tuple[float, float]) -> float:
    """Exact 2D hypervolume dominated by ``points`` and bounded above by ``ref`` (minimization)."""
    valid = [p for p in points if p[0] <= ref[0] and p[1] <= ref[1]]
    if not valid:
        return 0.0
    front = [valid[i] for i in non_dominated_indices(valid)]
    front.sort(key=lambda p: p[0])
    hv = 0.0
    prev_y = ref[1]
    for x, y in front:
        if y < prev_y:
            hv += (ref[0] - x) * (prev_y - y)
            prev_y = y
    return float(hv)


def normalized_hypervolume_history(
    archive_by_batch: Sequence[tuple[int, Sequence[tuple[float, float]]]],
    margin: float = HV_REF_MARGIN,
) -> dict:
    """Post-run normalized 2D hypervolume history against one fixed archive reference point (MSD §9, R-22).

    ``archive_by_batch`` is an ordered sequence of ``(batch_number, feasible_min_points)``.
    Objectives are normalized to [0, 1] using the min and max over ALL feasible archived candidates, and the reference
    point is placed at ``(1 + margin, 1 + margin)``.
    """
    all_pts = [p for _, pts in archive_by_batch for p in pts]
    if not all_pts:
        return {
            "feasible": False,
            "margin": margin,
            "reference_point_min": None,
            "reference_point_physical": None,
            "bounds_min": None,
            "history": [],
        }
    arr = np.asarray(all_pts, dtype=float)
    lo = arr.min(axis=0)
    hi = arr.max(axis=0)
    span = np.where((hi - lo) > 1e-12, hi - lo, 1.0)
    ref_norm = (1.0 + margin, 1.0 + margin)
    ref_min = (float(lo[0] + (1.0 + margin) * span[0]), float(lo[1] + (1.0 + margin) * span[1]))
    # Physical G1 reference point: CGE = -ref_min[0], Q+ = ref_min[1].
    ref_phys = {"cge": float(-ref_min[0]), "q_plus": float(ref_min[1])}

    def norm(p: tuple[float, float]) -> tuple[float, float]:
        return (float((p[0] - lo[0]) / span[0]), float((p[1] - lo[1]) / span[1]))

    seen: list[tuple[float, float]] = []
    history: list[dict] = []
    for batch, pts in archive_by_batch:
        seen.extend(norm(p) for p in pts)
        front_idx = non_dominated_indices(seen)
        hv = hypervolume_2d([seen[i] for i in front_idx], ref_norm) if seen else 0.0
        history.append({"batch": int(batch), "hypervolume": float(hv), "front_size": len(front_idx)})

    return {
        "feasible": True,
        "margin": margin,
        "reference_point_min": [ref_min[0], ref_min[1]],
        "reference_point_physical": ref_phys,
        "bounds_min": {"lo": [float(lo[0]), float(lo[1])], "hi": [float(hi[0]), float(hi[1])]},
        "history": history,
    }


def scaled_igd(
    front_min: Sequence[tuple[float, float]],
    ref_front_min: Sequence[tuple[float, float]],
) -> dict:
    """Q7(b) reference-resolution rule (MSD §16 items 5 and 6).

    Both objectives are scaled to [0, 1] by the min and max of each objective over ``ref_front_min``. The reference
    resolution ``r`` is the mean Euclidean distance between neighbouring reference points ordered along objective 0.

    Q7(b) as amended 2026-12-08 (MSD §16, §21.3): the check passes when ``IGD+(front -> reference) <= r``, reported as
    ``passed_igd_plus``. ``passed`` (plain ``IGD <= r``, the rule decided 2026-12-04) is still returned so stored
    study summaries keep their meaning; plain IGD counts reference points that the front strictly dominates as error.
    """
    if len(ref_front_min) == 0:
        return {
            "igd": None,
            "igd_plus": None,
            "resolution_r": None,
            "passed": False,
            "passed_igd_plus": False,
            "ref_dominated_by_front": 0,
            "n_front": len(front_min),
            "n_ref": 0,
        }
    ref_arr = np.asarray(ref_front_min, dtype=float)
    lo = ref_arr.min(axis=0)
    hi = ref_arr.max(axis=0)
    span = np.where((hi - lo) > 1e-12, hi - lo, 1.0)
    ref_s = (ref_arr - lo) / span
    order = np.argsort(ref_s[:, 0], kind="mergesort")
    ref_sorted = ref_s[order]
    if len(ref_sorted) > 1:
        diffs = np.diff(ref_sorted, axis=0)
        resolution_r = float(np.mean(np.linalg.norm(diffs, axis=1)))
    else:
        resolution_r = 0.0

    if len(front_min) == 0:
        return {
            "igd": float("inf"),
            "igd_plus": float("inf"),
            "resolution_r": resolution_r,
            "passed": False,
            "passed_igd_plus": False,
            "ref_dominated_by_front": 0,
            "n_front": 0,
            "n_ref": len(ref_front_min),
        }

    f_arr = np.asarray(front_min, dtype=float)
    f_s = (f_arr - lo) / span
    # Pairwise distances: shape (n_ref, n_front)
    delta = f_s[None, :, :] - ref_sorted[:, None, :]
    dists = np.linalg.norm(delta, axis=2)
    igd = float(np.mean(dists.min(axis=1)))
    # Ishibuchi et al. (2015) IGD+: d+(r, f) = ||max(f - r, 0)||_2 (minimization).
    # Equals 0 when a continuous front point dominates a discrete grid reference point, while penalizing gaps.
    plus_dists = np.linalg.norm(np.maximum(delta, 0.0), axis=2)
    igd_plus = float(np.mean(plus_dists.min(axis=1)))
    ref_dom = int(
        np.sum(
            np.any(
                (delta[:, :, 0] <= 0.0) & (delta[:, :, 1] <= 0.0) & ((delta[:, :, 0] < 0.0) | (delta[:, :, 1] < 0.0)),
                axis=1,
            )
        )
    )
    return {
        "igd": igd,
        "igd_plus": igd_plus,
        "resolution_r": resolution_r,
        "passed": bool(igd <= resolution_r),
        "passed_igd_plus": bool(igd_plus <= resolution_r),
        "ref_dominated_by_front": ref_dom,
        "n_front": len(front_min),
        "n_ref": len(ref_front_min),
    }
