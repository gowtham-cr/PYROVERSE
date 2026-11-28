from datetime import datetime
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, ConfigDict
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.deps import get_db
from app.db.models import Reference

router = APIRouter(prefix="/references", tags=["references"])
Db = Annotated[Session, Depends(get_db)]


class ReferenceOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    key: str
    citation: str
    doi: str | None
    url: str | None
    notes: str | None
    created_at: datetime


@router.get("", response_model=list[ReferenceOut])
def list_references(db: Db) -> list[Reference]:
    return list(db.scalars(select(Reference).order_by(Reference.key)))


@router.get("/{key}", response_model=ReferenceOut)
def get_reference(key: str, db: Db) -> Reference:
    ref = db.scalars(select(Reference).where(Reference.key == key)).first()
    if ref is None:
        raise HTTPException(404, f"No reference with key {key!r}")
    return ref
