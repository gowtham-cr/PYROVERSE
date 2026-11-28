from fastapi import APIRouter

from app.api.v1 import biomass, health, runs

router = APIRouter(prefix="/api/v1")
router.include_router(health.router)
router.include_router(biomass.router)
router.include_router(runs.router)
