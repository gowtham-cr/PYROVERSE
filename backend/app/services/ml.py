"""AI models (M7): serves the registry, the HHV baseline cards, their evaluation reports and ML predictions.

ML predictions are kept apart from engineering calculations: this service is the only backend code that imports
pyroverse_ml, and no engineering service calls it. Training runs once per process in a background thread from the
curated datasets stored in the package: both HHV baselines first (predictions wait only for these), then their
evaluation reports (MSD docs/methodology/ml-baseline.md §12).
"""

from __future__ import annotations

import threading

from sqlalchemy.orm import Session

from app.db.models import SimulationRun
from app.schemas.biomass import BiomassSampleIn
from app.schemas.ml import (
    DatasetsOut,
    HhvPredictIn,
    HhvPredictOut,
    HhvProximatePredictIn,
    HhvProximatePredictOut,
    ModelCardOut,
    ModelsOut,
    TrainedModelOut,
)
from app.services.biomass import physics_results
from pyroverse_ml import evaluation, hhv, hhv_proximate, registry
from pyroverse_sim.biomass import CharacterizationError

_lock = threading.Lock()
_state: dict = {"thread": None, "error": None, "trained": threading.Event()}
TRAIN_TIMEOUT_S = 300
#: Trained tasks, in the order they are trained and listed.
TASKS = {"hhv_ultimate": hhv, "hhv_proximate": hhv_proximate}
ML_WARNING = "ML prediction: it does not replace a measured HHV and is not used by any engineering model."


def _run() -> None:
    try:
        for module in TASKS.values():
            module.train()
        _state["trained"].set()
        for task_id in TASKS:
            evaluation.report(task_id)
    except Exception as e:  # reported through the status endpoint
        _state["error"] = f"{type(e).__name__}: {e}"
        _state["trained"].set()


def ensure_training() -> threading.Thread:
    with _lock:
        if _state["thread"] is None:
            _state["thread"] = threading.Thread(target=_run, name="ml-hhv-train", daemon=True)
            _state["thread"].start()
        return _state["thread"]


def datasets() -> DatasetsOut:
    curations = [{k: v for k, v in m.load_dataset().curation.items() if k != "excluded"} for m in TASKS.values()]
    return DatasetsOut(datasets=registry.DATASETS, curations=curations)


def _trained_model(task_id: str) -> TrainedModelOut:
    card = dict(TASKS[task_id].train().card)
    card["reference_test"] = card[f"reference_{card['reference']['id']}_test"]
    return TrainedModelOut(task_id=task_id, card=ModelCardOut(**card), evaluation=evaluation.report(task_id))


def models() -> ModelsOut:
    t = ensure_training()
    if _state["error"]:
        return ModelsOut(state="failed", detail=_state["error"], tasks=registry.TASKS)
    if t.is_alive():
        step = "evaluation reports" if _state["trained"].is_set() else "both HHV baselines"
        return ModelsOut(
            state="training", detail=f"Training: {step} (fixed protocol, first use only).", tasks=registry.TASKS
        )
    return ModelsOut(state="ready", tasks=registry.TASKS, models=[_trained_model(k) for k in TASKS])


def _wait_for_models() -> None:
    ensure_training()
    _state["trained"].wait(TRAIN_TIMEOUT_S)
    if _state["error"]:
        raise CharacterizationError("model", f"the baseline could not be trained: {_state['error']}")


def _saved_run(db: Session, run_id):
    """(run, characterization, measured dry-basis HHV or None) of a saved M1 run."""
    run = db.get(SimulationRun, run_id)
    if run is None or run.kind != "biomass_characterization":
        raise CharacterizationError("feed_run_id", "no saved biomass characterization run with this id")
    char, hv = physics_results(BiomassSampleIn(**run.inputs))
    measured = None
    if hv is not None and hv.method == "measured" and "db" in hv.hhv_constant_volume:
        measured = hv.hhv_constant_volume["db"].value
    return run, char, measured


def predict_hhv(db: Session, body: HhvPredictIn) -> HhvPredictOut:
    """Raises CharacterizationError (field-level) on invalid input."""
    measured = None
    if body.feed_run_id is not None:
        run, char, measured = _saved_run(db, body.feed_run_id)
        ult = char.ultimate.get("db")
        if ult is None or any(k not in ult for k in ("carbon", "hydrogen", "oxygen")):
            raise CharacterizationError("feed_run_id", "the run has no dry-basis ultimate analysis (C, H, O)")
        comp = {k: ult[k].value if k in ult else 0.0 for k in ("carbon", "hydrogen", "oxygen", "nitrogen", "sulfur")}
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
    _wait_for_models()
    try:
        p = hhv.predict(comp["carbon"], comp["hydrogen"], comp["oxygen"], comp["nitrogen"], comp["sulfur"])
    except ValueError as e:
        raise CharacterizationError("carbon", str(e)) from e
    warnings = [ML_WARNING]
    if not p.in_domain:
        warnings.append("Outside the applicability domain of the training data: the interval may not hold.")
    if body.feed_run_id is not None:
        warnings.append(
            "If this feedstock's measurement is part of the training compilations, the comparison is not independent."
        )
    return HhvPredictOut(
        model_id=p.model_id,
        model_version=p.model_version,
        dataset=p.dataset,
        dataset_sha256=p.dataset_sha256,
        selected_algorithm=p.selected_algorithm,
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


#: Field of the request that an error message of hhv_proximate.predict refers to.
_PROX_FIELDS = {"VM": "volatile_matter", "FC": "fixed_carbon", "ASH": "ash"}


def predict_hhv_proximate(db: Session, body: HhvProximatePredictIn) -> HhvProximatePredictOut:
    """Raises CharacterizationError (field-level) on invalid input."""
    measured = None
    if body.feed_run_id is not None:
        run, char, measured = _saved_run(db, body.feed_run_id)
        prox = char.proximate["db"]
        comp = {k: prox[k].value for k in ("volatile_matter", "fixed_carbon", "ash")}
        source = f"saved run {run.name}"
    else:
        comp = {"volatile_matter": body.volatile_matter, "fixed_carbon": body.fixed_carbon, "ash": body.ash}
        source = "entered proximate analysis"
    _wait_for_models()
    try:
        p = hhv_proximate.predict(comp["volatile_matter"], comp["fixed_carbon"], comp["ash"])
    except ValueError as e:
        # A range error names its feature ("VM must be ..."); the closure error ("VM + FC + ash = ...") goes to fixed
        # carbon, which is normally found by difference.
        name, _, rest = str(e).partition(" ")
        field = _PROX_FIELDS[name] if name in _PROX_FIELDS and rest.startswith("must") else "fixed_carbon"
        raise CharacterizationError(field, str(e)) from e
    warnings = [ML_WARNING]
    if not p.in_domain:
        warnings.append("Outside the applicability domain of the training data: the interval may not hold.")
    if body.feed_run_id is not None:
        warnings.append(
            "If this feedstock's measurement is part of the training compilations, the comparison is not independent."
        )
    return HhvProximatePredictOut(
        model_id=p.model_id,
        model_version=p.model_version,
        dataset=p.dataset,
        dataset_sha256=p.dataset_sha256,
        selected_algorithm=p.selected_algorithm,
        provenance="ml_prediction",
        hhv_mj_kg=p.hhv_mj_kg,
        lower_mj_kg=p.lower,
        upper_mj_kg=p.upper,
        level=1 - hhv.ALPHA,
        in_domain=p.in_domain,
        domain_notes=p.domain_notes,
        nn_distance=p.nn_distance,
        reference_mj_kg=p.reference_mj_kg,
        reference_label=hhv_proximate.SPEC.reference.label,
        inputs_wt_pct_db={"VM": comp["volatile_matter"], "FC": comp["fixed_carbon"], "ash": comp["ash"]},
        source=source,
        measured_hhv_mj_kg_db=measured,
        warnings=warnings,
    )
