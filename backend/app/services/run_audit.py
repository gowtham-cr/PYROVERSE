"""Reproduction check of every stored run: does the current code still give the stored results?

Read-only. Pyrolysis, gasification and flowsheet runs go through the M5 audit (D-EC-10), which re-solves each run
from its stored inputs, compares the key outputs and checks the balances. Biomass characterizations are
re-characterized from their stored inputs and every stored numeric value is compared. Nothing is written: a run that
no longer reproduces is reported, never changed.
"""

from __future__ import annotations

from collections.abc import Iterator
from dataclasses import dataclass
from typing import Any, Literal

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.db.models import SimulationRun
from app.schemas.biomass import BiomassSampleIn
from app.schemas.calc import AuditIn
from app.services.biomass import run_characterization
from app.services.calc import TOLERANCES, CalcError, audit_run
from pyroverse_sim.biomass import CharacterizationError
from pyroverse_sim.pyrolysis import PyrolysisError

Status = Literal["reproduced", "differs", "error", "not_checked"]
AUDITED_KINDS = ("pyrolysis", "gasification", "flowsheet")
REL = TOLERANCES["reproduction_relative"]


@dataclass(frozen=True)
class RunCheck:
    run_id: str
    kind: str
    name: str
    model_version: str
    code_version: str
    status: Status
    detail: str


def _numbers(node: Any, path: str = "") -> Iterator[tuple[str, float]]:
    """Every stored quantity value ({"value": number, "unit": ...}) with its path in the outputs."""
    if isinstance(node, dict):
        if "unit" in node and isinstance(node.get("value"), int | float) and not isinstance(node["value"], bool):
            yield path, float(node["value"])
        for k, v in node.items():
            if k != "value":
                yield from _numbers(v, f"{path}.{k}" if path else str(k))
    elif isinstance(node, list):
        for i, v in enumerate(node):
            yield from _numbers(v, f"{path}[{i}]")


def _same(a: float, b: float) -> bool:
    return a == b or abs(a - b) <= 1e-9 or abs(a - b) <= REL * max(abs(a), abs(b))


def _biomass(run: SimulationRun) -> tuple[Status, str]:
    out = run_characterization(BiomassSampleIn.model_validate(run.inputs)).model_dump(mode="json")
    now = dict(_numbers(out))
    stored = list(_numbers(run.outputs))
    differ = [p for p, v in stored if p not in now or not _same(v, now[p])]
    if differ:
        shown = ", ".join(differ[:3]) + (f" and {len(differ) - 3} more" if len(differ) > 3 else "")
        return "differs", f"{len(differ)} of {len(stored)} stored values differ: {shown}"
    added = len(set(now) - {p for p, _ in stored})
    note = f"; {added} values the current code adds were not stored" if added else ""
    return "reproduced", f"all {len(stored)} stored values reproduced{note}"


def _audited(db: Session, run: SimulationRun) -> tuple[Status, str]:
    a = audit_run(db, AuditIn(run_id=run.id))
    failed = [r.quantity for r in a.reproduction if not r.passed]
    balances = "balances closed" if a.checks_passed else "balance checks failed"
    if failed:
        return "differs", f"{', '.join(failed)} differ from the stored outputs; {balances}"
    return "reproduced", f"{len(a.reproduction)} key outputs reproduced; {balances}"


def check_run(db: Session, run: SimulationRun) -> RunCheck:
    try:
        if run.kind in AUDITED_KINDS:
            status, detail = _audited(db, run)
        elif run.kind == "biomass_characterization":
            status, detail = _biomass(run)
        else:
            status, detail = "not_checked", "no reproduction check for this kind of run"
    except (CalcError, CharacterizationError, PyrolysisError) as e:
        status, detail = "error", f"{e.field}: {e.message}"
    except (ValueError, TypeError, KeyError) as e:  # stored inputs the current schema no longer accepts
        status, detail = "error", f"{type(e).__name__}: {str(e).splitlines()[0]}"
    return RunCheck(str(run.id), run.kind, run.name, run.model_version, run.code_version, status, detail)


def check_all(db: Session, kind: str | None = None, page: int = 200) -> Iterator[RunCheck]:
    """Every stored run, oldest first, read page by page."""
    offset = 0
    while True:
        stmt = select(SimulationRun).order_by(SimulationRun.created_at, SimulationRun.id).limit(page).offset(offset)
        if kind:
            stmt = stmt.where(SimulationRun.kind == kind)
        runs = list(db.scalars(stmt))
        for run in runs:
            yield check_run(db, run)
        if len(runs) < page:
            return
        offset += page
