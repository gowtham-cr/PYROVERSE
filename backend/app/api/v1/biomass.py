from typing import Annotated

from fastapi import APIRouter, Depends
from fastapi.exceptions import RequestValidationError
from fastapi.responses import Response
from sqlalchemy.orm import Session

from app.api.deps import get_db
from app.api.v1.jobs import get_enqueuer
from app.jobs.runner import Enqueuer
from app.schemas.biomass import (
    BiomassImportAutoIn,
    BiomassImportAutoOut,
    BiomassImportBatchOut,
    BiomassImportParseIn,
    BiomassImportParseOut,
    BiomassImportPreviewIn,
    BiomassImportPreviewOut,
    BiomassSampleIn,
    CharacterizationOut,
)
from app.services.biomass import run_characterization
from app.services.biomass_import import (
    auto_prepare_import,
    build_template_xlsx,
    parse_import_file,
    preview_dataset_kind,
    preview_import_file,
    submit_import_batches,
)
from pyroverse_sim.biomass import CharacterizationError

router = APIRouter(prefix="/biomass", tags=["biomass"])


def as_validation_error(e: CharacterizationError) -> RequestValidationError:
    """Physics validation errors use the same 422 problem format as request validation."""
    return RequestValidationError([{"loc": ("body", e.field), "msg": e.message, "type": "characterization_error"}])


def characterization_or_422(sample: BiomassSampleIn) -> CharacterizationOut:
    try:
        return run_characterization(sample)
    except CharacterizationError as e:
        raise as_validation_error(e) from e


@router.post("/characterize", response_model=CharacterizationOut)
def characterize_sample(sample: BiomassSampleIn) -> CharacterizationOut:
    """Calculate bases, ratios and closure checks without saving a run."""
    return characterization_or_422(sample)


@router.post("/import/preview", response_model=BiomassImportPreviewOut)
def preview_biomass_import(body: BiomassImportPreviewIn) -> BiomassImportPreviewOut:
    """Read a CSV, .xlsx or .xls dataset, detect column names/types, suggest mappings and preview rows."""
    try:
        return preview_import_file(body)
    except CharacterizationError as e:
        raise as_validation_error(e) from e


@router.post("/import/parse", response_model=BiomassImportParseOut)
def parse_biomass_import(body: BiomassImportParseIn, db: Annotated[Session, Depends(get_db)]) -> BiomassImportParseOut:
    """Parse, map and validate a CSV or Excel (.xlsx, .xls) biomass dataset without saving runs."""
    try:
        return parse_import_file(body, db=db)
    except CharacterizationError as e:
        raise as_validation_error(e) from e


@router.post("/import/batch", response_model=BiomassImportBatchOut, status_code=202)
def submit_biomass_import_batches(
    body: BiomassImportParseIn,
    db: Annotated[Session, Depends(get_db)],
    enqueue: Annotated[Enqueuer, Depends(get_enqueuer)],
) -> BiomassImportBatchOut:
    """Validate any CSV/Excel dataset and enqueue all accepted rows in safe 500-row worker batches."""
    try:
        return submit_import_batches(body, db=db, enqueue=enqueue)
    except CharacterizationError as e:
        raise as_validation_error(e) from e


@router.post("/import/auto", response_model=BiomassImportAutoOut)
def auto_analyze_biomass_import(
    body: BiomassImportAutoIn, db: Annotated[Session, Depends(get_db)]
) -> BiomassImportAutoOut:
    """Automatically detect columns, units, bases, and run full 3-tier validation without saving runs."""
    try:
        preview, parsed = auto_prepare_import(
            body.filename,
            body.content_base64,
            sheet_name=body.sheet_name,
            column_mapping=body.column_mapping,
            default_proximate_basis=body.default_proximate_basis,
            default_ultimate_basis=body.default_ultimate_basis,
            default_hhv_basis=body.default_hhv_basis,
            allow_hhv_estimation=body.allow_hhv_estimation,
            skip_duplicates=body.skip_duplicates,
            require_complete=False,
            db=db,
        )
        needs_manual = parsed is None or any(c.match_confidence == "medium" for c in preview.columns)
        return BiomassImportAutoOut(
            preview=preview,
            parsed=parsed,
            needs_manual_mapping=needs_manual,
            missing_required_fields=preview.missing_required_fields,
            missing_required_guidance=preview.missing_required_guidance,
            dataset_kind=preview_dataset_kind(preview, parsed),
        )
    except CharacterizationError as e:
        raise as_validation_error(e) from e


@router.get("/import/template.xlsx")
def biomass_import_template_xlsx() -> Response:
    """Header-only Excel (.xlsx) workbook template for batch biomass import."""
    return Response(
        content=build_template_xlsx(),
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": 'attachment; filename="pyroverse-biomass-import-template.xlsx"'},
    )
