"""Job kinds. Each kind declares a params schema and a handler.

A handler receives validated params and a JobContext, reports progress through
the context, and returns a JSON-serializable result. Modules register their own
kinds (gasification sweeps, optimization, model training) as they are built.
"""

from collections.abc import Callable
from dataclasses import dataclass
from typing import Any

from pydantic import BaseModel, Field

from app.schemas.biomass import BiomassSampleIn
from app.services.runs import save_biomass_run
from pyroverse_sim.biomass import CharacterizationError


@dataclass
class JobContext:
    session_factory: Callable[[], Any]
    report: Callable[[float, str | None], None]


@dataclass(frozen=True)
class JobKind:
    name: str
    description: str
    params_model: type[BaseModel]
    handler: Callable[[BaseModel, JobContext], dict[str, Any]]


REGISTRY: dict[str, JobKind] = {}


def register(kind: JobKind) -> None:
    if kind.name in REGISTRY:
        raise ValueError(f"job kind {kind.name!r} already registered")
    REGISTRY[kind.name] = kind


# ---- biomass_batch ----------------------------------------------------------


class BiomassBatchParams(BaseModel):
    samples: list[BiomassSampleIn] = Field(min_length=1, max_length=500)


def _biomass_batch(params: BaseModel, ctx: JobContext) -> dict[str, Any]:
    assert isinstance(params, BiomassBatchParams)
    created: list[str] = []
    failed: list[dict[str, Any]] = []
    total = len(params.samples)
    for i, sample in enumerate(params.samples):
        with ctx.session_factory() as db:
            try:
                run = save_biomass_run(db, sample)
                db.commit()
                created.append(str(run.id))
            except CharacterizationError as e:
                db.rollback()
                failed.append({"index": i, "name": sample.name, "field": e.field, "message": e.message})
        ctx.report((i + 1) / total, f"{i + 1} of {total} samples processed")
    return {"created_run_ids": created, "failed": failed}


register(
    JobKind(
        name="biomass_batch",
        description="Characterize and save many biomass samples; invalid samples are reported, not saved.",
        params_model=BiomassBatchParams,
        handler=_biomass_batch,
    )
)

# ---- optimization_study (D-OP-27: one additive entry after biomass_batch) ---

from app.services.optimize import OptimizationStudyParams, run_optimization_study_job  # noqa: E402

register(
    JobKind(
        name="optimization_study",
        description="Run a G1 multi-objective gasification optimization study (NSGA-II + Pareto verification).",
        params_model=OptimizationStudyParams,
        handler=run_optimization_study_job,
    )
)

# ---- workflow_pipeline (end-to-end automated M0–M8 orchestrator) ------------

from app.services.workflow import WorkflowPipelineParams, run_workflow_pipeline_job  # noqa: E402

register(
    JobKind(
        name="workflow_pipeline",
        description=(
            "Execute all applicable M0–M8 simulation, validation, ML, optimization and Digital Twin modules "
            "for an uploaded dataset."
        ),
        params_model=WorkflowPipelineParams,
        handler=run_workflow_pipeline_job,
    )
)
