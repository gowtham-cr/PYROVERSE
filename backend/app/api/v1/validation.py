"""Experimental vs. simulated validation benchmark endpoints (Researcher workspace)."""

from __future__ import annotations

from fastapi import APIRouter, HTTPException

from app.services.validation import GasificationValidationOut, get_gasification_validation

router = APIRouter(prefix="/validation", tags=["validation"])


@router.get("/gasification", response_model=GasificationValidationOut)
def gasification_validation_benchmark() -> GasificationValidationOut:
    """Compare verified M4 0-D Gibbs equilibrium against the 30-run Gil et al. (2022) Zenodo 7358117 dataset."""
    try:
        return get_gasification_validation()
    except FileNotFoundError as e:
        raise HTTPException(status_code=404, detail=str(e)) from e
