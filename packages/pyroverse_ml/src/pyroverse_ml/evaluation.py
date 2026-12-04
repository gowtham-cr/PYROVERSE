"""Evaluation report of a trained HHV baseline (M7, MSD docs/methodology/ml-baseline.md §12).

Nothing here selects, tunes or changes a model. The served model, its card and its held-out test set are fixed by
``hhv.run_protocol``. This report adds, from the same held-out predictions:

* grouped-bootstrap 95 % confidence intervals of the test MAE, RMSE and R² of every candidate and of the reference
  correlation, and paired intervals of their MAE differences (so a difference is not read from point values alone);
* interval coverage at several levels, by compilation and by applicability-domain status, and under
  leave-one-compilation-out shift;
* per-compilation errors and residuals of the selected model and the reference;
* a leakage audit: test rows whose composition matches a training row under a different feedstock name, with the
  metrics recomputed without them;
* a dataset-quality check: near-identical compositions with different measured HHV (a floor on achievable error);
* a feature-engineering experiment on the **training set only** (grouped validation), whose result is reported and
  not adopted: the served model keeps its features, and the test set is not used for it.
"""

from __future__ import annotations

import math
from functools import lru_cache

import numpy as np
from scipy.stats import binom
from sklearn.base import clone

from pyroverse_ml import hhv, hhv_proximate

BOOTSTRAP_N = 2000
BOOTSTRAP_SEED = 20261204
LEVELS = (0.5, 0.8, 0.9, 0.95)
NEAR_TOL_WT_PCT = 0.1  # compositions equal to within this on every feature count as near-identical
MAX_EXAMPLES = 10


def _fast_metrics(y: np.ndarray, p: np.ndarray) -> tuple[float, float, float]:
    """MAE, RMSE and R². R² is undefined (NaN) when every target is equal: it has no variance to explain."""
    e = y - p
    ss_tot = float(np.sum((y - y.mean()) ** 2))
    r2 = 1.0 - float(np.sum(e**2)) / ss_tot if ss_tot > 0 else math.nan
    return float(np.mean(np.abs(e))), float(np.sqrt(np.mean(e**2))), r2


def _ci(values: np.ndarray) -> list[float]:
    """Percentile 95 % interval over the resamples where the metric is defined."""
    v = values[np.isfinite(values)]
    return [float(np.percentile(v, 2.5)), float(np.percentile(v, 97.5))]


def bootstrap(y: np.ndarray, preds: dict[str, np.ndarray], groups: np.ndarray, pairs: list[tuple[str, str]]) -> dict:
    """Grouped (cluster) bootstrap over test feedstock groups: percentile 95 % intervals, fixed seed."""
    names = sorted(set(groups))
    index = [np.flatnonzero(groups == g) for g in names]
    rng = np.random.default_rng(BOOTSTRAP_SEED)
    draws = {k: np.empty((BOOTSTRAP_N, 3)) for k in preds}
    for b in range(BOOTSTRAP_N):
        idx = np.concatenate([index[i] for i in rng.integers(0, len(index), len(index))])
        for k, p in preds.items():
            draws[k][b] = _fast_metrics(y[idx], p[idx])
    ci = {k: {m: _ci(d[:, j]) for j, m in enumerate(("mae", "rmse", "r2"))} for k, d in draws.items()}
    undefined = int(max(np.isnan(d[:, 2]).sum() for d in draws.values()))
    paired = []
    for a, r in pairs:
        diff = draws[a][:, 0] - draws[r][:, 0]
        point = float(np.mean(np.abs(y - preds[a])) - np.mean(np.abs(y - preds[r])))
        lo, hi = _ci(diff)
        paired.append(
            {
                "a": a,
                "b": r,
                "mae_difference": point,
                "ci95": [lo, hi],
                "conclusion": "a lower" if hi < 0 else "b lower" if lo > 0 else "not distinguishable",
            }
        )
    method = (
        f"grouped bootstrap over test feedstock groups, {BOOTSTRAP_N} resamples, seed {BOOTSTRAP_SEED}, "
        "percentile intervals"
    )
    if undefined:
        method += f"; R² undefined in {undefined} resamples (all targets equal), its interval uses the others"
    return {
        "method": method,
        "n_groups": len(names),
        "ci95": ci,
        "paired_mae": paired,
    }


def _near(Xa: np.ndarray, Xb: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """For each row of Xa: index of the row of Xb with the smallest largest-feature difference, and that difference."""
    d = np.max(np.abs(Xa[:, None, :] - Xb[None, :, :]), axis=2)
    j = np.argmin(d, axis=1)
    return j, d[np.arange(len(Xa)), j]


def leakage_audit(ds: hhv.Dataset, tr: np.ndarray, te: np.ndarray, p_sel: np.ndarray, p_ref: np.ndarray) -> dict:
    j, d = _near(ds.X[te], ds.X[tr])
    near = d <= NEAR_TOL_WT_PCT
    examples = [
        {
            "test_name": str(ds.names[te][i]),
            "test_source": str(ds.sources[te][i]),
            "train_name": str(ds.names[tr][j[i]]),
            "train_source": str(ds.sources[tr][j[i]]),
            "max_feature_difference_wt_pct": float(d[i]),
            "test_hhv": float(ds.y[te][i]),
            "train_hhv": float(ds.y[tr][j[i]]),
        }
        for i in np.flatnonzero(near)[:MAX_EXAMPLES]
    ]
    keep = ~near
    y = ds.y[te]
    return {
        "rule": f"a test row whose every feature is within {NEAR_TOL_WT_PCT:g} wt% of a training row "
        "(the groups differ by construction, so the feedstock names differ). A match can be a copy under another "
        "name or a different material with a coincidentally equal analysis (likelier with fewer features), so this "
        "is a sensitivity check, not a count of copies",
        "n_test": int(len(te)),
        "n_near_identical": int(near.sum()),
        "examples": examples,
        "without_near_identical": {
            "n": int(keep.sum()),
            "selected": hhv.metrics(y[keep], p_sel[keep]) if keep.sum() > 1 else None,
            "reference": hhv.metrics(y[keep], p_ref[keep]) if keep.sum() > 1 else None,
        },
    }


def label_noise(ds: hhv.Dataset) -> dict:
    """Pairs of rows from different groups with near-identical compositions: how far apart are their measured HHVs?"""
    d = np.max(np.abs(ds.X[:, None, :] - ds.X[None, :, :]), axis=2)
    iu = np.triu_indices(len(ds.y), k=1)
    mask = (d[iu] <= NEAR_TOL_WT_PCT) & (ds.groups[iu[0]] != ds.groups[iu[1]])
    dy = np.abs(ds.y[iu[0]][mask] - ds.y[iu[1]][mask])
    out = {
        "rule": f"rows from different groups with every feature within {NEAR_TOL_WT_PCT:g} wt%",
        "n_pairs": int(mask.sum()),
    }
    if mask.any():
        out |= {"abs_hhv_difference_median": float(np.median(dy)), "abs_hhv_difference_max": float(dy.max())}
    return out


def dataset_summary(ds: hhv.Dataset, features: tuple[str, ...]) -> list[dict]:
    out = []
    for src in sorted(set(ds.sources)):
        m = ds.sources == src
        out.append(
            {
                "source": src,
                "n": int(m.sum()),
                "groups": int(len(set(ds.groups[m]))),
                "hhv": [float(ds.y[m].min()), float(np.median(ds.y[m])), float(ds.y[m].max())],
                "ranges_wt_pct": {
                    f: [float(ds.X[m, i].min()), float(ds.X[m, i].max())] for i, f in enumerate(features)
                },
            }
        )
    return out


def feature_experiment(t: hhv.Trained, ds: hhv.Dataset) -> dict | None:
    """Validation-only: the same grouped folds of the training set, with the task's derived features appended."""
    spec = t.spec
    if spec.derived is None:
        return None
    tr = t.train_idx
    X = ds.X[tr]
    Xa = np.column_stack([X, spec.derived(X)])
    rows = {}
    for name, model in hhv.candidates().items():
        _, folds = hhv._oof(model, Xa, ds.y[tr], ds.groups[tr])
        base = [f["mae"] for f in t.card["validation"][name]["folds"]]
        aug = [f["mae"] for f in folds]
        diff = np.array(aug) - np.array(base)
        rows[name] = {
            "base_mae_mean": float(np.mean(base)),
            "augmented_mae_mean": float(np.mean(aug)),
            "augmented_mae_sd": float(np.std(aug, ddof=1)),
            "fold_differences": [float(v) for v in diff],
            "folds_improved": int((diff < 0).sum()),
        }
    return {
        "features_added": list(spec.derived_names),
        "data": "training set only, the same 5 grouped folds as model selection; the test set is not used",
        "candidates": rows,
        "adopted": False,
        "note": "Reported, not adopted: the served model keeps its features. Adopting derived features would be a new "
        "model version, selected on validation and tested once.",
    }


def evaluate(t: hhv.Trained) -> dict:
    spec = t.spec
    ds = hhv.load_task_dataset(spec.dataset, spec.features)
    tr, te = t.train_idx, t.test_idx
    y, g, src = ds.y[te], ds.groups[te], ds.sources[te]
    sel = t.model_name
    ref = spec.reference.key
    preds = {name: m.predict(ds.X[te]) for name, m in t.fitted.items()}
    preds[ref] = spec.reference.fn(ds.X[te])
    p = preds[sel]
    others = [k for k in t.fitted if k != sel]
    pairs = [(sel, ref), *((k, ref) for k in others), *((sel, k) for k in others)]

    covered = np.abs(y - p) <= t.q90
    in_dom = np.array([t.domain.check(x)[0] for x in ds.X[te]])

    def cov_block(mask: np.ndarray) -> dict:
        n = int(mask.sum())
        if n == 0:
            return {"n": 0}
        return {
            "n": n,
            "coverage": float(covered[mask].mean()),
            "mae": float(np.mean(np.abs(y[mask] - p[mask]))),
            "reference_mae": float(np.mean(np.abs(y[mask] - preds[ref][mask]))),
            "bias": float(np.mean(p[mask] - y[mask])),
            "reference_bias": float(np.mean(preds[ref][mask] - y[mask])),
        }

    levels = []
    for lv in LEVELS:
        q = hhv.conformal_quantile(t.oof_residuals, 1 - lv)
        lo, hi = binom.ppf([0.025, 0.975], len(y), lv) / len(y)
        levels.append(
            {
                "level": lv,
                "half_width_mj_kg": q,
                "test_coverage": float(np.mean(np.abs(y - p) <= q)),
                "nominal_range": [float(lo), float(hi)],
            }
        )

    loco = []
    for s, ltr, lte in hhv.loco_masks(ds):
        m = clone(hhv.candidates()[sel]).fit(ds.X[ltr], ds.y[ltr])
        r = np.abs(ds.y[lte] - m.predict(ds.X[lte]))
        loco.append(
            {"held_out_source": s, "n": int(lte.sum()), "coverage_at_served_half_width": float(np.mean(r <= t.q90))}
        )

    points = [
        {
            "name": str(ds.names[i]),
            "source": str(ds.sources[i]),
            "measured": float(ds.y[i]),
            "predicted": float(p[k]),
            "reference": float(preds[ref][k]),
            "in_domain": bool(in_dom[k]),
            "covered": bool(covered[k]),
        }
        for k, i in enumerate(te)
    ]
    return {
        "model_id": spec.model_id,
        "model_version": spec.model_version,
        "selected": sel,
        "reference": ref,
        "test_bootstrap": bootstrap(y, preds, g, pairs),
        "coverage": {
            "levels": levels,
            "by_source": {s: cov_block(src == s) for s in sorted(set(src))},
            "by_domain": {"in_domain": cov_block(in_dom), "out_of_domain": cov_block(~in_dom)},
            "leave_one_compilation_out": loco,
        },
        "leakage": leakage_audit(ds, tr, te, p, preds[ref]),
        "label_noise": label_noise(ds),
        "dataset_summary": dataset_summary(ds, spec.features),
        "feature_experiment": feature_experiment(t, ds),
        "points": points,
    }


@lru_cache(maxsize=4)
def report(task_id: str) -> dict:
    """The evaluation report of a trained task (``hhv_ultimate`` or ``hhv_proximate``), computed once per process."""
    trainers = {"hhv_ultimate": hhv.train, "hhv_proximate": hhv_proximate.train}
    if task_id not in trainers:
        raise KeyError(f"no trained task {task_id!r}")
    return evaluate(trainers[task_id]())
