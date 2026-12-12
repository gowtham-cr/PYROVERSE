from fastapi import APIRouter

from app.api.v1 import (
    biomass,
    calc,
    exports,
    feedstocks,
    flowsheets,
    gasification,
    health,
    jobs,
    ml,
    optimize,
    pyrolysis,
    references,
    runs,
    twin,
    validation,
    workflows,
)
from app.schemas.problem import PROBLEM_RESPONSES

router = APIRouter(prefix="/api/v1", responses=PROBLEM_RESPONSES)
router.include_router(health.router)
router.include_router(biomass.router)
router.include_router(feedstocks.router)
router.include_router(runs.router)
router.include_router(pyrolysis.router)
router.include_router(gasification.router)
router.include_router(flowsheets.router)
router.include_router(calc.router)
router.include_router(twin.router)
router.include_router(ml.router)
router.include_router(optimize.router)
router.include_router(workflows.router)
router.include_router(validation.router)
router.include_router(exports.router)
router.include_router(jobs.router)
router.include_router(references.router)
