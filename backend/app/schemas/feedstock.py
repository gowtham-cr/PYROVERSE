from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field


class FeedstockInputs(BaseModel):
    """Values PYROVERSE loads into the calculator — a subset of the published values, never adjusted."""

    model_config = ConfigDict(extra="forbid")

    proximate_basis: Literal["ar", "db"]
    moisture_ar: float | None = None
    volatile_matter: float
    fixed_carbon: float | None = None
    ash: float
    ultimate_basis: Literal["db", "daf"] | None = None
    carbon: float | None = None
    hydrogen: float | None = None
    nitrogen: float | None = None
    sulfur: float | None = None
    oxygen: float | None = None


class ReferenceInfo(BaseModel):
    key: str
    citation: str
    doi: str | None = None
    url: str | None = None


class LibraryCheck(BaseModel):
    """Result of running the record's inputs through biomass.characterization (default tolerance)."""

    passes: bool
    proximate_total: float | None = Field(
        description="Closure total of the entered proximate analysis, if FC was reported"
    )
    ultimate_total: float | None = Field(
        description="Closure total of the entered ultimate analysis, if O was reported"
    )
    message: str | None = None


class FeedstockRecordOut(BaseModel):
    id: str
    feedstock_type: str
    label: str
    reference: ReferenceInfo
    location: str
    reported: dict[str, Any]
    basis_note: str
    inputs: FeedstockInputs
    notes: list[str]
    check: LibraryCheck


class NoVerifiedRecord(BaseModel):
    feedstock_type: str
    reason: str


class ScreenedOut(BaseModel):
    reference: ReferenceInfo
    location: str
    reported: dict[str, Any]
    reason: str


class FeedstockLibraryOut(BaseModel):
    version: str
    records: list[FeedstockRecordOut]
    no_verified_record: list[NoVerifiedRecord]
    screened_out: list[ScreenedOut]
