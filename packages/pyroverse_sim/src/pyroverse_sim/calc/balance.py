"""Unit and overall balances of the engineering calculation engine (M5).

Mass, element (C, H, O, N, S, inert ash) and energy balances per unit and over the process boundary, with the
tolerances of D-FS-7, computed from the streams' own component data (independent of the unit models' internal
bookkeeping). Specification: docs/methodology/engineering-calculation-engine.md §5.
"""

from __future__ import annotations

from dataclasses import dataclass, field

from pyroverse_sim.calc import streams as st
from pyroverse_sim.calc.properties import ELEMENTS
from pyroverse_sim.calc.streams import Stream

MASS_TOL = 1e-8  # relative to the inlet mass (D-FS-7, D-EC-9)
ENERGY_TOL = 1e-6  # relative to the reference energy E_ref (D-FS-7, D-EC-9)
CROSS_CHECK_TOL = 1e-9  # engine energy vs the energy reported by the producing model, relative to E_ref


@dataclass
class UnitSpec:
    id: str
    name: str
    inlets: list[str]
    outlets: list[str]
    heat_kw: float | None
    heat_note: str | None = None
    #: named energy terms (label, kW) that the unit model's duty leaves out, shown in the result
    adjustments: list[tuple[str, float]] = field(default_factory=list)


@dataclass
class ElementRow:
    element: str
    in_kg_h: float
    out_kg_h: float
    residual: float  # |in − out| / inlet mass


@dataclass
class Implied:
    """Element flows of the unknown-composition components on one side, derived by balance (not measured)."""

    side: str  # "outlet" or "inlet"
    components: dict[str, float]  # name -> kg/h
    flows_kg_h: dict[str, float]
    negative: list[str]  # elements with an implied flow below −tolerance: data inconsistent


@dataclass
class Balance:
    id: str
    name: str
    inlets: list[str]
    outlets: list[str]
    heat_kw: float | None
    heat_note: str | None
    adjustments: list[tuple[str, float]]
    mass_in_kg_h: float
    mass_out_kg_h: float
    closure_kg_h: float | None
    mass_residual: float
    elements: list[ElementRow] | None
    element_note: str | None
    implied: Implied | None
    energy_in_kw: float | None
    energy_out_kw: float | None
    energy_residual: float | None
    energy_note: str | None

    @property
    def element_residual(self) -> float | None:
        return max(r.residual for r in self.elements) if self.elements else None

    def passed(self) -> bool:
        return (
            self.mass_residual <= MASS_TOL
            and (self.element_residual is None or self.element_residual <= MASS_TOL)
            and (self.energy_residual is None or self.energy_residual <= ENERGY_TOL)
        )


def _sum(dicts: list[dict[str, float]]) -> dict[str, float]:
    out = dict.fromkeys(ELEMENTS, 0.0)
    for d in dicts:
        for k, v in d.items():
            out[k] = out.get(k, 0.0) + v
    return out


def balance(
    uid: str,
    name: str,
    ins: list[Stream],
    outs: list[Stream],
    heat_kw: float | None,
    e_ref: float,
    heat_note: str | None = None,
    adjustments: list[tuple[str, float]] | None = None,
) -> Balance:
    adjustments = adjustments or []
    m_in = sum(st.mass_kg_h(s) for s in ins)
    m_out = sum(st.mass_kg_h(s) for s in outs)
    el_in = [st.elements(s) for s in ins]
    el_out = [st.elements(s) for s in outs]
    unres_in = {k: v for e in el_in for k, v in e.unresolved.items()}
    unres_out = {k: v for e in el_out for k, v in e.unresolved.items()}
    scale = m_in if m_in > 0 else 1.0

    closure = None
    rows = None
    note = None
    implied = None
    f_in, f_out = _sum([e.flows_kg_h for e in el_in]), _sum([e.flows_kg_h for e in el_out])
    if not unres_in and not unres_out:
        closure = sum(e.closure_kg_h for e in el_in) - sum(e.closure_kg_h for e in el_out)
        rows = [ElementRow(k, f_in[k], f_out[k], abs(f_in[k] - f_out[k]) / scale) for k in ELEMENTS]
    else:
        names = sorted(set(unres_in) | set(unres_out))
        note = "not checkable: composition unknown for " + ", ".join(names)
        if unres_out and not unres_in:
            diff = {k: f_in[k] - f_out[k] for k in ELEMENTS}
            implied = Implied("outlet", unres_out, diff, [k for k, v in diff.items() if v < -MASS_TOL * scale])
        elif unres_in and not unres_out:
            diff = {k: f_out[k] - f_in[k] for k in ELEMENTS}
            implied = Implied("inlet", unres_in, diff, [k for k, v in diff.items() if v < -MASS_TOL * scale])
    mass_res = abs(m_in - m_out - (closure or 0.0)) / scale

    en_in = [st.energy(s) for s in ins]
    en_out = [st.energy(s) for s in outs]
    missing = sorted({m for e in en_in + en_out for m in e.missing})
    e_in = e_out = e_res = None
    if missing or heat_kw is None:
        reasons = missing + (["heat duty unknown"] if heat_kw is None else [])
        e_note = "not checkable: " + "; ".join(reasons)
    else:
        e_in = sum(e.total_kw for e in en_in)
        e_out = sum(e.total_kw for e in en_out)
        adj = sum(v for _, v in adjustments)
        e_res = abs(e_in + heat_kw + adj - e_out) / e_ref if e_ref > 0 else abs(e_in + heat_kw + adj - e_out)
        e_note = "|E_in + Q + ΣA − E_out| / E_ref"
    return Balance(
        uid,
        name,
        [s.id for s in ins],
        [s.id for s in outs],
        heat_kw,
        heat_note,
        adjustments,
        m_in,
        m_out,
        closure,
        mass_res,
        rows,
        note,
        implied,
        e_in,
        e_out,
        e_res,
        e_note,
    )


@dataclass
class CrossCheck:
    stream: str
    engine_kw: float | None
    reported_kw: float | None
    difference: float | None  # relative to E_ref

    @property
    def agrees(self) -> bool:
        if (self.engine_kw is None) != (self.reported_kw is None):
            return False  # one side knows the energy and the other does not
        return self.difference is None or self.difference <= CROSS_CHECK_TOL


@dataclass
class Audit:
    streams: list[Stream]
    units: list[Balance]
    overall: Balance
    reference_energy_kw: float | None
    cross_checks: list[CrossCheck]
    checks_passed: bool
    consistent: bool
    notes: dict[str, list[str]]


def audit(streams: list[Stream], units: list[UnitSpec]) -> Audit:
    """Balances of every unit and of the process boundary."""
    by_id = {s.id: s for s in streams}
    unit_ids = {u.id for u in units}
    boundary_in = [s for s in streams if s.source not in unit_ids]
    boundary_out = [s for s in streams if s.target not in unit_ids]
    chem = [st.energy(s).chemical_kw for s in boundary_in]
    e_ref = sum(chem) if all(c is not None for c in chem) else None
    ref = e_ref if e_ref and e_ref > 0 else 1.0

    bals = []
    for u in units:
        ins, outs = [by_id[i] for i in u.inlets], [by_id[o] for o in u.outlets]
        bals.append(balance(u.id, u.name, ins, outs, u.heat_kw, ref, u.heat_note, u.adjustments))
    heats = [u.heat_kw for u in units]
    total_q = sum(heats) if all(h is not None for h in heats) else None
    all_adj = [a for u in units for a in u.adjustments]
    overall = balance("overall", "Process boundary", boundary_in, boundary_out, total_q, ref, None, all_adj)
    # Analysis closure inside units that convert by elements is part of the boundary mass balance.
    unit_closure = sum(b.closure_kg_h or 0.0 for b in bals)
    if overall.closure_kg_h is None:
        overall.mass_residual = abs(overall.mass_in_kg_h - overall.mass_out_kg_h - unit_closure) / (
            overall.mass_in_kg_h or 1.0
        )
        overall.closure_kg_h = unit_closure if unit_closure else None

    cross = []
    for s in streams:
        if s.reported_energy_kw is None and st.energy(s).total_kw is None:
            continue
        eng = st.energy(s).total_kw
        rep = s.reported_energy_kw
        diff = abs(eng - rep) / ref if eng is not None and rep is not None else None
        cross.append(CrossCheck(s.id, eng, rep, diff))

    notes: dict[str, list[str]] = {"missing": [], "estimated": [], "user_supplied": [], "excluded": []}
    for s in streams:
        for k, v in st.property_notes(s).items():
            notes[k].extend(f"{s.id} {x}" for x in v)
    consistent = all(not b.implied or not b.implied.negative for b in [*bals, overall])
    passed = all(b.passed() for b in bals) and overall.passed() and all(c.agrees for c in cross)
    return Audit(streams, bals, overall, e_ref, cross, passed, consistent, notes)
