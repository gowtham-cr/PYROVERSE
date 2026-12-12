"""Baseline HHV prediction from proximate analysis (M7, MSD docs/methodology/ml-baseline.md §11).

The same fixed protocol as the ultimate-analysis baseline (``hhv.run_protocol``: grouped hold-out test set, 5-fold
grouped validation for selection by MAE, all candidates reported on the test set, leave-one-compilation-out check,
90 % split-conformal interval, applicability domain), on the curated ``hhv_proximate_v1`` dataset. The engineering
reference is the Parikh, Channiwala & Ghosal (2005) proximate-analysis correlation. Every prediction carries provenance
``ml_prediction``; nothing here is an engineering calculation.
"""

from __future__ import annotations

import math
from dataclasses import dataclass
from functools import lru_cache

import numpy as np

from pyroverse_ml import hhv

MODEL_ID = "ml.hhv_proximate.baseline"
MODEL_VERSION = "1.0.0"
DATASET = "hhv_proximate_v1"
FEATURES = ("VM", "FC", "ASH")
#: VM + FC + ash on a dry basis must close to 100 ± this (wt%), as in the curation (MSD §11.1).
CLOSURE_TOL = 2.0
PARIKH_CITATION = (
    'J. Parikh, S. A. Channiwala and G. K. Ghosal, "A correlation for calculating HHV from proximate analysis of '
    'solid fuels," Fuel 84(5), 487–494, 2005. doi:10.1016/j.fuel.2004.10.010. Coefficients as quoted by '
    "D. R. Nhuchhen and M. T. Afzal, Bioengineering 4(1), 7 (2017), Table 2, Eq. 12."
)


def parikh_reference(X: np.ndarray) -> np.ndarray:
    """HHV = 0.3536·FC + 0.1559·VM − 0.0078·ASH (MJ/kg; wt% dry basis); an engineering reference, not ML."""
    vm, fc, ash = X[:, 0], X[:, 1], X[:, 2]
    return 0.3536 * fc + 0.1559 * vm - 0.0078 * ash


def _fuel_ratio(X: np.ndarray) -> np.ndarray:
    """Fuel ratio FC/VM; used only in the validation-only feature experiment."""
    return (X[:, 1] / X[:, 0])[:, None]


SPEC = hhv.TaskSpec(
    MODEL_ID,
    MODEL_VERSION,
    DATASET,
    FEATURES,
    "HHV (MJ/kg, dry basis) from proximate analysis VM, FC, ash (wt%, dry basis)",
    hhv.Reference("parikh_2005", "Parikh, Channiwala & Ghosal (2005)", PARIKH_CITATION, parikh_reference),
    ("FC/VM",),
    _fuel_ratio,
)


def load_dataset() -> hhv.Dataset:
    return hhv.load_task_dataset(DATASET, FEATURES)


@lru_cache(maxsize=1)
def train() -> hhv.Trained:
    """Run the fixed protocol once for HHV from proximate analysis and return the served model with its card."""
    return hhv.run_protocol(SPEC)


@dataclass
class Prediction:
    hhv_mj_kg: float
    lower: float
    upper: float
    in_domain: bool
    domain_notes: list[str]
    nn_distance: float
    reference_mj_kg: float
    model_id: str = MODEL_ID
    model_version: str = MODEL_VERSION
    provenance: str = hhv.PROVENANCE
    dataset: str = DATASET
    dataset_sha256: str = ""
    selected_algorithm: str = ""


def predict(vm: float, fc: float, ash: float) -> Prediction:
    for name, v in zip(FEATURES, (vm, fc, ash), strict=True):
        if not math.isfinite(v) or not 0 <= v <= 100:
            raise ValueError(f"{name} must be between 0 and 100 wt%")
    total = vm + fc + ash
    if abs(total - 100.0) > CLOSURE_TOL:
        raise ValueError(
            f"VM + FC + ash = {total:.2f} wt%: on a dry basis they must sum to 100 ± {CLOSURE_TOL:g} wt% "
            "(fixed carbon is normally found by difference)"
        )
    t = train()
    x = np.array([vm, fc, ash], dtype=float)
    p = float(t.model.predict(x[None, :])[0])
    ok, notes, d = t.domain.check(x)
    ref = float(parikh_reference(x[None, :])[0])
    return Prediction(
        p,
        p - t.q90,
        p + t.q90,
        ok,
        notes,
        d,
        ref,
        dataset=t.card["dataset"],
        dataset_sha256=t.card["dataset_sha256"],
        selected_algorithm=t.model_name,
    )
