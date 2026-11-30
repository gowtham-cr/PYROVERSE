"""AI models (M7): serves the registry, the HHV baseline card and ML predictions.

ML predictions are kept apart from engineering calculations: this service is the only backend code that imports
pyroverse_ml, and no engineering service calls it. Training runs once per process in a background thread
(about 20 s) from the curated dataset stored in the package.
"""

from __future__ import annotations

import threading

from sqlalchemy.orm import Session

from app.db.models import SimulationRun
from app.schemas.biomass import BiomassSampleIn
from app.schemas.ml import DatasetsOut, HhvPredictIn, HhvPredictOut, ModelsOut
from app.services.biomass import physics_results
from pyroverse_ml import hhv, registry
from pyroverse_sim.biomass import CharacterizationError

_lock = threading.Lock()
_state: dict = {"thread": None, "error": None}
TRAIN_TIMEOUT_S = 300


def _run() -> None:
    try:
        hhv.train()
    except Exception as e:  # reported through the status endpoint
        _state["error"] = f"{type(e).__name__}: {e}"


def ensure_training() -> threading.Thread:
    with _lock:
        if _state["thread"] is None:
            _state["thread"] = threading.Thread(target=_run, name="ml-hhv-train", daemon=True)
            _state["thread"].start()
        return _state["thread"]


def datasets() -> DatasetsOut:
    cur = hhv.load_dataset().curation
    return DatasetsOut(datasets=registry.DATASETS, curation={k: v for k, v in cur.items() if k != "excluded"})


def models() -> ModelsOut:
    t = ensure_training()
    if _state["error"]:
        return ModelsOut(state="failed", detail=_state["error"], tasks=registry.TASKS)
    if t.is_alive():
        return ModelsOut(
            state="training", detail="Training the HHV baseline (fixed protocol, about 20 s).", tasks=registry.TASKS
        )
    tr = hhv.train()
    return ModelsOut(state="ready", tasks=registry.TASKS, card=tr.card, test_points=tr.test_points)


def predict_hhv(db: Session, body: HhvPredictIn) -> HhvPredictOut:
    """Raises CharacterizationError (field-level) on invalid input."""
    measured = None
    if body.feed_run_id is not None:
        run = db.get(SimulationRun, body.feed_run_id)
        if run is None or run.kind != "biomass_characterization":
            raise CharacterizationError("feed_run_id", "no saved biomass characterization run with this id")
        char, hv = physics_results(BiomassSampleIn(**run.inputs))
        ult = char.ultimate.get("db")
        if ult is None or any(k not in ult for k in ("carbon", "hydrogen", "oxygen")):
            raise CharacterizationError("feed_run_id", "the run has no dry-basis ultimate analysis (C, H, O)")
        comp = {k: ult[k].value if k in ult else 0.0 for k in ("carbon", "hydrogen", "oxygen", "nitrogen", "sulfur")}
        if hv is not None and hv.method == "measured" and "db" in hv.hhv_constant_volume:
            measured = hv.hhv_constant_volume["db"].value
        source = f"saved run {run.name}"
    else:
        comp = {
            "carbon": body.carbon,
            "hydrogen": body.hydrogen,
            "oxygen": body.oxygen,
            "nitrogen": body.nitrogen,
            "sulfur": body.sulfur,
        }
        source = "entered composition"
    t = ensure_training()
    t.join(TRAIN_TIMEOUT_S)
    if _state["error"]:
        raise CharacterizationError("model", f"the baseline could not be trained: {_state['error']}")
    try:
        p = hhv.predict(comp["carbon"], comp["hydrogen"], comp["oxygen"], comp["nitrogen"], comp["sulfur"])
    except ValueError as e:
        raise CharacterizationError("carbon", str(e)) from e
    warnings = ["ML prediction: it does not replace a measured HHV and is not used by any engineering model."]
    if not p.in_domain:
        warnings.append("Outside the applicability domain of the training data: the interval may not hold.")
    if body.feed_run_id is not None:
        warnings.append(
            "If this feedstock's measurement is part of the training compilations, the comparison is not independent."
        )
    return HhvPredictOut(
        model_id=p.model_id,
        model_version=p.model_version,
        provenance="ml_prediction",
        hhv_mj_kg=p.hhv_mj_kg,
        lower_mj_kg=p.lower,
        upper_mj_kg=p.upper,
        level=1 - hhv.ALPHA,
        in_domain=p.in_domain,
        domain_notes=p.domain_notes,
        nn_distance=p.nn_distance,
        reference_cp_mj_kg=p.reference_cp_mj_kg,
        inputs_wt_pct_db={
            "C": comp["carbon"],
            "H": comp["hydrogen"],
            "O": comp["oxygen"],
            "N": comp["nitrogen"],
            "S": comp["sulfur"],
        },
        source=source,
        measured_hhv_mj_kg_db=measured,
        warnings=warnings,
    )
