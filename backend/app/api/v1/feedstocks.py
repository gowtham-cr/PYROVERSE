from fastapi import APIRouter, HTTPException

from app.schemas.feedstock import FeedstockLibraryOut, FeedstockRecordOut
from app.services.feedstocks import get_library, get_record

router = APIRouter(prefix="/feedstocks", tags=["feedstocks"])


@router.get("", response_model=FeedstockLibraryOut)
def feedstock_library() -> FeedstockLibraryOut:
    """Published feedstock compositions with references, basis notes and closure-check results."""
    return get_library()


@router.get("/{record_id}", response_model=FeedstockRecordOut)
def feedstock_record(record_id: str) -> FeedstockRecordOut:
    rec = get_record(record_id)
    if rec is None:
        raise HTTPException(404, f"No feedstock library record '{record_id}'")
    return rec
