"""Baseline HHV prediction from ultimate analysis (M7, MSD docs/methodology/ml-baseline.md §4–§6).

Protocol fixed before training: grouped hold-out test set (20 % of feedstock-name groups), 5-fold grouped validation
for selection by MAE, all candidates reported on the test set, leave-one-compilation-out check, 90 % split-conformal
interval from grouped out-of-fold residuals, applicability domain from element ranges and nearest-neighbour distance.
Every prediction carries provenance ``ml_prediction``; nothing here is an engineering calculation.
"""

from __future__ import annotations

import csv
import hashlib
import json
import math
from dataclasses import dataclass, field
from functools import lru_cache
from importlib.resources import files

import numpy as np
from sklearn.base import clone
from sklearn.ensemble import HistGradientBoostingRegressor, RandomForestRegressor
from sklearn.linear_model import LinearRegression
from sklearn.metrics import mean_absolute_error, mean_squared_error, r2_score
from sklearn.model_selection import GroupKFold, GroupShuffleSplit

from pyroverse_sim.biomass.heating_value import channiwala_parikh

MODEL_ID = "ml.hhv_ultimate.baseline"
MODEL_VERSION = "1.0.0"
DATASET = "hhv_ultimate_v1"
FEATURES = ("C", "H", "O", "N", "S")
TARGET = "HHV"
SPLIT_SEED = 20261129
TEST_FRACTION = 0.2
N_FOLDS = 5
ALPHA = 0.10  # 90 % prediction interval
DOMAIN_PERCENTILE = 95.0
PROVENANCE = "ml_prediction"


def candidates() -> dict:
    """Baseline candidates with fixed hyperparameters (no search, D-ML-5)."""
    return {
        "linear": LinearRegression(),
        "random_forest": RandomForestRegressor(n_estimators=300, min_samples_leaf=2, random_state=0, n_jobs=1),
        "gradient_boosting": HistGradientBoostingRegressor(max_iter=300, learning_rate=0.05, random_state=0),
    }


@dataclass(frozen=True)
class Dataset:
    X: np.ndarray
    y: np.ndarray
    groups: np.ndarray
    sources: np.ndarray
    names: np.ndarray
    sha256: str
    curation: dict


def _data_file(name: str):
    return files("pyroverse_ml").joinpath("data", name)


@lru_cache(maxsize=1)
def load_dataset() -> Dataset:
    raw = _data_file(f"{DATASET}.csv").read_bytes()
    rows = list(csv.DictReader(raw.decode("utf-8").splitlines()))
    curation = json.loads(_data_file(f"{DATASET}_curation.json").read_text(encoding="utf-8"))
    return Dataset(
        X=np.array([[float(r[k]) for k in FEATURES] for r in rows]),
        y=np.array([float(r[TARGET]) for r in rows]),
        groups=np.array([r["group"] for r in rows]),
        sources=np.array([r["source"] for r in rows]),
        names=np.array([r["name"] for r in rows]),
        sha256=hashlib.sha256(raw).hexdigest(),
        curation=curation,
    )


def metrics(y: np.ndarray, p: np.ndarray) -> dict[str, float]:
    return {
        "n": int(len(y)),
        "mae": float(mean_absolute_error(y, p)),
        "rmse": float(math.sqrt(mean_squared_error(y, p))),
        "r2": float(r2_score(y, p)),
    }


def cp_reference(X: np.ndarray) -> np.ndarray:
    """Channiwala & Parikh (2002) via M1 (HV-3), ash = max(0, 100 − ΣCHONS); an engineering reference, not ML."""
    out = []
    for c, h, o, n, s in X:
        out.append(channiwala_parikh(c, h, s, o, n, max(0.0, 100.0 - (c + h + o + n + s))))
    return np.array(out)


@dataclass
class Domain:
    lo: np.ndarray
    hi: np.ndarray
    mean: np.ndarray
    scale: np.ndarray
    Xs: np.ndarray
    threshold: float

    def check(self, x: np.ndarray) -> tuple[bool, list[str], float]:
        reasons = [
            f"{f} = {v:g} wt% outside the training range {a:g}–{b:g}"
            for f, v, a, b in zip(FEATURES, x, self.lo, self.hi, strict=True)
            if not a <= v <= b
        ]
        d = float(np.min(np.linalg.norm(self.Xs - (x - self.mean) / self.scale, axis=1)))
        if d > self.threshold:
            reasons.append(f"composition far from the training data (distance {d:.2f} > {self.threshold:.2f})")
        return not reasons, reasons, d


def _domain(X: np.ndarray) -> Domain:
    mean, scale = X.mean(axis=0), X.std(axis=0)
    scale[scale == 0] = 1.0
    Xs = (X - mean) / scale
    d = np.linalg.norm(Xs[:, None, :] - Xs[None, :, :], axis=2)
    np.fill_diagonal(d, np.inf)
    return Domain(X.min(axis=0), X.max(axis=0), mean, scale, Xs, float(np.percentile(d.min(axis=1), DOMAIN_PERCENTILE)))


@dataclass
class Trained:
    model_name: str
    model: object
    q90: float
    domain: Domain
    card: dict = field(default_factory=dict)
    test_points: list[dict] = field(default_factory=list)


def split(ds: Dataset) -> tuple[np.ndarray, np.ndarray]:
    gss = GroupShuffleSplit(n_splits=1, test_size=TEST_FRACTION, random_state=SPLIT_SEED)
    train, test = next(gss.split(ds.X, ds.y, ds.groups))
    return np.sort(train), np.sort(test)


def _oof(model, X, y, groups) -> tuple[np.ndarray, list[dict]]:
    oof = np.empty_like(y)
    folds = []
    for tr, va in GroupKFold(n_splits=N_FOLDS).split(X, y, groups):
        m = clone(model).fit(X[tr], y[tr])
        oof[va] = m.predict(X[va])
        folds.append(metrics(y[va], oof[va]))
    return oof, folds


def _loco(name: str, ds: Dataset) -> list[dict]:
    out = []
    for src in sorted(set(ds.sources)):
        te = ds.sources == src
        test_groups = set(ds.groups[te])
        tr = ~te & np.array([g not in test_groups for g in ds.groups])
        m = clone(candidates()[name]).fit(ds.X[tr], ds.y[tr])
        out.append({"held_out_source": src, "n_train": int(tr.sum()), **metrics(ds.y[te], m.predict(ds.X[te]))})
    return out


@lru_cache(maxsize=1)
def train() -> Trained:
    """Run the fixed protocol once and return the served model with its card."""
    ds = load_dataset()
    tr, te = split(ds)
    Xtr, ytr, gtr = ds.X[tr], ds.y[tr], ds.groups[tr]
    assert not set(gtr) & set(ds.groups[te]), "train/test groups overlap"

    validation, oofs = {}, {}
    for name, model in candidates().items():
        oof, folds = _oof(model, Xtr, ytr, gtr)
        oofs[name] = oof
        validation[name] = {
            "folds": folds,
            "mae_mean": float(np.mean([f["mae"] for f in folds])),
            "mae_sd": float(np.std([f["mae"] for f in folds], ddof=1)),
            "rmse_mean": float(np.mean([f["rmse"] for f in folds])),
            "r2_mean": float(np.mean([f["r2"] for f in folds])),
        }
    selected = min(validation, key=lambda k: validation[k]["mae_mean"])

    test = {}
    fitted = {}
    for name, model in candidates().items():
        fitted[name] = clone(model).fit(Xtr, ytr)
        test[name] = metrics(ds.y[te], fitted[name].predict(ds.X[te]))
    reference = metrics(ds.y[te], cp_reference(ds.X[te]))

    res = np.sort(np.abs(ytr - oofs[selected]))
    k = min(len(res), math.ceil((len(res) + 1) * (1 - ALPHA)))
    q90 = float(res[k - 1])
    p_te = fitted[selected].predict(ds.X[te])
    coverage = float(np.mean(np.abs(ds.y[te] - p_te) <= q90))
    domain = _domain(Xtr)
    in_dom = [domain.check(x)[0] for x in ds.X[te]]

    card = {
        "model_id": MODEL_ID,
        "model_version": MODEL_VERSION,
        "task": "HHV (MJ/kg, dry basis) from ultimate analysis C, H, O, N, S (wt%, dry basis)",
        "dataset": DATASET,
        "dataset_sha256": ds.sha256,
        "n_rows": int(len(ds.y)),
        "n_groups": int(len(set(ds.groups))),
        "split": {
            "method": f"GroupShuffleSplit by feedstock name, test fraction {TEST_FRACTION}, seed {SPLIT_SEED}",
            "n_train": int(len(tr)),
            "n_test": int(len(te)),
            "train_groups": int(len(set(gtr))),
            "test_groups": int(len(set(ds.groups[te]))),
            "validation": f"{N_FOLDS}-fold GroupKFold on the training set",
        },
        "selected": selected,
        "selection_rule": "lowest mean validation MAE",
        "validation": validation,
        "test": test,
        "reference_channiwala_parikh_test": reference,
        "leave_one_compilation_out": _loco(selected, ds),
        "interval": {
            "method": "split-conformal on grouped out-of-fold absolute residuals",
            "level": 1 - ALPHA,
            "half_width_mj_kg": q90,
            "test_coverage": coverage,
        },
        "domain": {
            "ranges_wt_pct": {f: [float(a), float(b)] for f, a, b in zip(FEATURES, domain.lo, domain.hi, strict=True)},
            "nn_distance_threshold": domain.threshold,
            "test_in_domain_fraction": float(np.mean(in_dom)),
        },
        "provenance": PROVENANCE,
    }
    points = [
        {"name": str(ds.names[i]), "source": str(ds.sources[i]), "measured": float(ds.y[i]), "predicted": float(p)}
        for i, p in zip(te, p_te, strict=True)
    ]
    # The served model is the selected candidate fitted on the training set only (the test set stays held out).
    return Trained(selected, fitted[selected], q90, domain, card, points)


@dataclass
class Prediction:
    hhv_mj_kg: float
    lower: float
    upper: float
    in_domain: bool
    domain_notes: list[str]
    nn_distance: float
    reference_cp_mj_kg: float
    model_id: str = MODEL_ID
    model_version: str = MODEL_VERSION
    provenance: str = PROVENANCE


def predict(c: float, h: float, o: float, n: float, s: float) -> Prediction:
    for name, v in zip(FEATURES, (c, h, o, n, s), strict=True):
        if not (0 <= v <= 100) or not math.isfinite(v):
            raise ValueError(f"{name} must be between 0 and 100 wt%")
    if c + h + o + n + s > 100.5:
        raise ValueError("C + H + O + N + S exceed 100 wt% (dry basis)")
    t = train()
    x = np.array([c, h, o, n, s], dtype=float)
    p = float(t.model.predict(x[None, :])[0])
    ok, notes, d = t.domain.check(x)
    ref = float(cp_reference(x[None, :])[0])
    return Prediction(p, p - t.q90, p + t.q90, ok, notes, d, ref)
