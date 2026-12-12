"""Dataset upload, preview, column mapping and validation for CSV and Excel (.xlsx, .xls) biomass files (M1).

Empty cells stay "not reported" (``None``) and are never fabricated or silently filled in.
Every row is validated against Pydantic schemas, unit rules, duplicate checks and ``run_characterization`` without
writing to the database; only accepted rows are submitted to the existing ``biomass_batch`` job or runs API.
"""

from __future__ import annotations

import base64
import binascii
import hashlib
import io
import math
import re
from collections.abc import Callable
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any, Literal

import openpyxl
from pydantic import ValidationError
from sqlalchemy.orm import Session

from app.schemas.biomass import (
    BiomassImportBatchOut,
    BiomassImportParseIn,
    BiomassImportParseOut,
    BiomassImportPreviewIn,
    BiomassImportPreviewOut,
    BiomassImportPreviewRowOut,
    BiomassImportRowOut,
    BiomassSampleIn,
    DetectedColumnOut,
    ImportAccountingOut,
    ImportSheetOut,
    ImportTargetFieldOut,
    ModuleEligibilityOut,
    ValidationIssueOut,
)
from app.services.biomass import physics_results, run_characterization
from app.services.import_tables import (
    SheetRole,
    assemble_sheets,
    cell_text,
    detect_header_index,
    read_csv_rows,
    read_xls_sheets,
    read_xlsx_sheets,
    repair_header,
)
from pyroverse_sim.biomass import CharacterizationError
from pyroverse_sim.calc.anomaly import check_biomass_anomalies

MAX_IMPORT_ROWS = 50_000
MAX_IMPORT_BYTES = 15 * 1024 * 1024  # 15 MiB guard
MAX_PREVIEW_ROWS = 20
BATCH_CHUNK_SIZE = 500
MAX_RETURNED_ROWS = 500

_NUMBER_RE = re.compile(r"^[+-]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?$")
_ULTIMATE_NUM_FIELDS = ("carbon", "hydrogen", "nitrogen", "sulfur", "oxygen")
_PROXIMATE_NUM_FIELDS = ("moisture_ar", "volatile_matter", "fixed_carbon", "ash")
_COMP_FIELDS = (*_PROXIMATE_NUM_FIELDS, *_ULTIMATE_NUM_FIELDS)

_OPTIONAL_ENGINEERING_PROPERTIES = (
    ("moisture_ar", "Moisture content (ar)"),
    ("fixed_carbon", "Fixed carbon"),
    ("carbon", "Carbon (C)"),
    ("hydrogen", "Hydrogen (H)"),
    ("oxygen", "Oxygen (O)"),
    ("nitrogen", "Nitrogen (N)"),
    ("sulfur", "Sulfur (S)"),
    ("hhv_measured_mj_kg", "Higher heating value (HHV)"),
    ("lhv_reported_mj_kg", "Lower heating value (LHV)"),
    ("particle_size_mm", "Particle size"),
    ("bulk_density_kg_m3", "Bulk density"),
)

_ACCEPTED_COMP_UNITS = {"wt%", "wt %", "%", "mass%", "mass %", "weight%", "weight %", "wt_pct"}
_ACCEPTED_HHV_UNITS = {
    "mj/kg": ("MJ/kg", 1.0),
    "mj kg-1": ("MJ/kg", 1.0),
    "mj/kg db": ("MJ/kg", 1.0),
    "mj/kg ar": ("MJ/kg", 1.0),
    "mj/kg daf": ("MJ/kg", 1.0),
    "kj/kg": ("kJ/kg", 0.001),
    "kj kg-1": ("kJ/kg", 0.001),
}

# Safe, unambiguous header-unit conversion factors to PYROVERSE SI units.
_HEADER_HHV_UNIT_FACTORS: dict[str, tuple[str, float]] = {
    "mj/kg": ("MJ/kg", 1.0),
    "kj/kg": ("kJ/kg", 0.001),
    "j/g": ("J/g", 0.001),
    "kcal/kg": ("kcal/kg", 0.004184),
    "kwh/kg": ("kWh/kg", 3.6),
}
_HEADER_COMP_UNIT_FACTORS: dict[str, tuple[str, float]] = {
    "wt%": ("wt%", 1.0),
    "g/kg": ("g/kg", 0.1),
    "fraction": ("fraction", 100.0),
}
_HEADER_PARTICLE_UNIT_FACTORS: dict[str, tuple[str, float]] = {
    "mm": ("mm", 1.0),
    "um": ("μm", 0.001),
    "cm": ("cm", 10.0),
    "m": ("m", 1000.0),
}
_HEADER_DENSITY_UNIT_FACTORS: dict[str, tuple[str, float]] = {
    "kg/m3": ("kg/m3", 1.0),
    "g/cm3": ("g/cm3", 1000.0),
}
_HEADER_RATE_UNIT_FACTORS: dict[str, tuple[str, float]] = {
    "kg/h": ("kg/h", 1.0),
    "kg/s": ("kg/s", 3600.0),
    "t/h": ("t/h", 1000.0),
    "g/s": ("g/s", 3.6),
}

_BASIS_SYNONYMS: dict[str, str] = {
    "ar": "ar",
    "a.r.": "ar",
    "as received": "ar",
    "as-received": "ar",
    "as_received": "ar",
    "wet": "ar",
    "wet basis": "ar",
    "db": "db",
    "d.b.": "db",
    "dry": "db",
    "dry basis": "db",
    "dry-basis": "db",
    "dry_basis": "db",
    "daf": "daf",
    "d.a.f.": "daf",
    "dry ash-free": "daf",
    "dry, ash-free": "daf",
    "dry ash free": "daf",
    "dry_ash_free": "daf",
}


@dataclass(frozen=True)
class ImportColumn:
    key: str
    label: str
    kind: Literal["text", "number", "choice"]
    help: str
    required: bool = False
    unit: str | None = None
    max_len: int | None = None
    options: tuple[str, ...] = ()
    virtual: bool = False


IMPORT_COLUMNS: tuple[ImportColumn, ...] = (
    ImportColumn("name", "Sample / run name", "text", "Unique name for the biomass run", required=True, max_len=200),
    ImportColumn(
        "feedstock_type", "Biomass type", "text", "Feedstock category, e.g. Rice husk, Pine sawdust", max_len=100
    ),
    ImportColumn("data_source", "Data source / citation", "text", "Publication, DOI or laboratory record", max_len=500),
    ImportColumn(
        "proximate_basis",
        "Proximate basis",
        "choice",
        "Basis of the proximate analysis: ar or db",
        required=True,
        options=("ar", "db"),
    ),
    ImportColumn("moisture_ar", "Moisture (ar)", "number", "Moisture content, wt% as received", unit="wt% ar"),
    ImportColumn(
        "volatile_matter", "Volatile matter", "number", "Volatile matter on proximate_basis", required=True, unit="wt%"
    ),
    ImportColumn(
        "fixed_carbon", "Fixed carbon", "number", "Fixed carbon on proximate_basis (empty = by difference)", unit="wt%"
    ),
    ImportColumn("ash", "Ash content", "number", "Ash content on proximate_basis", required=True, unit="wt%"),
    ImportColumn(
        "ultimate_basis", "Ultimate basis", "choice", "Basis of the ultimate analysis: db or daf", options=("db", "daf")
    ),
    ImportColumn("carbon", "Carbon (C)", "number", "Carbon on ultimate_basis", unit="wt%"),
    ImportColumn("hydrogen", "Hydrogen (H)", "number", "Hydrogen on ultimate_basis", unit="wt%"),
    ImportColumn("nitrogen", "Nitrogen (N)", "number", "Nitrogen on ultimate_basis", unit="wt%"),
    ImportColumn("sulfur", "Sulfur (S)", "number", "Sulfur on ultimate_basis", unit="wt%"),
    ImportColumn("oxygen", "Oxygen (O)", "number", "Oxygen on ultimate_basis (empty = by difference)", unit="wt%"),
    ImportColumn(
        "closure_tolerance", "Closure tolerance", "number", "Allowed |sum - 100| in wt%; empty = 0.5", unit="wt%"
    ),
    ImportColumn(
        "hhv_measured_mj_kg", "Higher heating value (HHV)", "number", "Measured gross calorific value", unit="MJ/kg"
    ),
    ImportColumn(
        "hhv_basis", "HHV basis", "choice", "Basis of the measured HHV; empty = db", options=("db", "ar", "daf")
    ),
    ImportColumn(
        "hhv_condition",
        "HHV condition",
        "choice",
        "Measurement condition; empty = not_stated",
        options=("constant_volume", "constant_pressure", "not_stated"),
    ),
    ImportColumn(
        "hhv_source", "HHV source", "text", "Laboratory, standard or publication of the measured HHV", max_len=300
    ),
    ImportColumn(
        "hhv_estimate_method",
        "HHV estimate method",
        "choice",
        "Opt-in HHV estimate by correlation; empty = none",
        options=("none", "channiwala_parikh_2002"),
    ),
    ImportColumn("particle_size_mm", "Particle size", "number", "Particle size", unit="mm"),
    ImportColumn("bulk_density_kg_m3", "Bulk density", "number", "Bulk density", unit="kg/m3"),
    ImportColumn("feed_rate_kg_h", "Feed rate", "number", "Feed rate", unit="kg/h"),
    ImportColumn(
        "feedstock_id",
        "Library feedstock ID",
        "text",
        "Feedstock library record ID, if copied from library",
        max_len=100,
    ),
    # Virtual provenance/validation columns mapped from real-world lab spreadsheets
    ImportColumn(
        "units",
        "Units (validation)",
        "text",
        "Row unit declaration (e.g. wt%, MJ/kg or kJ/kg); unsupported units are rejected",
        max_len=120,
        virtual=True,
    ),
    ImportColumn(
        "experimental_conditions",
        "Experimental conditions",
        "text",
        "Drying temp, analytical standard or test conditions; recorded in run provenance",
        max_len=240,
        virtual=True,
    ),
    ImportColumn(
        "lhv_reported_mj_kg",
        "Lower heating value (LHV, reference)",
        "number",
        "Reported LHV from dataset (recorded for comparison; PYROVERSE derives LHV_P from HHV & H)",
        unit="MJ/kg",
        virtual=True,
    ),
)

_BY_KEY = {c.key: c for c in IMPORT_COLUMNS}
_TEMPLATE_COLUMNS = tuple(c for c in IMPORT_COLUMNS if not c.virtual)
_TEMPLATE_BY_KEY = {c.key: c for c in _TEMPLATE_COLUMNS}

# Primary aliases for auto-mapping uploaded dataset columns to PYROVERSE fields.
# Note: generic identifiers ("feedstock", "biomass", "material") are resolved
# contextually in _suggest_all_fields: they map to `name` when no dedicated sample-name
# column exists, and to `feedstock_type` when a dedicated sample-name column is present.
_CONTEXTUAL_NAME_OR_TYPE = {"feedstock", "biomass", "material", "substrate"}
_PRIMARY_NAME_ALIASES = {
    "name",
    "sample",
    "sample_name",
    "sample_id",
    "biomass_name",
    "feedstock_name",
    "material_name",
    "fuel_name",
    "fuel",
    "sample_label",
    "id",
    "label",
}

_FIELD_ALIASES: dict[str, tuple[str, ...]] = {
    "name": (
        "name",
        "sample",
        "sample_name",
        "sample_id",
        "biomass",
        "biomass_name",
        "feedstock",
        "feedstock_name",
        "material",
        "material_name",
        "substrate",
        "id",
        "label",
        "sample_label",
        "fuel_name",
        "fuel",
    ),
    "feedstock_type": (
        "feedstock_type",
        "biomass_type",
        "material_type",
        "fuel_type",
        "type",
        "feedstock_category",
        "category",
        "species",
        "biomass_category",
        "biomass_class",
    ),
    "data_source": ("data_source", "source", "reference", "citation", "doi", "paper", "origin", "author"),
    "proximate_basis": ("proximate_basis", "prox_basis", "basis", "analysis_basis", "measurement_basis"),
    "moisture_ar": (
        "moisture_ar",
        "moisture",
        "moisture_content",
        "mc",
        "m",
        "h2o",
        "water",
        "water_content",
    ),
    "volatile_matter": (
        "volatile_matter",
        "volatile_matter_content",
        "vm",
        "vm_content",
        "volatiles",
        "volatile",
        "volatile_content",
        "vol",
    ),
    "fixed_carbon": (
        "fixed_carbon",
        "fixed_carbon_content",
        "fc",
        "fc_content",
        "f_c",
    ),
    "ash": ("ash", "ash_content", "mineral_ash"),
    "ultimate_basis": ("ultimate_basis", "ult_basis", "elemental_basis"),
    "carbon": ("carbon", "carbon_content", "c", "c_content"),
    "hydrogen": ("hydrogen", "hydrogen_content", "h", "h_content"),
    "nitrogen": ("nitrogen", "nitrogen_content", "n", "n_content"),
    "sulfur": ("sulfur", "sulphur", "sulfur_content", "sulphur_content", "s", "s_content"),
    "oxygen": ("oxygen", "oxygen_content", "o", "o_content"),
    "closure_tolerance": ("closure_tolerance", "tolerance"),
    "hhv_measured_mj_kg": (
        "hhv_measured_mj_kg",
        "hhv",
        "hhvbiom",
        "hhv_biom",
        "hhv_biomass",
        "higher_heating_value",
        "high_heating_value",
        "gcv",
        "gross_calorific_value",
        "calorific_value",
        "heating_value",
    ),
    "lhv_reported_mj_kg": (
        "lhv_reported_mj_kg",
        "lhv",
        "lower_heating_value",
        "low_heating_value",
        "ncv",
        "net_calorific_value",
    ),
    "hhv_basis": ("hhv_basis", "calorific_basis"),
    "hhv_condition": ("hhv_condition", "calorimeter_condition"),
    "hhv_source": ("hhv_source", "calorimeter_source"),
    "hhv_estimate_method": ("hhv_estimate_method", "hhv_method"),
    "particle_size_mm": (
        "particle_size_mm",
        "particle_size",
        "particle_diameter",
        "dp",
        "size",
        "mean_particle_size",
    ),
    "bulk_density_kg_m3": (
        "bulk_density_kg_m3",
        "bulk_density",
        "density",
        "rho_b",
    ),
    "feed_rate_kg_h": (
        "feed_rate_kg_h",
        "feed_rate",
        "mass_flow",
        "mass_flow_rate",
        "biomass_feed_rate",
    ),
    "feedstock_id": ("feedstock_id",),
    "units": ("units", "unit", "measurement_units"),
    "experimental_conditions": (
        "experimental_conditions",
        "conditions",
        "method",
        "standard",
        "test_conditions",
        "notes",
    ),
}

_ALIAS_TO_FIELD: dict[str, str] = {}
for _fkey, _aliases in _FIELD_ALIASES.items():
    for _alias in _aliases:
        _ALIAS_TO_FIELD[_alias] = _fkey

_STRIPPABLE_SUFFIXES: tuple[str, ...] = (
    "_wt_percent",
    "_wt_pct",
    "_mass_percent",
    "_mass_pct",
    "_weight_percent",
    "_weight_pct",
    "_percentage",
    "_percent",
    "_pct",
    "_dry_ash_free",
    "_as_received",
    "_dry_basis",
    "_mj_kg",
    "_kj_kg",
    "_kcal_kg",
    "_kwh_kg",
    "_kg_m3",
    "_g_cm3",
    "_kg_h",
    "_kg_s",
    "_t_h",
    "_g_kg",
    "_fraction",
    "_frac",
    "_daf",
    "_db",
    "_ar",
    "_dry",
    "_wt",
    "_kj",
    "_mj",
    "_mm",
    "_um",
    "_cm",
)

_REQUIRED_FIELD_GUIDANCE: dict[str, str] = {
    "name": (
        "Feedstock / sample name (`name`) is missing. Map your feedstock identifier column "
        "(e.g. 'Feedstock', 'Biomass', 'Material', 'Sample Name') or add a sample name column to your file."
    ),
    "volatile_matter": (
        "Volatile matter (`volatile_matter`, wt%) is missing. Map your volatile matter column "
        "(e.g. 'VM', 'Volatile Matter (%)', 'volatile_matter_percent') or add it to your file."
    ),
    "ash": (
        "Ash content (`ash`, wt%) is missing. Map your ash column "
        "(e.g. 'Ash', 'Ash Content (%)', 'ash_percent') or add it to your file."
    ),
    "proximate_basis": (
        "Proximate analysis basis (`proximate_basis`: 'ar' or 'db') is missing. "
        "Map a basis column or choose a default proximate basis (db or ar)."
    ),
}


def _normalize_header(raw: str) -> str:
    """Normalize a column header.

    Case-insensitive; strips bracketed/truncated units, %, spaces, underscores and hyphens.
    """
    low = raw.strip().lower()
    cleaned = re.sub(r"\([^)]*\)|\([^)]*$|\[[^\]]*\]|\[[^\]]*$", " ", low)
    cleaned = cleaned.replace("%", " ").replace("％", " ")
    cleaned = re.sub(r"[^a-z0-9]+", "_", cleaned).strip("_")
    return cleaned


def _canonical_header_stem(raw: str) -> str:
    """Strip trailing unit/basis suffixes (e.g. '_percent', '_pct', '_wt', '_db', '_ar') for alias matching."""
    norm = _normalize_header(raw)
    changed = True
    while changed and norm:
        changed = False
        for suf in _STRIPPABLE_SUFFIXES:
            if norm.endswith(suf) and len(norm) > len(suf):
                candidate = norm[: -len(suf)].strip("_")
                if candidate:
                    norm = candidate
                    changed = True
                    break
    return norm


def _match_header_candidates(
    raw: str,
    *,
    detected_type: Literal["number", "text", "mixed", "empty"] = "mixed",
) -> tuple[str | None, Literal["high", "medium", "none"], str | None]:
    """Match one raw header to a PYROVERSE field with confidence ('high' | 'medium' | 'none')."""
    exact = raw.strip()
    if exact in _BY_KEY:
        return exact, "high", f'Exact match "{exact}"'
    norm = _normalize_header(raw)
    if norm in _ALIAS_TO_FIELD:
        return _ALIAS_TO_FIELD[norm], "high", f'Matched alias "{raw.strip()}" → {_ALIAS_TO_FIELD[norm]}'
    stem = _canonical_header_stem(raw)
    if stem in _ALIAS_TO_FIELD:
        return _ALIAS_TO_FIELD[stem], "high", f'Normalized "{raw.strip()}" → {_ALIAS_TO_FIELD[stem]}'

    # Medium-confidence keyword heuristics (never forced silently without surfacing for confirmation)
    tokens = set(stem.split("_")) if stem else set()
    is_numeric_ok = detected_type in ("number", "mixed", "empty")
    is_text_ok = detected_type in ("text", "mixed", "empty")
    if is_numeric_ok:
        if "volatile" in stem or ("vol" in tokens and "matter" in tokens):
            return "volatile_matter", "medium", f'Keyword match on "{raw.strip()}" (confirm volatile matter)'
        if "fixed" in tokens and ("carbon" in tokens or "c" in tokens):
            return "fixed_carbon", "medium", f'Keyword match on "{raw.strip()}" (confirm fixed carbon)'
        if "ash" in tokens:
            return "ash", "medium", f'Keyword match on "{raw.strip()}" (confirm ash content)'
        if "moist" in stem or "water" in tokens:
            return "moisture_ar", "medium", f'Keyword match on "{raw.strip()}" (confirm moisture)'
        if (
            ("higher" in tokens or "gross" in tokens or "calorific" in tokens or "heating" in tokens)
            and "lower" not in tokens
            and "net" not in tokens
        ):
            return "hhv_measured_mj_kg", "medium", f'Keyword match on "{raw.strip()}" (confirm HHV)'
        if "lower" in tokens and ("heating" in tokens or "calorific" in tokens):
            return "lhv_reported_mj_kg", "medium", f'Keyword match on "{raw.strip()}" (confirm LHV)'
        if "particle" in tokens and ("size" in tokens or "diam" in stem):
            return "particle_size_mm", "medium", f'Keyword match on "{raw.strip()}" (confirm particle size)'
        if "bulk" in tokens and "dens" in stem:
            return "bulk_density_kg_m3", "medium", f'Keyword match on "{raw.strip()}" (confirm bulk density)'
        if "carbon" in tokens and "fixed" not in tokens:
            return "carbon", "medium", f'Keyword match on "{raw.strip()}" (confirm carbon)'
        if "hydrogen" in tokens:
            return "hydrogen", "medium", f'Keyword match on "{raw.strip()}" (confirm hydrogen)'
        if "oxygen" in tokens:
            return "oxygen", "medium", f'Keyword match on "{raw.strip()}" (confirm oxygen)'
        if "nitrogen" in tokens:
            return "nitrogen", "medium", f'Keyword match on "{raw.strip()}" (confirm nitrogen)'
        if "sulfur" in tokens or "sulphur" in tokens:
            return "sulfur", "medium", f'Keyword match on "{raw.strip()}" (confirm sulfur)'
    if is_text_ok:
        if (
            ("feedstock" in tokens or "biomass" in tokens or "material" in tokens or "sample" in tokens)
            and "type" not in tokens
            and "rate" not in tokens
            and "basis" not in tokens
        ):
            return "name", "medium", f'Keyword match on "{raw.strip()}" (confirm sample name)'
    return None, "none", None


def _suggest_all_fields(
    display_headers: list[str],
    col_types: list[Literal["number", "text", "mixed", "empty"]],
) -> list[tuple[str | None, Literal["high", "medium", "none"], str | None]]:
    """Two-pass context-aware column matcher resolving 'Feedstock'/'Material' cleanly."""
    stems = [_canonical_header_stem(h) for h in display_headers]
    has_dedicated_name = any(s in _PRIMARY_NAME_ALIASES for s in stems)

    results: list[tuple[str | None, Literal["high", "medium", "none"], str | None]] = [
        (None, "none", None) for _ in display_headers
    ]
    used: set[str] = set()

    # Pass 1: high-confidence exact / alias / normalized matches
    for idx, (h, dtype, stem) in enumerate(zip(display_headers, col_types, stems, strict=False)):
        # If both a dedicated Sample Name AND a generic Feedstock/Material column exist,
        # reserve the generic column for feedstock_type so Sample Name wins `name`.
        if has_dedicated_name and stem in _CONTEXTUAL_NAME_OR_TYPE:
            if "feedstock_type" not in used:
                results[idx] = ("feedstock_type", "high", f'Matched "{h.strip()}" → feedstock_type')
                used.add("feedstock_type")
            continue
        field, conf, reason = _match_header_candidates(h, detected_type=dtype)
        if conf == "high" and field and field not in used:
            # Guard: do not auto-map a purely numeric column to `name` unless header is exact 'name'/'sample_id'
            if field == "name" and dtype == "number" and h.strip().lower() not in ("name", "sample_id", "id"):
                continue
            results[idx] = (field, conf, reason)
            used.add(field)

    # Pass 2: medium-confidence keyword matches for remaining unmapped columns
    for idx, (h, dtype) in enumerate(zip(display_headers, col_types, strict=False)):
        if results[idx][0] is not None:
            continue
        field, conf, reason = _match_header_candidates(h, detected_type=dtype)
        if conf == "medium" and field and field not in used:
            results[idx] = (field, conf, reason)
            used.add(field)

    return results


def _missing_required_guidance(missing_keys: list[str]) -> list[str]:
    return [
        _REQUIRED_FIELD_GUIDANCE.get(k, f"Required field `{k}` is missing. Map a column or add `{k}` to your file.")
        for k in missing_keys
    ]


def _score_header_row(row: list[Any]) -> int:
    """Score a candidate header row by how many recognizable biomass columns it contains."""
    seen: set[str] = set()
    score = 0
    for cell in row:
        if cell is None or isinstance(cell, (int, float, bool)):
            continue
        s = str(cell).strip()
        if not s or len(s) > 80:
            continue
        field, conf, _ = _match_header_candidates(s)
        if conf == "high" and field and field not in seen:
            seen.add(field)
            score += 2 if field in ("name", "volatile_matter", "ash") else 1
    return score


def _extract_header_hints(raw: str, target_field: str | None = None) -> tuple[str | None, str | None]:
    """Detect (unit, basis) hints declared inside a column header, e.g. 'HHV (kJ/kg db)' or 'C_daf'."""
    low = raw.strip().lower()
    bracket_chunks = re.findall(r"\(([^)]*)\)|\[([^\]]*)\]", low)
    bracket_text = " ".join(a or b for a, b in bracket_chunks).strip()
    norm = re.sub(r"[^a-z0-9]+", "_", low).strip("_")

    # Basis detection
    detected_basis: str | None = None
    search_basis = f" {bracket_text} {norm} "
    if re.search(r"(^|[\s_,/-])(daf|dry[\s_,/-]*ash[\s_,/-]*free)($|[\s_,/-])", search_basis):
        detected_basis = "daf"
    elif re.search(r"(^|[\s_,/-])(ar|as[\s_,/-]*received)($|[\s_,/-])", search_basis):
        detected_basis = "ar"
    elif re.search(r"(^|[\s_,/-])(db|dry[\s_,/-]*basis|dry)($|[\s_,/-])", search_basis):
        detected_basis = "db"

    # Unit detection (unambiguous metric/SI units only)
    detected_unit: str | None = None
    unit_hay = f"{bracket_text} {low}"
    if target_field in ("hhv_measured_mj_kg", "lhv_reported_mj_kg") or any(
        k in unit_hay for k in ("mj/kg", "kj/kg", "kcal/kg", "kwh/kg", "j/g")
    ):
        if re.search(r"kj\s*/\s*kg|kj\s+kg-?1|_kj($|_)", unit_hay):
            detected_unit = "kj/kg"
        elif re.search(r"\bj\s*/\s*g\b", unit_hay):
            detected_unit = "j/g"
        elif re.search(r"kcal\s*/\s*kg", unit_hay):
            detected_unit = "kcal/kg"
        elif re.search(r"kwh\s*/\s*kg", unit_hay):
            detected_unit = "kwh/kg"
        elif re.search(r"mj\s*/\s*kg|mj\s+kg-?1|_mj($|_)", unit_hay):
            detected_unit = "mj/kg"
    if detected_unit is None and target_field == "particle_size_mm":
        if re.search(r"\b(um|μm|µm|micron|microns)\b|_um($|_)", unit_hay):
            detected_unit = "um"
        elif re.search(r"\bcm\b|_cm($|_)", unit_hay):
            detected_unit = "cm"
        elif re.search(r"\bmm\b|_mm($|_)", unit_hay):
            detected_unit = "mm"
        elif re.search(r"\(\s*m\s*\)|\[\s*m\s*\]", unit_hay):
            detected_unit = "m"
    if detected_unit is None and target_field == "bulk_density_kg_m3":
        if re.search(r"g\s*/\s*cm3|g\s*/\s*cm³|kg\s*/\s*l|_g_cm3($|_)", unit_hay):
            detected_unit = "g/cm3"
        elif re.search(r"kg\s*/\s*m3|kg\s*/\s*m³|_kg_m3($|_)", unit_hay):
            detected_unit = "kg/m3"
    if detected_unit is None and target_field == "feed_rate_kg_h":
        if re.search(r"kg\s*/\s*s|_kg_s($|_)", unit_hay):
            detected_unit = "kg/s"
        elif re.search(r"t\s*/\s*h|mg\s*/\s*h|_t_h($|_)", unit_hay):
            detected_unit = "t/h"
        elif re.search(r"g\s*/\s*s|_g_s($|_)", unit_hay):
            detected_unit = "g/s"
        elif re.search(r"kg\s*/\s*h|kg\s*/\s*hr|_kg_h($|_)", unit_hay):
            detected_unit = "kg/h"
    if detected_unit is None and target_field in _COMP_FIELDS:
        if re.search(r"g\s*/\s*kg|_g_kg($|_)", unit_hay):
            detected_unit = "g/kg"
        elif re.search(r"\b(fraction|mass\s*fraction|kg\s*/\s*kg|g\s*/\s*g)\b|_frac(tion)?($|_)", unit_hay):
            detected_unit = "fraction"
        elif re.search(r"wt\s*%|mass\s*%|weight\s*%|%", unit_hay):
            detected_unit = "wt%"

    return detected_unit, detected_basis


def _suggest_field(header: str, already_used: set[str]) -> str | None:
    field, conf, _ = _match_header_candidates(header)
    if field and conf in ("high", "medium") and field not in already_used:
        return field
    return None


def _hhv_label(s: BiomassSampleIn) -> str:
    if s.hhv_measured_mj_kg is not None:
        return f"measured, {s.hhv_measured_mj_kg:g} MJ/kg {s.hhv_basis}"
    if s.hhv_estimate_method == "channiwala_parikh_2002":
        return "estimate (Channiwala & Parikh 2002)"
    return "not reported"


def _is_numeric_cell(raw: Any) -> bool:
    if isinstance(raw, bool) or raw is None:
        return False
    if isinstance(raw, (int, float)):
        return math.isfinite(float(raw))
    s = str(raw).strip()
    return bool(s) and bool(_NUMBER_RE.match(s))


def _cell_str(raw: Any) -> str:
    if raw is None:
        return ""
    if isinstance(raw, float) and raw.is_integer():
        return str(int(raw))
    return str(raw).strip()


def _cell_value(col: ImportColumn, raw: Any) -> tuple[Any, str | None]:
    if raw is None:
        return None, None
    if isinstance(raw, bool):
        return None, f'"{raw}" is not a valid value for {col.key}'
    if col.kind == "number":
        if isinstance(raw, (int, float)):
            v = float(raw)
            if not math.isfinite(v):
                return None, "must be a finite number"
            return v, None
        s = str(raw).strip()
        if s == "":
            return None, None
        if not _NUMBER_RE.match(s):
            if "," in s:
                return None, f'"{s}" is not a number: use a point as the decimal separator'
            return None, f'"{s}" is not a number'
        return float(s), None
    s = str(raw).strip()
    if s == "":
        return None, None
    if col.kind == "choice":
        low = s.lower()
        if col.key in ("proximate_basis", "ultimate_basis", "hhv_basis"):
            low = _BASIS_SYNONYMS.get(low, low)
        if low in col.options:
            return low, None
        return None, f'"{s}" is not one of {", ".join(col.options)}'
    if col.max_len is not None and len(s) > col.max_len:
        return None, f"longer than {col.max_len} characters"
    return s, None


def _is_blank_row(row: list[Any]) -> bool:
    return all(c is None or (isinstance(c, str) and c.strip() == "") for c in row)


def _import_error(field: str, message: str) -> CharacterizationError:
    return CharacterizationError(field, message)


def _decode_and_read(
    filename: str, content_base64: str, sheet_name: str | None
) -> tuple[Literal["csv", "xlsx", "xls"], int, str, list[Any], str | None, list[str], list[SheetRole]]:
    """Decode the upload into one table whose rows know their original row number and sheet (import_tables.py)."""
    try:
        raw_bytes = base64.b64decode(content_base64, validate=True)
    except (binascii.Error, ValueError) as e:
        raise CharacterizationError("content_base64", "Invalid base64 payload.") from e
    if len(raw_bytes) > MAX_IMPORT_BYTES:
        raise CharacterizationError("file", "File exceeds the 15 MiB import limit.")
    sha256 = hashlib.sha256(raw_bytes).hexdigest()

    lower = filename.lower().strip()
    if lower.endswith((".xlsx", ".xls")):
        reader = read_xlsx_sheets if lower.endswith(".xlsx") else read_xls_sheets
        explicit = sheet_name
        if sheet_name is not None and " + " in sheet_name:
            # The label of a combined import ("Sheet1 + Sheet2", as shown in the preview) selects that
            # combination again.
            data, names = reader(raw_bytes, None, _import_error)
            if sheet_name in names:
                data = [d for d in data if d.name == sheet_name]
            elif all(part in names for part in sheet_name.split(" + ")):
                explicit = None
            else:
                raise CharacterizationError(
                    "sheet_name", f'Sheet "{sheet_name}" not found; available: {", ".join(names)}'
                )
        else:
            data, names = reader(raw_bytes, sheet_name, _import_error)
        table, chosen, roles = assemble_sheets(data, names, explicit, _score_header_row)
        return ("xlsx" if lower.endswith(".xlsx") else "xls"), len(raw_bytes), sha256, table, chosen, names, roles
    if lower.endswith(".csv"):
        sd = read_csv_rows(raw_bytes, lambda m: CharacterizationError("file", m))
        roles = [SheetRole("", "primary", sd.rows_read, sd.blank_rows, data_rows=len(sd.rows))]
        return "csv", len(raw_bytes), sha256, list(sd.rows), None, [], roles
    raise CharacterizationError("filename", "Supported file formats are .csv, .xlsx and .xls.")


def _extract_header_and_body(
    table: list[Any], *, detect_header_row: bool = False, roles: list[SheetRole] | None = None
) -> tuple[list[str], list[Any], int, list[str], list[str]]:
    """Header labels, data rows, the header's original row number, header repair notes and title-row texts.

    With ``detect_header_row`` (preview and mapped import) a title or group row above the header is skipped and
    kept as a title, a header with fewer labels than the data has columns is repaired where the data can confirm it
    (import_tables.repair_header), and no data column is dropped. Without it (strict template mode) the header is the
    first row, exactly as before. With ``roles``, the main sheet's header and data row counts are set from the header
    row used here, so the accounting always describes what was read."""
    if not table:
        raise CharacterizationError("file", "The file is empty.")
    header_idx = detect_header_index(table, _score_header_row, detect_header_row)
    if roles is not None:
        _count_header_rows(roles, header_idx)
    raw_header = table[header_idx]
    body = list(table[header_idx + 1 :])
    notes: list[str] = []
    if detect_header_row and body:
        header, notes = repair_header(raw_header, body)
    else:
        header = [cell_text(h) for h in raw_header]
        while header and header[-1] == "":
            header.pop()
    if not header:
        raise CharacterizationError("file", "The header row is empty.")
    if not body:
        raise CharacterizationError("file", "The file has a header but no rows.")
    if len(body) > MAX_IMPORT_ROWS:
        raise CharacterizationError(
            "file",
            f"The file has {len(body)} rows; one import takes at most {MAX_IMPORT_ROWS}.",
        )
    titles = [" ".join(cell_text(c) for c in table[i] if cell_text(c)) for i in range(header_idx)]
    titles = [t for t in titles if t]
    header_line = getattr(raw_header, "src", None) or (header_idx + 1)
    return header, body, header_line, notes, titles


def _count_header_rows(roles: list[SheetRole], header_idx: int) -> None:
    """The main sheet's rows up to and including the header used (title rows above it count as header rows)."""
    for role in roles:
        if role.role == "primary":
            non_blank = role.rows_read - role.blank_rows
            role.header_rows = header_idx + 1
            role.data_rows = max(non_blank - header_idx - 1, 0)
            return


def sheet_rows_agree(acc: ImportAccountingOut) -> bool:
    """The data rows of the imported worksheets add up to the data rows parsed: no row counted twice or lost."""
    return sum(s.data_rows for s in acc.sheets if s.role in ("primary", "continuation")) == acc.data_rows


def _row_line(row: Any, fallback: int) -> int:
    """Original row number of a data row (its position in the sheet or CSV), or the computed fallback."""
    return getattr(row, "src", None) or fallback


def _accounting(
    roles: list[SheetRole], data_rows: int, titles: list[str], notes: list[str], *, header_rows: int | None = None
) -> ImportAccountingOut:
    return ImportAccountingOut(
        sheets=[
            ImportSheetOut(
                name=r.name,
                role=r.role,  # type: ignore[arg-type]
                rows_read=r.rows_read,
                blank_rows=r.blank_rows,
                header_rows=r.header_rows,
                data_rows=r.data_rows,
                reason=r.reason,
            )
            for r in roles
        ],
        rows_read=sum(r.rows_read for r in roles),
        blank_rows_skipped=sum(r.blank_rows for r in roles),
        header_rows=sum(r.header_rows for r in roles) if header_rows is None else header_rows,
        title_rows=titles,
        data_rows=data_rows,
        header_notes=notes,
    )


def _validate_unit_settings(composition_unit: str, hhv_unit: str) -> tuple[str, str, float]:
    comp_norm = composition_unit.strip().lower()
    if comp_norm not in _ACCEPTED_COMP_UNITS:
        raise CharacterizationError(
            "composition_unit",
            f'Unsupported composition unit "{composition_unit}". Biomass analyses must be in wt%.',
        )
    hhv_norm = hhv_unit.strip().lower()
    if hhv_norm not in _ACCEPTED_HHV_UNITS:
        raise CharacterizationError(
            "hhv_unit",
            f'Unsupported HHV unit "{hhv_unit}". Supported units are MJ/kg and kJ/kg.',
        )
    hhv_label, hhv_factor = _ACCEPTED_HHV_UNITS[hhv_norm]
    return "wt%", hhv_label, hhv_factor


def _validate_row_units(raw_units: str) -> tuple[float | None, str | None]:
    """Validate an optional per-row units string; returns (optional_hhv_factor_override, error)."""
    tokens = [t.strip().lower() for t in re.split(r"[,;|]+", raw_units) if t.strip()]
    if not tokens:
        return None, None
    hhv_override: float | None = None
    bad: list[str] = []
    for tok in tokens:
        if tok in _ACCEPTED_COMP_UNITS:
            continue
        if tok in _ACCEPTED_HHV_UNITS:
            hhv_override = _ACCEPTED_HHV_UNITS[tok][1]
            continue
        if tok in ("mm", "kg/m3", "kg/h", "°c", "c", "k", "kpa", "bar", "ar", "db", "daf"):
            continue
        bad.append(tok)
    if bad:
        return None, f'Unsupported unit(s) "{", ".join(bad)}". Expected wt% for composition and MJ/kg or kJ/kg for HHV.'
    return hhv_override, None


def _target_field_catalog() -> list[ImportTargetFieldOut]:
    return [
        ImportTargetFieldOut(
            key=c.key,
            label=c.label,
            kind=c.kind,
            required=c.required,
            unit=c.unit,
            options=list(c.options),
            help=c.help,
        )
        for c in IMPORT_COLUMNS
    ]


_TIMESERIES_HEADER = re.compile(r"(^|_)(time|h2|co|co2|ch4|c2h4|sng|syngas|volflow|temperature|meth)(_|$)")


def _looks_like_timeseries(display_headers: list[str]) -> bool:
    """Plant or sensor log (time, gas species, flow, temperature) rather than a table of feedstock analyses."""
    return sum(1 for h in display_headers if _TIMESERIES_HEADER.search(_normalize_header(h))) >= 3


def preview_dataset_kind(preview: BiomassImportPreviewOut, parsed: object | None) -> str:
    """feedstock_table, or syngas_timeseries when nothing maps to a feedstock field and the headers are a plant log."""
    if parsed is None and not any(c.suggested_field for c in preview.columns):
        if _looks_like_timeseries([c.name for c in preview.columns]):
            return "syngas_timeseries"
    return "feedstock_table"


@dataclass
class TimeseriesInput:
    """A file recognised as a measured time series, read once, with its provenance."""

    filename: str
    format: str
    size_bytes: int
    sha256: str
    sheet_label: str | None
    available_sheets: list[str]
    roles: list[SheetRole]
    header: list[str]
    body: list[Any]
    header_notes: list[str]
    title_rows: list[str]


def prepare_timeseries(filename: str, content_base64: str, sheet_name: str | None = None) -> TimeseriesInput | None:
    """Read the file once and return it as a time series, or None when it looks like a table of feedstock analyses."""
    fmt, size_bytes, sha256, table, chosen, names, roles = _decode_and_read(filename, content_base64, sheet_name)
    header, body, _line, notes, titles = _extract_header_and_body(table, detect_header_row=True, roles=roles)
    display = [h or f"Column {i + 1}" for i, h in enumerate(header)]
    if not _looks_like_timeseries(display):
        return None
    return TimeseriesInput(filename, fmt, size_bytes, sha256, chosen, names, roles, display, body, notes, titles)


def preview_import_file(body: BiomassImportPreviewIn) -> BiomassImportPreviewOut:
    """Read CSV, .xlsx or .xls file, detect column names/types/units/bases, suggest field mapping and return preview."""
    fmt, size_bytes, file_sha256, table, chosen_sheet, sheets, roles = _decode_and_read(
        body.filename, body.content_base64, body.sheet_name
    )
    header, body_rows, header_row_line, header_notes, title_rows = _extract_header_and_body(
        table, detect_header_row=True, roles=roles
    )

    # Disambiguate blank or repeated raw headers cleanly for preview and mapping.
    display_headers: list[str] = []
    seen_counts: dict[str, int] = {}
    for idx, h in enumerate(header):
        base = h or f"Column {idx + 1}"
        cnt = seen_counts.get(base, 0) + 1
        seen_counts[base] = cnt
        display_headers.append(base if cnt == 1 else f"{base} ({cnt})")

    col_stats: list[tuple[Literal["number", "text", "mixed", "empty"], int, int, list[str]]] = []
    for col_idx in range(len(display_headers)):
        num_cnt = 0
        txt_cnt = 0
        missing_cnt = 0
        samples: list[str] = []
        for row in body_rows:
            raw = row[col_idx] if col_idx < len(row) else None
            s = _cell_str(raw)
            if s == "":
                missing_cnt += 1
            else:
                if _is_numeric_cell(raw):
                    num_cnt += 1
                else:
                    txt_cnt += 1
                if len(samples) < 3:
                    samples.append(s)
        non_empty = num_cnt + txt_cnt
        if non_empty == 0:
            dtype: Literal["number", "text", "mixed", "empty"] = "empty"
        elif num_cnt == non_empty:
            dtype = "number"
        elif txt_cnt == non_empty:
            dtype = "text"
        else:
            dtype = "mixed"
        col_stats.append((dtype, non_empty, missing_cnt, samples))

    suggestions = _suggest_all_fields(display_headers, [s[0] for s in col_stats])
    used_targets: set[str] = set()
    high_conf_targets: set[str] = set()
    detected: list[DetectedColumnOut] = []
    detected_prox_basis: Literal["ar", "db"] | None = None
    detected_ult_basis: Literal["db", "daf"] | None = None
    detected_hhv_basis: Literal["db", "ar", "daf"] | None = None
    detected_hhv_unit: str | None = None
    detected_comp_unit: str | None = None

    for col_idx, col_name in enumerate(display_headers):
        dtype, non_empty, missing_cnt, samples = col_stats[col_idx]
        suggestion, confidence, reason = suggestions[col_idx]
        if suggestion:
            used_targets.add(suggestion)
            if confidence == "high":
                high_conf_targets.add(suggestion)
        det_unit, det_basis = _extract_header_hints(col_name, suggestion)
        if (
            suggestion in ("volatile_matter", "fixed_carbon", "ash")
            and det_basis in ("ar", "db")
            and detected_prox_basis is None
        ):
            detected_prox_basis = det_basis  # type: ignore[assignment]
        if suggestion in _ULTIMATE_NUM_FIELDS and det_basis in ("db", "daf") and detected_ult_basis is None:
            detected_ult_basis = det_basis  # type: ignore[assignment]
        if suggestion == "hhv_measured_mj_kg":
            if det_basis in ("db", "ar", "daf") and detected_hhv_basis is None:
                detected_hhv_basis = det_basis  # type: ignore[assignment]
            if det_unit is not None and detected_hhv_unit is None:
                detected_hhv_unit = _HEADER_HHV_UNIT_FACTORS.get(det_unit, (det_unit, 1.0))[0]
        if suggestion in _COMP_FIELDS and det_unit is not None and detected_comp_unit is None:
            detected_comp_unit = _HEADER_COMP_UNIT_FACTORS.get(det_unit, (det_unit, 1.0))[0]

        detected.append(
            DetectedColumnOut(
                index=col_idx,
                name=col_name,
                detected_type=dtype,
                non_empty_count=non_empty,
                missing_count=missing_cnt,
                sample_values=samples,
                suggested_field=suggestion,
                match_confidence=confidence,
                match_reason=reason,
                detected_unit=det_unit,
                detected_basis=det_basis,
            )
        )

    # The column chosen as sample name has blank cells while a related text column has none: ask for confirmation.
    for col in detected:
        if col.suggested_field != "name" or col.missing_count == 0:
            continue
        stem = _normalize_header(col.name)
        better = [
            c
            for c in detected
            if c.index != col.index
            and c.detected_type == "text"
            and c.missing_count == 0
            and len(stem) >= 4
            and _normalize_header(c.name)[:4] == stem[:4]
        ]
        if better:
            col.match_confidence = "medium"
            col.match_reason = (
                f"{col.missing_count} of {col.non_empty_count + col.missing_count} cells "
                f'in "{col.name}" are blank, while '
                f'"{better[0].name}" has none: check which column holds the sample name.'
            )

    # A title row above the header may state the basis of a whole group ("Ultimate analysis (wt.%, dry basis)").
    title_notes: list[str] = []
    for t in title_rows:
        low = t.lower()
        for kind, found in (("ultimate", detected_ult_basis), ("proximate", detected_prox_basis)):
            if kind in low and found is None:
                if kind == "ultimate" and ("dry ash" in low or "daf" in low.split() or "dry, ash" in low):
                    detected_ult_basis, found = "daf", "daf"
                elif kind == "ultimate" and "dry" in low:
                    detected_ult_basis, found = "db", "db"
                elif kind == "proximate" and ("as received" in low or "as-received" in low):
                    detected_prox_basis, found = "ar", "ar"
                elif kind == "proximate" and "dry" in low:
                    detected_prox_basis, found = "db", "db"
                if found:
                    title_notes.append(
                        f'{kind.capitalize()} basis "{found}" taken from the table title "{t}" (please confirm).'
                    )

    detected_props = sorted(used_targets)
    missing_opt = [label for key, label in _OPTIONAL_ENGINEERING_PROPERTIES if key not in used_targets]
    core_required = ["name", "volatile_matter", "ash"]
    missing_req = [k for k in core_required if k not in used_targets]
    auto_complete = all(k in high_conf_targets for k in core_required)

    # Detect non-feedstock syngas/plant sensor time-series datasets (e.g. MPC gas composition logs)
    dataset_kind_hint: Literal["biomass_feedstock", "syngas_timeseries", "unknown"] = "biomass_feedstock"
    guidance = _missing_required_guidance(missing_req)
    if "volatile_matter" in missing_req and "ash" in missing_req:
        if _looks_like_timeseries(display_headers):
            dataset_kind_hint = "syngas_timeseries"
            guidance = [
                "Detected a syngas / plant sensor time-series dataset "
                "(time, gas species H2/CO/CO2/CH4, flow or temperature) "
                "rather than a solid biomass feedstock characterization table. "
                "Solid biomass characterization (M1–M4, M8) requires "
                "feedstock name, volatile_matter (wt%), and ash (wt%); "
                "PYROVERSE will not invent missing feedstock measurements.",
                *guidance,
            ]
        elif len(missing_req) == 3:
            dataset_kind_hint = "unknown"

    preview_rows = [
        BiomassImportPreviewRowOut(
            line=_row_line(row, header_row_line + i + 1),
            sheet_name=getattr(row, "sheet", None),
            cells=[_cell_str(row[j] if j < len(row) else None) for j in range(len(display_headers))],
        )
        for i, row in enumerate(body_rows[:MAX_PREVIEW_ROWS])
    ]
    return BiomassImportPreviewOut(
        filename=body.filename,
        format=fmt,
        file_size_bytes=size_bytes,
        file_sha256=file_sha256,
        sheet_name=chosen_sheet,
        available_sheets=sheets,
        header_row_line=header_row_line,
        total_rows=len(body_rows),
        columns=detected,
        preview_rows=preview_rows,
        target_fields=_target_field_catalog(),
        detected_proximate_basis=detected_prox_basis,
        detected_ultimate_basis=detected_ult_basis,
        detected_hhv_basis=detected_hhv_basis,
        detected_hhv_unit=detected_hhv_unit,
        detected_composition_unit=detected_comp_unit,
        detected_properties=detected_props,
        missing_optional_properties=missing_opt,
        missing_required_fields=missing_req,
        missing_required_guidance=guidance,
        auto_mapping_complete=auto_complete,
        dataset_kind_hint=dataset_kind_hint,
        accounting=_accounting(roles, len(body_rows), title_rows, [*header_notes, *title_notes]),
    )


def _duplicate_signature(sample: BiomassSampleIn) -> tuple[Any, ...]:
    return (
        sample.name.strip().lower(),
        sample.proximate_basis,
        sample.moisture_ar,
        sample.volatile_matter,
        sample.fixed_carbon,
        sample.ash,
        sample.ultimate_basis,
        sample.carbon,
        sample.hydrogen,
        sample.nitrogen,
        sample.sulfur,
        sample.oxygen,
        sample.hhv_measured_mj_kg,
        sample.hhv_basis,
    )


def _attach_provenance(
    existing_source: str | None,
    *,
    filename: str,
    upload_date: str,
    prox_basis: str,
    ult_basis: str | None,
    hhv_unit: str,
    conditions: str | None,
    file_sha256: str = "",
) -> str:
    parts = [f"Uploaded: {filename}", f"date: {upload_date}", f"basis: prox={prox_basis}"]
    if ult_basis:
        parts[-1] += f"/ult={ult_basis}"
    parts.append(f"units: wt%, {hhv_unit}")
    if file_sha256:
        parts.append(f"sha256: {file_sha256[:12]}")
    if conditions:
        parts.append(f"conditions: {conditions}")
    stamp = "[" + " | ".join(parts) + "]"
    combined = f"{existing_source} {stamp}" if existing_source else stamp
    return combined[:500]


def _apply_header_unit_conversion(
    col_key: str,
    val: float,
    header_unit: str | None,
) -> tuple[float, str | None]:
    """Safely convert recognized SI/metric header units to PYROVERSE canonical units."""
    if not header_unit:
        return val, None
    u = header_unit.lower()
    if col_key in ("hhv_measured_mj_kg", "lhv_reported_mj_kg") and u in _HEADER_HHV_UNIT_FACTORS:
        label, factor = _HEADER_HHV_UNIT_FACTORS[u]
        if factor != 1.0:
            return round(val * factor, 6), f"{col_key} converted from {label} to MJ/kg (×{factor:g})"
    elif col_key in _COMP_FIELDS and u in _HEADER_COMP_UNIT_FACTORS:
        label, factor = _HEADER_COMP_UNIT_FACTORS[u]
        if u == "fraction":
            if 0.0 <= val <= 1.0:
                return round(val * factor, 6), f"{col_key} converted from mass fraction to wt% (×100)"
            return val, None
        if factor != 1.0:
            return round(val * factor, 6), f"{col_key} converted from {label} to wt% (×{factor:g})"
    elif col_key == "particle_size_mm" and u in _HEADER_PARTICLE_UNIT_FACTORS:
        label, factor = _HEADER_PARTICLE_UNIT_FACTORS[u]
        if factor != 1.0:
            return round(val * factor, 6), f"particle_size_mm converted from {label} to mm (×{factor:g})"
    elif col_key == "bulk_density_kg_m3" and u in _HEADER_DENSITY_UNIT_FACTORS:
        label, factor = _HEADER_DENSITY_UNIT_FACTORS[u]
        if factor != 1.0:
            return round(val * factor, 6), f"bulk_density_kg_m3 converted from {label} to kg/m3 (×{factor:g})"
    elif col_key == "feed_rate_kg_h" and u in _HEADER_RATE_UNIT_FACTORS:
        label, factor = _HEADER_RATE_UNIT_FACTORS[u]
        if factor != 1.0:
            return round(val * factor, 6), f"feed_rate_kg_h converted from {label} to kg/h (×{factor:g})"
    return val, None


def _plausibility_issues(sample: BiomassSampleIn) -> list[ValidationIssueOut]:
    """Physical plausibility & anomaly diagnostics for an accepted biomass sample (never mutates values)."""
    issues: list[ValidationIssueOut] = []
    try:
        char_phys, hv_phys = physics_results(sample)
        report = check_biomass_anomalies(char_phys, hv_phys)
        for f in report.findings:
            sev: Literal["critical", "warning", "info"] = (
                "critical"
                if f.code in ("BIO_CLOSURE_FAIL", "BIO_NONPOSITIVE_LHV_AR")
                else ("warning" if f.severity in ("warning", "anomaly") else "info")
            )
            affected = ["M1", "M2", "M3", "M4", "M5"] if sev == "critical" else ["M1", "M4", "M5"]
            issues.append(
                ValidationIssueOut(
                    severity=sev,
                    code=f.code,
                    field=None,
                    message=f.message,
                    affected_modules=affected,
                )
            )
    except CharacterizationError:
        pass

    if sample.moisture_ar is not None and sample.moisture_ar > 65.0:
        issues.append(
            ValidationIssueOut(
                severity="warning",
                code="BIO_HIGH_MOISTURE",
                field="moisture_ar",
                message=(
                    f"As-received moisture ({sample.moisture_ar:.2f} wt%) exceeds 65 wt%; "
                    "pre-drying is typically required for gasification."
                ),
                affected_modules=["M2", "M3", "M4"],
            )
        )
    if sample.carbon is not None and (sample.carbon < 15.0 or sample.carbon > 85.0):
        issues.append(
            ValidationIssueOut(
                severity="warning",
                code="BIO_CARBON_RANGE",
                field="carbon",
                message=(
                    f"Carbon content ({sample.carbon:.2f} wt%) is outside typical lignocellulosic "
                    "biomass range (15–85 wt%)."
                ),
                affected_modules=["M1", "M4", "M7", "M8"],
            )
        )
    if sample.hydrogen is not None and sample.hydrogen > 12.0:
        issues.append(
            ValidationIssueOut(
                severity="warning",
                code="BIO_HYDROGEN_RANGE",
                field="hydrogen",
                message=f"Hydrogen content ({sample.hydrogen:.2f} wt%) exceeds typical biomass range (≤ 12 wt%).",
                affected_modules=["M1", "M4", "M7"],
            )
        )
    if sample.nitrogen is not None and sample.nitrogen > 10.0:
        issues.append(
            ValidationIssueOut(
                severity="warning",
                code="BIO_NITROGEN_HIGH",
                field="nitrogen",
                message=f"Nitrogen content ({sample.nitrogen:.2f} wt%) exceeds 10 wt%; check units or feedstock class.",
                affected_modules=["M1", "M4", "M5"],
            )
        )
    if sample.sulfur is not None and sample.sulfur > 5.0:
        issues.append(
            ValidationIssueOut(
                severity="warning",
                code="BIO_SULFUR_HIGH",
                field="sulfur",
                message=(
                    f"Sulfur content ({sample.sulfur:.2f} wt%) exceeds 5 wt%; "
                    "gas cleaning for H2S/SOx will be significant."
                ),
                affected_modules=["M1", "M4", "M5"],
            )
        )
    if sample.particle_size_mm is not None and sample.particle_size_mm > 200.0:
        issues.append(
            ValidationIssueOut(
                severity="warning",
                code="BIO_PARTICLE_SIZE_LARGE",
                field="particle_size_mm",
                message=f"Particle size ({sample.particle_size_mm:g} mm) exceeds 200 mm; verify unit (mm vs μm).",
                affected_modules=["M2", "M4"],
            )
        )
    if sample.bulk_density_kg_m3 is not None and (
        sample.bulk_density_kg_m3 < 20.0 or sample.bulk_density_kg_m3 > 1500.0
    ):
        issues.append(
            ValidationIssueOut(
                severity="warning",
                code="BIO_BULK_DENSITY_RANGE",
                field="bulk_density_kg_m3",
                message=(
                    f"Bulk density ({sample.bulk_density_kg_m3:g} kg/m3) is outside typical "
                    "biomass range (20–1500 kg/m3)."
                ),
                affected_modules=["M3", "M6"],
            )
        )
    return issues


def _compute_module_eligibility(
    sample: BiomassSampleIn | None,
    char_out: Any | None,
    errors: dict[str, str],
) -> list[ModuleEligibilityOut]:
    """Compute exact M1–M8 eligibility for a row with traceable reasons and available estimation methods."""
    if sample is None or char_out is None:
        reason = "; ".join(f"{k}: {v}" for k, v in errors.items()) or "Row failed validation"
        return [
            ModuleEligibilityOut(
                module=m,
                status="blocked",
                reason=f"Blocked by invalid/missing biomass input ({reason}).",
                missing_properties=list(errors.keys()),
            )
            for m in ("M1", "M2", "M3", "M4", "M5", "M6", "M7", "M8")
        ]

    has_ultimate = bool(char_out.ultimate)
    has_hhv = bool(char_out.heating_value and char_out.heating_value.method is not None)
    has_moisture = sample.moisture_ar is not None

    out: list[ModuleEligibilityOut] = [
        ModuleEligibilityOut(
            module="M1",
            status="applicable",
            reason="Proximate characterization and basis conversions passed mass closure.",
        ),
        ModuleEligibilityOut(
            module="M2",
            status="applicable" if has_moisture else "warning",
            reason=(
                "Primary pyrolysis kinetics (Thurner–Mann–Beck 1980) ready."
                if has_moisture
                else "Pyrolysis ready on dry basis (moisture_ar not reported; drying heat not included)."
            ),
            missing_properties=[] if has_moisture else ["moisture_ar"],
        ),
    ]

    if has_ultimate and has_hhv:
        out.append(
            ModuleEligibilityOut(
                module="M3",
                status="applicable",
                reason="Integrated flowsheet routes A, B, and D are supported with full mass and energy closure.",
            )
        )
    elif has_ultimate:
        out.append(
            ModuleEligibilityOut(
                module="M3",
                status="warning",
                reason="Flowsheet routes A/B/D can compute mass balance; energy balance requires HHV.",
                missing_properties=["hhv_measured_mj_kg"],
                estimation_available="channiwala_parikh_2002",
            )
        )
    else:
        out.append(
            ModuleEligibilityOut(
                module="M3",
                status="warning",
                reason="Flowsheet route B (pyrolysis) is supported; routes A/D require ultimate C and H.",
                missing_properties=["carbon", "hydrogen", "ultimate_basis"],
            )
        )

    if has_ultimate and has_hhv:
        out.append(
            ModuleEligibilityOut(
                module="M4",
                status="applicable",
                reason="0-D Gibbs equilibrium gasification ready with full CGE and energy balance.",
            )
        )
    elif has_ultimate:
        out.append(
            ModuleEligibilityOut(
                module="M4",
                status="warning",
                reason="Gasification equilibrium composition & yield ready; CGE and heat duty require HHV.",
                missing_properties=["hhv_measured_mj_kg"],
                estimation_available="channiwala_parikh_2002",
            )
        )
    else:
        out.append(
            ModuleEligibilityOut(
                module="M4",
                status="blocked",
                reason="Blocked: gasification equilibrium requires ultimate analysis (C, H, and ultimate basis).",
                missing_properties=["carbon", "hydrogen", "ultimate_basis"],
            )
        )

    out.append(
        ModuleEligibilityOut(
            module="M5",
            status="applicable",
            reason="Mass/element/energy balance audit and deterministic physics anomaly checks ready.",
        )
    )
    out.append(
        ModuleEligibilityOut(
            module="M6",
            status="applicable",
            reason="3D Digital Twin ready to render completed flowsheet/gasification/pyrolysis simulation outputs.",
        )
    )
    out.append(
        ModuleEligibilityOut(
            module="M7",
            status="applicable",
            reason=(
                "Trained ML HHV models ready (both hhv_ultimate and hhv_proximate baselines)."
                if has_ultimate
                else "Trained ML hhv_proximate baseline ready (hhv_ultimate requires ultimate C/H/O/N/S)."
            ),
            missing_properties=[] if has_ultimate else ["carbon", "hydrogen"],
        )
    )

    if has_ultimate and has_hhv:
        out.append(
            ModuleEligibilityOut(
                module="M8",
                status="applicable",
                reason="NSGA-II G1 multi-objective optimization (CGE vs external heat demand) ready.",
            )
        )
    elif has_ultimate:
        out.append(
            ModuleEligibilityOut(
                module="M8",
                status="blocked",
                reason="Blocked: M8 G1 optimization requires feedstock HHV (measured or Channiwala–Parikh estimate).",
                missing_properties=["hhv_measured_mj_kg"],
                estimation_available="channiwala_parikh_2002",
            )
        )
    else:
        out.append(
            ModuleEligibilityOut(
                module="M8",
                status="blocked",
                reason="Blocked: M8 G1 optimization requires ultimate analysis (C, H) and HHV.",
                missing_properties=["carbon", "hydrogen", "ultimate_basis", "hhv_measured_mj_kg"],
            )
        )
    return out


def _db_duplicate_signatures(db: Session | None) -> dict[tuple[Any, ...], str]:
    if db is None:
        return {}
    from sqlalchemy import select

    from app.db.models import SimulationRun

    sigs: dict[tuple[Any, ...], str] = {}
    rows = db.execute(
        select(SimulationRun.id, SimulationRun.inputs).where(SimulationRun.kind == "biomass_characterization")
    ).all()
    for run_id, inp in rows:
        if not isinstance(inp, dict):
            continue
        try:
            s = BiomassSampleIn.model_validate(inp)
            sigs[_duplicate_signature(s)] = str(run_id)
        except ValidationError:
            continue
    return sigs


def _parse_rows(
    table: list[list[Any]],
    *,
    body_in: BiomassImportParseIn,
    comp_unit: str,
    hhv_unit_label: str,
    hhv_factor: float,
    file_sha256: str = "",
    db: Session | None = None,
    roles: list[SheetRole] | None = None,
) -> tuple[list[BiomassImportRowOut], list[ValidationIssueOut], list[str], list[str], dict[str, Any]]:
    mapped_mode = body_in.column_mapping is not None
    header, body, header_row_line, header_notes, title_rows = _extract_header_and_body(
        table, detect_header_row=mapped_mode, roles=roles
    )

    # Build index -> (ImportColumn, raw_header) mapping
    col_by_index: dict[int, tuple[ImportColumn, str]] = {}
    mapped_keys: set[str] = set()
    if not mapped_mode:
        # Strict template mode (preserves exact M1 template validation contract).
        unknown = [h for h in header if h != "" and h not in _TEMPLATE_BY_KEY]
        if unknown:
            plural = "s" if len(unknown) > 1 else ""
            raise CharacterizationError(
                "file",
                f"Unknown column{plural}: {', '.join(unknown)}. Use template column names or map columns in preview.",
            )
        seen_h: set[str] = set()
        repeated: list[str] = []
        for h in header:
            if h != "" and h in seen_h and h not in repeated:
                repeated.append(h)
            seen_h.add(h)
        if repeated:
            raise CharacterizationError("file", f"Repeated column: {', '.join(repeated)}.")
        missing = [
            c.key
            for c in _TEMPLATE_COLUMNS
            if c.required
            and c.key not in header
            and not (c.key == "proximate_basis" and body_in.default_proximate_basis is not None)
        ]
        if missing:
            plural = "s" if len(missing) > 1 else ""
            raise CharacterizationError("file", f"Missing required column{plural}: {', '.join(missing)}.")
        for j, h in enumerate(header):
            if h in _TEMPLATE_BY_KEY:
                col_by_index[j] = (_TEMPLATE_BY_KEY[h], h)
                mapped_keys.add(h)
    else:
        mapping = body_in.column_mapping or {}
        # Match header disambiguation identically to preview_import_file
        display_headers: list[str] = []
        seen_counts: dict[str, int] = {}
        for idx, h in enumerate(header):
            base = h or f"Column {idx + 1}"
            cnt = seen_counts.get(base, 0) + 1
            seen_counts[base] = cnt
            display_headers.append(base if cnt == 1 else f"{base} ({cnt})")

        used_targets: set[str] = set()
        for j, disp in enumerate(display_headers):
            target = mapping.get(disp)
            if target is None or target == "":
                continue
            if target not in _BY_KEY:
                raise CharacterizationError("column_mapping", f'Unknown target field "{target}" mapped from "{disp}".')
            if target in used_targets:
                raise CharacterizationError("column_mapping", f'Multiple columns mapped to "{target}".')
            used_targets.add(target)
            col_by_index[j] = (_BY_KEY[target], disp)
        mapped_keys = set(used_targets)

        missing_req = [
            c.key
            for c in _TEMPLATE_COLUMNS
            if c.required
            and c.key not in used_targets
            and not (c.key == "proximate_basis" and body_in.default_proximate_basis is not None)
        ]
        if missing_req:
            guidance = " ".join(_missing_required_guidance(missing_req))
            raise CharacterizationError(
                "column_mapping",
                f"Missing required field(s): {', '.join(missing_req)}. {guidance}",
            )

    # Pre-extract header unit/basis hints for mapped columns
    col_hints: dict[int, tuple[str | None, str | None]] = {}
    for j, (col, raw_h) in col_by_index.items():
        col_hints[j] = _extract_header_hints(raw_h, col.key)

    file_issues: list[ValidationIssueOut] = []
    for note in header_notes:
        file_issues.append(ValidationIssueOut(severity="warning", code="HEADER_REPAIRED", message=note))
    missing_opt = [label for key, label in _OPTIONAL_ENGINEERING_PROPERTIES if key not in mapped_keys]
    if missing_opt:
        file_issues.append(
            ValidationIssueOut(
                severity="info",
                code="MISSING_OPTIONAL_PROPERTIES",
                field=None,
                message=f"Optional properties not present in dataset: {', '.join(missing_opt)}.",
                affected_modules=["M1", "M4", "M8"],
            )
        )
    if "carbon" not in mapped_keys or "hydrogen" not in mapped_keys:
        file_issues.append(
            ValidationIssueOut(
                severity="info",
                code="PROXIMATE_ONLY_DATASET",
                field="ultimate_basis",
                message=(
                    "Ultimate analysis (C, H) is not mapped: M1 characterization, M2 pyrolysis, M3 Route B, "
                    "M5 audit, M6 Digital Twin and M7 proximate HHV ML will run; "
                    "M4 gasification and M8 optimization are blocked."
                ),
                affected_modules=["M4", "M8"],
            )
        )
    elif "hhv_measured_mj_kg" not in mapped_keys and "hhv_estimate_method" not in mapped_keys:
        file_issues.append(
            ValidationIssueOut(
                severity="info",
                code="MISSING_HHV_ESTIMATION_AVAILABLE",
                field="hhv_measured_mj_kg",
                message=(
                    "Measured HHV is not in the dataset. Channiwala & Parikh (2002) correlation estimation "
                    "is available from ultimate analysis (opt-in) and M7 ML HHV prediction is available."
                ),
                affected_modules=["M3", "M4", "M8"],
                estimation_available="channiwala_parikh_2002",
            )
        )

    db_sigs = _db_duplicate_signatures(db) if body_in.check_db_duplicates else {}
    upload_date = datetime.now(UTC).strftime("%Y-%m-%d")
    seen_sigs: dict[tuple[Any, ...], int] = {}
    seen_sig_sheet: dict[tuple[Any, ...], str | None] = {}
    seen_names: dict[str, int] = {}
    out_rows: list[BiomassImportRowOut] = []

    def _process_one(idx: int, cells: list[Any]) -> BiomassImportRowOut:
        line = _row_line(cells, header_row_line + idx + 1)
        errors: dict[str, str] = {}
        extra_warnings: list[str] = []
        row_issues: list[ValidationIssueOut] = []
        unit_conversions: list[str] = []
        estimated_fields: list[str] = []

        if not mapped_mode:
            extra = cells[len(header) :]
            if any(c is not None and str(c).strip() != "" for c in extra):
                errors["row"] = f"{len(cells)} cells for {len(header)} columns"

        raw_obj: dict[str, Any] = {}
        row_units_str: str | None = None
        row_conditions: str | None = None
        row_lhv_reported: float | None = None

        for j, (col, _raw_h) in col_by_index.items():
            val, err = _cell_value(col, cells[j] if j < len(cells) else None)
            if err is not None:
                errors[col.key] = err
            elif val is not None:
                if col.key == "units":
                    row_units_str = str(val)
                elif col.key == "experimental_conditions":
                    row_conditions = str(val)
                elif col.key == "lhv_reported_mj_kg":
                    h_unit, _ = col_hints[j]
                    conv_val = float(val)
                    if body_in.auto_detect_header_units and h_unit:
                        conv_val, conv_note = _apply_header_unit_conversion(col.key, conv_val, h_unit)
                        if conv_note:
                            unit_conversions.append(conv_note)
                    row_lhv_reported = conv_val
                else:
                    if col.kind == "number" and body_in.auto_detect_header_units:
                        h_unit, _ = col_hints[j]
                        # Avoid double-converting HHV if caller explicitly passed hhv_unit != MJ/kg
                        skip_hhv_header = col.key == "hhv_measured_mj_kg" and (
                            hhv_factor != 1.0 or row_units_str is not None
                        )
                        if not skip_hhv_header and h_unit:
                            conv_val, conv_note = _apply_header_unit_conversion(col.key, float(val), h_unit)
                            if conv_note:
                                val = conv_val
                                unit_conversions.append(conv_note)
                                row_issues.append(
                                    ValidationIssueOut(
                                        severity="info",
                                        code="UNIT_AUTO_CONVERTED",
                                        field=col.key,
                                        message=conv_note,
                                    )
                                )
                    raw_obj[col.key] = val

        # Apply header basis hints or configured fallback bases when omitted from file/row
        if "proximate_basis" not in raw_obj:
            if body_in.default_proximate_basis is not None:
                raw_obj["proximate_basis"] = body_in.default_proximate_basis
            else:
                for j, (col, _) in col_by_index.items():
                    if col.key in ("volatile_matter", "fixed_carbon", "ash") and col_hints[j][1] in ("ar", "db"):
                        raw_obj["proximate_basis"] = col_hints[j][1]
                        row_issues.append(
                            ValidationIssueOut(
                                severity="info",
                                code="BASIS_FROM_HEADER",
                                field="proximate_basis",
                                message=f'Proximate basis "{col_hints[j][1]}" detected from column header.',
                            )
                        )
                        break

        has_any_ult = any(k in raw_obj for k in _ULTIMATE_NUM_FIELDS)
        if body_in.analysis_mode == "proximate_only":
            for k in (*_ULTIMATE_NUM_FIELDS, "ultimate_basis"):
                raw_obj.pop(k, None)
            has_any_ult = False
        elif body_in.analysis_mode == "proximate_and_ultimate":
            if "ultimate_basis" not in raw_obj:
                if body_in.default_ultimate_basis is not None:
                    raw_obj["ultimate_basis"] = body_in.default_ultimate_basis
                else:
                    for j, (col, _) in col_by_index.items():
                        if col.key in _ULTIMATE_NUM_FIELDS and col_hints[j][1] in ("db", "daf"):
                            raw_obj["ultimate_basis"] = col_hints[j][1]
                            break
            for req_u in ("ultimate_basis", "carbon", "hydrogen"):
                if req_u not in raw_obj and req_u not in errors:
                    errors[req_u] = "required for proximate + ultimate analysis"
        elif has_any_ult and "ultimate_basis" not in raw_obj:
            if body_in.default_ultimate_basis is not None:
                raw_obj["ultimate_basis"] = body_in.default_ultimate_basis
            else:
                for j, (col, _) in col_by_index.items():
                    if col.key in _ULTIMATE_NUM_FIELDS and col_hints[j][1] in ("db", "daf"):
                        raw_obj["ultimate_basis"] = col_hints[j][1]
                        row_issues.append(
                            ValidationIssueOut(
                                severity="info",
                                code="BASIS_FROM_HEADER",
                                field="ultimate_basis",
                                message=f'Ultimate basis "{col_hints[j][1]}" detected from column header.',
                            )
                        )
                        break

        if "hhv_measured_mj_kg" in raw_obj and "hhv_basis" not in raw_obj:
            if body_in.default_hhv_basis is not None:
                raw_obj["hhv_basis"] = body_in.default_hhv_basis
            else:
                for j, (col, _) in col_by_index.items():
                    if col.key == "hhv_measured_mj_kg" and col_hints[j][1] in ("db", "ar", "daf"):
                        raw_obj["hhv_basis"] = col_hints[j][1]
                        break

        # Validate per-row units column if mapped
        effective_hhv_factor = hhv_factor
        effective_hhv_unit = hhv_unit_label
        if row_units_str:
            override, unit_err = _validate_row_units(row_units_str)
            if unit_err is not None:
                errors["units"] = unit_err
            elif override is not None:
                effective_hhv_factor = override
                effective_hhv_unit = "kJ/kg" if override == 0.001 else "MJ/kg"

        # Convert kJ/kg -> MJ/kg explicitly with warning (when declared at file or row level)
        if "hhv_measured_mj_kg" in raw_obj and effective_hhv_factor != 1.0:
            raw_obj["hhv_measured_mj_kg"] = round(float(raw_obj["hhv_measured_mj_kg"]) * effective_hhv_factor, 6)
            msg = f"Measured HHV converted from {effective_hhv_unit} to MJ/kg."
            extra_warnings.append(msg)
            unit_conversions.append(msg)
            row_issues.append(
                ValidationIssueOut(severity="info", code="UNIT_CONVERTED", field="hhv_measured_mj_kg", message=msg)
            )

        if row_lhv_reported is not None:
            row_issues.append(
                ValidationIssueOut(
                    severity="info",
                    code="LHV_REFERENCE_RECORDED",
                    field="lhv_reported_mj_kg",
                    message=(
                        f"Reported LHV ({row_lhv_reported:g} MJ/kg) recorded for provenance; "
                        "PYROVERSE computes thermodynamic LHV_P from HHV, H and moisture."
                    ),
                )
            )

        # Opt-in scientifically justified HHV estimation when ultimate analysis is present
        if (
            body_in.allow_hhv_estimation
            and "hhv_measured_mj_kg" not in raw_obj
            and raw_obj.get("hhv_estimate_method") in (None, "none")
            and "carbon" in raw_obj
            and "hydrogen" in raw_obj
            and "ultimate_basis" in raw_obj
        ):
            raw_obj["hhv_estimate_method"] = "channiwala_parikh_2002"
            estimated_fields.append("hhv_estimated_channiwala_parikh_2002")
            row_issues.append(
                ValidationIssueOut(
                    severity="info",
                    code="HHV_ESTIMATED_CP2002",
                    field="hhv_estimate_method",
                    message=(
                        "Measured HHV not provided: Channiwala & Parikh (2002) correlation applied "
                        "(explicitly labelled as estimated_correlation; published MAE 1.45 %)."
                    ),
                    affected_modules=["M1", "M3", "M4", "M8"],
                    estimation_available="channiwala_parikh_2002",
                )
            )

        for col in _TEMPLATE_COLUMNS:
            if col.required and col.key not in raw_obj and col.key not in errors:
                errors[col.key] = "required"

        name = str(raw_obj["name"]) if isinstance(raw_obj.get("name"), str) else f"Line {line}"
        if errors:
            detail = "; ".join(f"{k}: {m}" for k, m in errors.items())
            for k, m in errors.items():
                row_issues.append(
                    ValidationIssueOut(
                        severity="critical",
                        code="INVALID_FIELD",
                        field=k,
                        message=f"{k}: {m}",
                        affected_modules=["M1", "M2", "M3", "M4", "M5", "M6", "M7", "M8"],
                    )
                )
            return BiomassImportRowOut(
                line=line,
                name=name,
                status="invalid",
                sample=None,
                errors=errors,
                warnings=[],
                issues=row_issues,
                unit_conversions=unit_conversions,
                estimated_fields=estimated_fields,
                module_eligibility=_compute_module_eligibility(None, None, errors),
                detail=detail,
                hhv_label="—",
                characterization=None,
            )

        # Attach provenance metadata (filename, upload date, basis, units, experimental conditions)
        cond_text = row_conditions
        if row_lhv_reported is not None:
            lhv_note = f"reported LHV={row_lhv_reported:g} MJ/kg"
            cond_text = f"{cond_text}; {lhv_note}" if cond_text else lhv_note
        if body_in.record_provenance and (mapped_mode or cond_text or row_units_str or unit_conversions):
            raw_obj["data_source"] = _attach_provenance(
                raw_obj.get("data_source"),
                filename=body_in.filename,
                upload_date=upload_date,
                prox_basis=str(raw_obj.get("proximate_basis", "")),
                ult_basis=raw_obj.get("ultimate_basis"),
                hhv_unit=effective_hhv_unit,
                conditions=cond_text,
                file_sha256=file_sha256,
            )

        try:
            sample = BiomassSampleIn.model_validate(raw_obj)
        except ValidationError as e:
            row_errs = {".".join(str(p) for p in err["loc"]) or "row": err["msg"] for err in e.errors()}
            detail = "; ".join(f"{k}: {m}" for k, m in row_errs.items())
            for k, m in row_errs.items():
                row_issues.append(
                    ValidationIssueOut(
                        severity="critical",
                        code="SCHEMA_VALIDATION_ERROR",
                        field=k,
                        message=f"{k}: {m}",
                        affected_modules=["M1", "M2", "M3", "M4", "M5", "M6", "M7", "M8"],
                    )
                )
            return BiomassImportRowOut(
                line=line,
                name=name,
                status="rejected",
                sample=None,
                errors=row_errs,
                warnings=[],
                issues=row_issues,
                unit_conversions=unit_conversions,
                estimated_fields=estimated_fields,
                module_eligibility=_compute_module_eligibility(None, None, row_errs),
                detail=detail,
                hhv_label="—",
                characterization=None,
            )

        hhv_lbl = _hhv_label(sample)

        # Duplicate row detection within the uploaded file
        sig = _duplicate_signature(sample)
        if body_in.skip_duplicates and sig in seen_sigs:
            first_line = seen_sigs[sig]
            first_sheet = seen_sig_sheet.get(sig)
            where = f"line {first_line}" + (f' of sheet "{first_sheet}"' if first_sheet else "")
            row_issues.append(
                ValidationIssueOut(
                    severity="warning",
                    code="DUPLICATE_ROW",
                    field="name",
                    message=f"Exact duplicate of {where}; skipped to prevent duplicate simulation records.",
                )
            )
            return BiomassImportRowOut(
                line=line,
                name=sample.name,
                status="duplicate",
                sample=None,
                errors={"duplicate": f"Exact duplicate of {where}"},
                warnings=[],
                issues=row_issues,
                unit_conversions=unit_conversions,
                estimated_fields=estimated_fields,
                module_eligibility=[],
                detail=f"Duplicate of {where} (not imported)",
                hhv_label=hhv_lbl,
                duplicate_of_line=first_line,
                duplicate_of_sheet=first_sheet,
                characterization=None,
            )
        seen_sigs[sig] = line
        seen_sig_sheet[sig] = getattr(cells, "sheet", None)

        # Same sample name with different composition within file -> warning
        name_key = sample.name.strip().lower()
        if name_key in seen_names:
            first_name_line = seen_names[name_key]
            msg = f'Sample name "{sample.name}" also appears on line {first_name_line} with a different composition.'
            extra_warnings.append(msg)
            row_issues.append(ValidationIssueOut(severity="warning", code="DUPLICATE_NAME", field="name", message=msg))
        else:
            seen_names[name_key] = line

        # Optional database duplicate check (informational warning; never overwrites DB)
        dup_run_id = db_sigs.get(sig)
        if dup_run_id is not None:
            row_issues.append(
                ValidationIssueOut(
                    severity="info",
                    code="MATCHES_EXISTING_RUN",
                    field="name",
                    message=(
                        f"Matches existing saved biomass run {dup_run_id[:8]} in database "
                        "(existing record preserved)."
                    ),
                )
            )

        try:
            char_out = run_characterization(sample)
        except CharacterizationError as e:
            row_issues.append(
                ValidationIssueOut(
                    severity="critical",
                    code="CHARACTERIZATION_ERROR",
                    field=e.field,
                    message=f"{e.field}: {e.message}",
                    affected_modules=["M1", "M2", "M3", "M4", "M5", "M6", "M7", "M8"],
                )
            )
            return BiomassImportRowOut(
                line=line,
                name=sample.name,
                status="rejected",
                sample=sample,
                errors={e.field: e.message},
                warnings=[],
                issues=row_issues,
                unit_conversions=unit_conversions,
                estimated_fields=estimated_fields,
                module_eligibility=_compute_module_eligibility(None, None, {e.field: e.message}),
                detail=f"{e.field}: {e.message}",
                hhv_label=hhv_lbl,
                duplicate_run_id=dup_run_id,
                characterization=None,
            )

        failed_checks = [k for k in char_out.checks if not k.passed]
        if failed_checks:
            detail = "; ".join(f"{k.name}: {k.total:.2f} wt%" for k in failed_checks)
            row_issues.append(
                ValidationIssueOut(
                    severity="critical",
                    code="MASS_CLOSURE_FAILED",
                    field="closure",
                    message=f"Mass closure check failed ({detail}).",
                    affected_modules=["M1", "M2", "M3", "M4", "M5", "M6", "M7", "M8"],
                )
            )
            return BiomassImportRowOut(
                line=line,
                name=sample.name,
                status="rejected",
                sample=sample,
                errors={"closure": detail},
                warnings=char_out.warnings,
                issues=row_issues,
                unit_conversions=unit_conversions,
                estimated_fields=estimated_fields,
                module_eligibility=_compute_module_eligibility(None, None, {"closure": detail}),
                detail=detail,
                hhv_label=hhv_lbl,
                duplicate_run_id=dup_run_id,
                characterization=char_out,
            )

        # Run physics plausibility & anomaly checks on accepted rows
        plaus_issues = _plausibility_issues(sample)
        row_issues.extend(plaus_issues)

        warnings = [*extra_warnings, *char_out.warnings]
        if char_out.heating_value:
            warnings.extend(char_out.heating_value.warnings)
        for w in char_out.warnings:
            row_issues.append(
                ValidationIssueOut(severity="warning", code="M1_WARNING", message=w, affected_modules=["M1"])
            )
        if char_out.heating_value:
            for w in char_out.heating_value.warnings:
                row_issues.append(
                    ValidationIssueOut(
                        severity="warning",
                        code="HHV_WARNING",
                        field="hhv_measured_mj_kg",
                        message=w,
                        affected_modules=["M1", "M4"],
                    )
                )
        for pi in plaus_issues:
            if pi.severity in ("warning", "critical") and pi.message not in warnings:
                warnings.append(pi.message)

        eligibility = _compute_module_eligibility(sample, char_out, {})
        for el in eligibility:
            if el.status == "blocked":
                row_issues.append(
                    ValidationIssueOut(
                        severity="info",
                        code=f"{el.module}_BLOCKED",
                        message=el.reason,
                        affected_modules=[el.module],
                        estimation_available=el.estimation_available,
                    )
                )

        if warnings:
            plural = "s" if len(warnings) > 1 else ""
            detail = f"Closure passed; {len(warnings)} warning{plural}: {warnings[0]}"
        else:
            detail = "Closure passed"
        return BiomassImportRowOut(
            line=line,
            name=sample.name,
            status="accepted",
            sample=sample,
            errors={},
            warnings=warnings,
            issues=row_issues,
            unit_conversions=unit_conversions,
            estimated_fields=estimated_fields,
            module_eligibility=eligibility,
            detail=detail,
            hhv_label=hhv_lbl,
            duplicate_run_id=dup_run_id,
            characterization=char_out,
        )

    batches_processed = 0
    failed_batches = 0
    batch_failures: list[dict[str, Any]] = []
    for b_num, b_start in enumerate(range(0, len(body), BATCH_CHUNK_SIZE), start=1):
        b_slice = body[b_start : b_start + BATCH_CHUNK_SIZE]
        b_rows: list[BiomassImportRowOut] = []
        try:
            for offset, cells in enumerate(b_slice):
                row_out = _process_one(b_start + offset, cells)
                row_out.sheet_name = getattr(cells, "sheet", None)
                b_rows.append(row_out)
            out_rows.extend(b_rows)
            batches_processed += 1
        except Exception as exc:  # pragma: no cover - defensive batch isolation
            failed_batches += 1
            row_start = _row_line(b_slice[0], header_row_line + b_start + 1)
            row_end = _row_line(b_slice[-1], header_row_line + b_start + len(b_slice))
            msg = f"Batch {b_num} (rows {row_start}–{row_end}) failed: {exc}"
            batch_failures.append({"batch": b_num, "row_start": row_start, "row_end": row_end, "error": str(exc)})
            file_issues.append(ValidationIssueOut(severity="critical", code="BATCH_FAILED", message=msg))

    batch_meta = {
        "processed_rows": len(out_rows),
        "batches_processed": max(1, batches_processed),
        "batch_size": BATCH_CHUNK_SIZE,
        "failed_batches": failed_batches,
        "batch_failures": batch_failures,
        "data_rows": len(body),
        "title_rows": title_rows,
        "header_notes": header_notes,
    }
    return out_rows, file_issues, sorted(mapped_keys), missing_opt, batch_meta


def parse_import_file(
    body: BiomassImportParseIn,
    *,
    db: Session | None = None,
    return_all_rows: bool = False,
) -> BiomassImportParseOut:
    """Decode, parse, map and validate a CSV, .xlsx or .xls biomass dataset in 500-row batches without writing to DB."""
    comp_unit, hhv_unit_label, hhv_factor = _validate_unit_settings(body.composition_unit, body.hhv_unit)
    fmt, size_bytes, file_sha256, table, chosen_sheet, sheets, roles = _decode_and_read(
        body.filename, body.content_base64, body.sheet_name
    )
    rows, file_issues, detected_props, missing_opt, batch_meta = _parse_rows(
        table,
        body_in=body,
        comp_unit=comp_unit,
        hhv_unit_label=hhv_unit_label,
        hhv_factor=hhv_factor,
        file_sha256=file_sha256,
        db=db,
        roles=roles,
    )
    upload_date = datetime.now(UTC).strftime("%Y-%m-%d")
    total_processed = int(batch_meta["processed_rows"])
    batches_processed = int(batch_meta["batches_processed"])
    failed_batches = int(batch_meta["failed_batches"])
    batch_failures = list(batch_meta["batch_failures"])
    accepted_count = sum(r.status == "accepted" for r in rows)
    rejected_count = sum(r.status == "rejected" for r in rows)
    invalid_count = sum(r.status == "invalid" for r in rows)
    duplicate_count = sum(r.status == "duplicate" for r in rows)

    for role in roles:
        if role.role == "not_combined":
            file_issues.append(
                ValidationIssueOut(
                    severity="warning",
                    code="SHEET_NOT_IMPORTED",
                    message=(
                        f'Sheet "{role.name}" ({role.data_rows} row(s)) was not imported with the main table: '
                        f"{role.reason}"
                    ),
                )
            )
    accounting = _accounting(
        roles, int(batch_meta["data_rows"]), list(batch_meta["title_rows"]), list(batch_meta["header_notes"])
    )
    accounting.accepted_rows, accounting.rejected_rows = accepted_count, rejected_count
    accounting.invalid_rows, accounting.duplicate_rows = invalid_count, duplicate_count
    accounting.reconciled = (
        failed_batches == 0
        and accepted_count + rejected_count + invalid_count + duplicate_count == accounting.data_rows
        and sheet_rows_agree(accounting)
    )
    if not accounting.reconciled:
        file_issues.append(
            ValidationIssueOut(
                severity="critical",
                code="ROWS_NOT_ACCOUNTED",
                message=(
                    f"{accounting.data_rows} data row(s) were read but only "
                    f"{accepted_count + rejected_count + invalid_count + duplicate_count} reached a result "
                    f"({failed_batches} failed batch(es))."
                    if sheet_rows_agree(accounting)
                    else f"{accounting.data_rows} data row(s) were parsed but the worksheets account for "
                    f"{sum(x.data_rows for x in accounting.sheets if x.role in ('primary', 'continuation'))}."
                ),
            )
        )

    all_issues = [*file_issues, *(iss for r in rows for iss in r.issues)]
    critical_count = sum(i.severity == "critical" for i in all_issues)
    warning_count = sum(i.severity == "warning" for i in all_issues)
    info_count = sum(i.severity == "info" for i in all_issues)

    # For very large datasets (>500 rows), account for 100% of rows in counts while keeping
    # interactive UI responses light.
    rows_truncated = len(rows) > MAX_RETURNED_ROWS
    returned_rows = rows
    if rows_truncated and not return_all_rows:
        accepted_rows = [r for r in rows if r.status == "accepted"]
        other_rows = [r for r in rows if r.status != "accepted"]
        returned_rows = accepted_rows[:MAX_RETURNED_ROWS]
        if len(returned_rows) < MAX_RETURNED_ROWS:
            returned_rows.extend(other_rows[: MAX_RETURNED_ROWS - len(returned_rows)])
        file_issues = [
            *file_issues,
            ValidationIssueOut(
                severity="info",
                code="BATCH_SUMMARY_CAPPED",
                message=(
                    f"Processed all {total_processed} rows in {batches_processed} safe batch(es) "
                    f"of {BATCH_CHUNK_SIZE}. "
                    f"Showing {len(returned_rows)} representative row(s) in detail; counts cover 100% of rows."
                ),
            ),
        ]
        info_count += 1

    prov = (
        f"Source file: {body.filename} ({fmt.upper()}, {size_bytes} bytes, sha256={file_sha256[:12]}), "
        f"validated {upload_date} ({total_processed} rows across {batches_processed} batch(es), "
        f"{failed_batches} failed batch(es)), units: {comp_unit}, {hhv_unit_label}"
    )
    return BiomassImportParseOut(
        filename=body.filename,
        format=fmt,
        file_size_bytes=size_bytes,
        file_sha256=file_sha256,
        sheet_name=chosen_sheet,
        available_sheets=sheets,
        accounting=accounting,
        rows=returned_rows,
        total_rows_processed=total_processed,
        batches_processed=batches_processed,
        batch_size=BATCH_CHUNK_SIZE,
        failed_batches=failed_batches,
        batch_failures=batch_failures,
        rows_truncated=rows_truncated,
        accepted_count=accepted_count,
        rejected_count=rejected_count,
        invalid_count=invalid_count,
        duplicate_count=duplicate_count,
        critical_count=critical_count,
        warning_count=warning_count,
        info_count=info_count,
        file_issues=file_issues,
        detected_properties=detected_props,
        missing_optional_properties=missing_opt,
        provenance_summary=prov,
    )


def submit_import_batches(
    body: BiomassImportParseIn,
    *,
    db: Session,
    enqueue: Callable[[str], None],
) -> BiomassImportBatchOut:
    """Validate an uploaded CSV/Excel file and enqueue ALL accepted rows in safe 500-row `biomass_batch` worker jobs."""
    from app.core.config import code_version
    from app.db.models import Job
    from app.jobs.registry import BiomassBatchParams
    from app.schemas.job import JobOut

    parsed = parse_import_file(body, db=db, return_all_rows=True)
    accepted_samples = [r.sample for r in parsed.rows if r.status == "accepted" and r.sample is not None]
    if not accepted_samples:
        raise CharacterizationError(
            "file",
            (
                f"0 of {parsed.total_rows_processed} rows passed validation "
                f"({parsed.rejected_count} rejected, {parsed.invalid_count} invalid, "
                f"{parsed.duplicate_count} duplicate)."
            ),
        )

    cver = code_version()
    batch_failures: list[dict[str, Any]] = list(parsed.batch_failures)
    failed_batches = parsed.failed_batches
    created_jobs: list[JobOut] = []

    for b_idx, start in enumerate(range(0, len(accepted_samples), BATCH_CHUNK_SIZE), start=1):
        chunk = accepted_samples[start : start + BATCH_CHUNK_SIZE]
        row_start = start + 1
        row_end = start + len(chunk)
        params = BiomassBatchParams(samples=chunk)
        job = Job(
            kind="biomass_batch",
            status="queued",
            progress=0.0,
            message=f"Batch {b_idx} ({len(chunk)} samples)",
            params=params.model_dump(mode="json"),
            code_version=cver,
        )
        db.add(job)
        db.commit()
        db.refresh(job)
        try:
            enqueue(str(job.id))
            created_jobs.append(JobOut.model_validate(job))
        except Exception as exc:
            failed_batches += 1
            batch_failures.append(
                {
                    "batch": b_idx,
                    "row_start": row_start,
                    "row_end": row_end,
                    "error": f"Queue unavailable: {type(exc).__name__}: {exc}",
                }
            )
            job.status = "failed"
            job.error = {"type": "QueueUnavailable", "message": "Job queue unreachable while queueing batch."}
            db.commit()
            db.refresh(job)
            created_jobs.append(JobOut.model_validate(job))

    return BiomassImportBatchOut(
        filename=parsed.filename,
        format=parsed.format,
        file_sha256=parsed.file_sha256,
        total_input_rows=parsed.total_rows_processed,
        processed_rows=parsed.total_rows_processed,
        accepted_rows=parsed.accepted_count,
        rejected_rows=parsed.rejected_count,
        invalid_rows=parsed.invalid_count,
        duplicate_rows=parsed.duplicate_count,
        batch_size=BATCH_CHUNK_SIZE,
        parse_batches=parsed.batches_processed,
        import_batches=len(created_jobs),
        failed_batches=failed_batches,
        batch_failures=batch_failures,
        jobs=created_jobs,
        provenance_summary=parsed.provenance_summary,
    )


def _infer_proximate_basis_from_preview(preview: BiomassImportPreviewOut) -> tuple[Literal["ar", "db"], str]:
    """Infer proximate basis from header hints or proximate sum check on preview rows, with explicit explanation."""
    if preview.detected_proximate_basis in ("ar", "db"):
        return (
            preview.detected_proximate_basis,
            f'Detected proximate basis "{preview.detected_proximate_basis}" from column headers.',
        )

    idx_by_field = {c.suggested_field: c.index for c in preview.columns if c.suggested_field}
    vm_i = idx_by_field.get("volatile_matter")
    fc_i = idx_by_field.get("fixed_carbon")
    ash_i = idx_by_field.get("ash")
    moist_i = idx_by_field.get("moisture_ar")
    if vm_i is not None and fc_i is not None and ash_i is not None:
        for row in preview.preview_rows:
            try:
                vm = float(row.cells[vm_i])
                fc = float(row.cells[fc_i])
                ash = float(row.cells[ash_i])
                m = float(row.cells[moist_i]) if (moist_i is not None and row.cells[moist_i] != "") else None
            except (ValueError, IndexError):
                continue
            dry_sum = vm + fc + ash
            if (
                m is not None
                and abs((dry_sum + m) - 100.0) < abs(dry_sum - 100.0)
                and abs((dry_sum + m) - 100.0) <= 2.0
            ):
                return "ar", "Inferred proximate basis 'ar' because Moisture + VM + FC + Ash ≈ 100 wt%."
            if abs(dry_sum - 100.0) <= 2.0:
                return "db", "Inferred proximate basis 'db' because VM + FC + Ash ≈ 100 wt%."
    return "db", "Defaulted proximate basis to 'db' (not specified in file; verify against laboratory report)."


def auto_prepare_import(
    filename: str,
    content_base64: str,
    *,
    sheet_name: str | None = None,
    column_mapping: dict[str, str | None] | None = None,
    default_proximate_basis: Literal["ar", "db"] | None = None,
    default_ultimate_basis: Literal["db", "daf"] | None = None,
    default_hhv_basis: Literal["db", "ar", "daf"] | None = None,
    allow_hhv_estimation: bool = True,
    skip_duplicates: bool = True,
    require_complete: bool = True,
    return_all_rows: bool = False,
    db: Session | None = None,
) -> tuple[BiomassImportPreviewOut, BiomassImportParseOut | None]:
    """One-shot automatic dataset reading, column mapping, unit normalization, basis identification, and validation."""
    preview = preview_import_file(
        BiomassImportPreviewIn(filename=filename, content_base64=content_base64, sheet_name=sheet_name)
    )
    mapping = (
        column_mapping
        if column_mapping is not None
        else {c.name: c.suggested_field for c in preview.columns if c.suggested_field}
    )
    mapped_targets = {v for v in mapping.values() if v}

    missing_core = [k for k in ("name", "volatile_matter", "ash") if k not in mapped_targets]
    if missing_core and not require_complete:
        preview.missing_required_fields = missing_core
        preview.missing_required_guidance = _missing_required_guidance(missing_core)
        preview.auto_mapping_complete = False
        return preview, None

    inferred_issues: list[ValidationIssueOut] = []
    eff_prox = default_proximate_basis
    if "proximate_basis" not in mapped_targets and eff_prox is None:
        eff_prox, prox_reason = _infer_proximate_basis_from_preview(preview)
        inferred_issues.append(
            ValidationIssueOut(
                severity="info", code="PROXIMATE_BASIS_INFERRED", field="proximate_basis", message=prox_reason
            )
        )

    eff_ult = default_ultimate_basis
    has_ult_cols = any(k in mapped_targets for k in _ULTIMATE_NUM_FIELDS)
    if has_ult_cols and "ultimate_basis" not in mapped_targets and eff_ult is None:
        eff_ult = preview.detected_ultimate_basis or "db"
        inferred_issues.append(
            ValidationIssueOut(
                severity="info",
                code="ULTIMATE_BASIS_INFERRED",
                field="ultimate_basis",
                message=(
                    f'Ultimate basis "{eff_ult}" detected from column headers.'
                    if preview.detected_ultimate_basis
                    else 'Defaulted ultimate basis to "db" (not specified in file; verify against laboratory report).'
                ),
            )
        )

    eff_hhv_basis = default_hhv_basis or preview.detected_hhv_basis or "db"

    parsed = parse_import_file(
        BiomassImportParseIn(
            filename=filename,
            content_base64=content_base64,
            sheet_name=sheet_name,
            column_mapping=mapping,
            analysis_mode="auto",
            default_proximate_basis=eff_prox,
            default_ultimate_basis=eff_ult,
            default_hhv_basis=eff_hhv_basis,
            composition_unit="wt%",
            hhv_unit="MJ/kg",
            skip_duplicates=skip_duplicates,
            record_provenance=True,
            allow_hhv_estimation=allow_hhv_estimation,
            auto_detect_header_units=True,
            check_db_duplicates=True,
        ),
        db=db,
        return_all_rows=return_all_rows,
    )
    if inferred_issues:
        parsed.file_issues = [*inferred_issues, *parsed.file_issues]
        parsed.info_count += len(inferred_issues)
    return preview, parsed


def build_template_xlsx() -> bytes:
    """Generate a header-only Excel (.xlsx) template with a column reference sheet (no fabricated example data)."""
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = "BiomassSamples"
    ws.append([c.key for c in _TEMPLATE_COLUMNS])
    ws.freeze_panes = "A2"

    ref = wb.create_sheet("Columns")
    ref.append(["column", "required", "type", "allowed_values", "description"])
    for c in _TEMPLATE_COLUMNS:
        ref.append([c.key, "yes" if c.required else "no", c.kind, ", ".join(c.options), c.help])
    ref.freeze_panes = "A2"

    buf = io.BytesIO()
    wb.save(buf)
    wb.close()
    return buf.getvalue()
