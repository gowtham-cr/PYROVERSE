"""Components and process streams of the engineering calculation engine (M5).

Every stream is a set of components with mass flows. Each component carries the property data it actually has and
the provenance of each property; a property that is not known stays unknown and is reported by name (D-EC-6).
Specification: docs/methodology/engineering-calculation-engine.md §3.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Literal

from pyroverse_sim.calc import properties as pp
from pyroverse_sim.calc.properties import ELEMENTS, Method

Kind = Literal["gas", "graphite", "liquid_water", "sulfur", "pseudo"]

#: Provenance tags used in warnings (core.quantity.Provenance values plus "measured").
ESTIMATED = "estimated_correlation"
USER = "user_input"


@dataclass(frozen=True)
class Component:
    name: str
    kind: Kind
    species: str | None = None
    method: Method | None = None
    #: pseudo-components: mass fractions of C, H, O, N, S and "ash"; None = composition unknown
    elements: tuple[tuple[str, float], ...] | None = None
    #: pseudo-components: gross chemical energy, MJ/kg; None = unknown
    hhv_mj_kg: float | None = None
    cp_kj_kg_k: float | None = None
    #: an entered sensible + latent enthalpy rise from 25 °C, valid only at rise_at_c (M2 tar)
    rise_at_c: float | None = None
    rise_mj_kg: float | None = None
    #: a stated exclusion inherited from an approved unit model (sensible heat not counted), with its reason
    sensible_excluded: str | None = None
    #: provenance of each property: (property, tag) pairs, e.g. ("HHV", "estimated_correlation")
    provenance: tuple[tuple[str, str], ...] = ()


def gas(species: str, method: Method) -> Component:
    return Component(species, "gas", species=species, method=method)


GRAPHITE = Component("carbon (char)", "graphite", method="nasa")
LIQUID_WATER = Component("moisture", "liquid_water")
SULFUR = Component(
    "sulfur (not modelled)",
    "sulfur",
    sensible_excluded="sulfur sensible heat not counted (no heat capacity; as in M3)",
)


def pseudo(
    name: str,
    elements: dict[str, float] | None,
    hhv_mj_kg: float | None,
    *,
    cp_kj_kg_k: float | None = None,
    rise: tuple[float, float] | None = None,
    sensible_excluded: str | None = None,
    provenance: dict[str, str] | None = None,
) -> Component:
    return Component(
        name,
        "pseudo",
        elements=tuple(sorted(elements.items())) if elements is not None else None,
        hhv_mj_kg=hhv_mj_kg,
        cp_kj_kg_k=cp_kj_kg_k,
        rise_at_c=rise[0] if rise else None,
        rise_mj_kg=rise[1] if rise else None,
        sensible_excluded=sensible_excluded,
        provenance=tuple(sorted((provenance or {}).items())),
    )


def ash(cp_kj_kg_k: float | None = None, *, excluded: str | None = None, cp_provenance: str = USER) -> Component:
    return pseudo(
        "ash",
        {"ash": 1.0},
        0.0,
        cp_kj_kg_k=cp_kj_kg_k,
        sensible_excluded=excluded if cp_kj_kg_k is None else None,
        provenance={"heat capacity": cp_provenance} if cp_kj_kg_k is not None else None,
    )


def composition(c: Component) -> dict[str, float] | None:
    """Mass fractions of the elements (and inert ash), or None if unknown."""
    if c.kind == "gas":
        return pp.element_fractions(c.species)
    if c.kind == "graphite":
        return {"C": 1.0}
    if c.kind == "liquid_water":
        return pp.element_fractions("H2O")
    if c.kind == "sulfur":
        return {"S": 1.0}
    return dict(c.elements) if c.elements is not None else None


@dataclass
class ComponentEnergy:
    total_mj_kg: float | None
    chemical_mj_kg: float | None
    missing: str | None = None
    excluded: str | None = None


def component_energy(c: Component, t_c: float) -> ComponentEnergy:
    """Energy per kg at T on the combustion-products basis, with the reason when it is unknown."""
    t_k = t_c + 273.15
    if c.kind == "gas":
        m = pp.molar_mass(c.species, c.method)
        try:
            tot = pp.species_energy_kj_mol(c.species, t_k, c.method) / m
        except pp.CalcError as e:
            return ComponentEnergy(None, None, missing=f"{c.name}: {e.message}")
        return ComponentEnergy(tot, pp.species_chemical_kj_mol(c.species, c.method) / m)
    if c.kind == "graphite":
        m = pp.ATOMIC_WEIGHTS["C"]
        try:
            tot = pp.graphite_energy_kj_mol(t_k) / m
        except pp.CalcError as e:
            return ComponentEnergy(None, None, missing=f"{c.name}: {e.message}")
        return ComponentEnergy(tot, pp.graphite_chemical_kj_mol() / m)
    if c.kind == "liquid_water":
        if abs(t_c - 25.0) > 1e-9:
            return ComponentEnergy(None, 0.0, missing=f"{c.name}: liquid water above 25 °C (no liquid heat capacity)")
        return ComponentEnergy(0.0, 0.0)
    if c.kind == "sulfur":
        e = pp.SULFUR_ENERGY_KJ_MOL / pp.ATOMIC_WEIGHTS["S"]
        return ComponentEnergy(e, e, excluded=c.sensible_excluded if abs(t_c - 25.0) > 1e-9 else None)
    # pseudo-component
    if c.hhv_mj_kg is None:
        return ComponentEnergy(None, None, missing=f"{c.name}: heating value (HHV) not available")
    chem = c.hhv_mj_kg
    if abs(t_c - 25.0) <= 1e-9:
        return ComponentEnergy(chem, chem)
    if c.cp_kj_kg_k is not None:
        return ComponentEnergy(chem + c.cp_kj_kg_k * (t_c - 25.0) / 1000.0, chem)
    if c.rise_mj_kg is not None and abs(t_c - c.rise_at_c) <= 1e-9:
        return ComponentEnergy(chem + c.rise_mj_kg, chem)
    if c.sensible_excluded is not None:
        return ComponentEnergy(chem, chem, excluded=f"{c.name}: {c.sensible_excluded}")
    if c.rise_mj_kg is not None:
        return ComponentEnergy(
            None, chem, missing=f"{c.name}: enthalpy rise entered only for {c.rise_at_c:g} °C (no heat capacity)"
        )
    return ComponentEnergy(None, chem, missing=f"{c.name}: heat capacity not available")


@dataclass
class Stream:
    id: str
    name: str
    source: str
    target: str
    temperature_c: float
    pressure_kpa: float | None
    flows_kg_h: dict[str, float]
    components: dict[str, Component]
    phase: str = "gas"
    #: energy reported by the model that produced the stream (for the cross-check), kW
    reported_energy_kw: float | None = None


@dataclass
class ElementFlows:
    flows_kg_h: dict[str, float]
    #: components of unknown composition and their mass
    unresolved: dict[str, float] = field(default_factory=dict)
    #: known-composition mass not represented by any element (analysis closure ≠ 100 wt%), kg/h
    closure_kg_h: float = 0.0

    @property
    def complete(self) -> bool:
        return not self.unresolved


@dataclass
class EnergyFlow:
    total_kw: float | None
    chemical_kw: float | None
    sensible_kw: float | None
    missing: list[str] = field(default_factory=list)
    excluded: list[str] = field(default_factory=list)


def mass_kg_h(s: Stream) -> float:
    return sum(s.flows_kg_h.values())


def elements(s: Stream) -> ElementFlows:
    out = dict.fromkeys(ELEMENTS, 0.0)
    unresolved: dict[str, float] = {}
    closure = 0.0
    for name, kg in s.flows_kg_h.items():
        comp = composition(s.components[name])
        if comp is None:
            if kg > 0:
                unresolved[name] = unresolved.get(name, 0.0) + kg
            continue
        for e, w in comp.items():
            out[e] += float(kg * w)
        closure += float(kg * (1.0 - sum(comp.values())))
    return ElementFlows(out, unresolved, closure)


def energy(s: Stream) -> EnergyFlow:
    tot = chem = 0.0
    missing: list[str] = []
    excluded: list[str] = []
    chem_known = True
    for name, kg in s.flows_kg_h.items():
        if kg == 0:
            continue
        ce = component_energy(s.components[name], s.temperature_c)
        if ce.missing:
            missing.append(ce.missing)
        if ce.excluded:
            excluded.append(ce.excluded)
        if ce.total_mj_kg is not None:
            tot += kg * ce.total_mj_kg / 3.6
        if ce.chemical_mj_kg is not None:
            chem += kg * ce.chemical_mj_kg / 3.6
        else:
            chem_known = False
    if missing:
        return EnergyFlow(None, chem if chem_known else None, None, missing, excluded)
    return EnergyFlow(tot, chem, tot - chem, missing, excluded)


def property_notes(s: Stream) -> dict[str, list[str]]:
    """Property provenance of the stream's components: estimated, user-supplied, excluded and missing."""
    notes: dict[str, list[str]] = {"missing": [], "estimated": [], "user_supplied": [], "excluded": []}
    for name, kg in s.flows_kg_h.items():
        if kg <= 0:
            continue
        c = s.components[name]
        for prop, tag in c.provenance:
            key = {ESTIMATED: "estimated", USER: "user_supplied"}.get(tag)
            if key:
                notes[key].append(f"{name}: {prop}")
        if c.kind == "pseudo" and c.elements is None:
            notes["missing"].append(f"{name}: elemental composition not available")
    en = energy(s)
    notes["missing"].extend(en.missing)
    notes["excluded"].extend(en.excluded)
    return {k: sorted(set(v)) for k, v in notes.items()}


# ---- Gas-stream properties (§4.5) -----------------------------------------------------------------------------------


def is_gas(s: Stream) -> bool:
    return all(s.components[n].kind == "gas" for n, kg in s.flows_kg_h.items() if kg > 0) and mass_kg_h(s) > 0


@dataclass
class GasProperties:
    mol_h: dict[str, float]
    y_wet: dict[str, float]
    y_dry: dict[str, float]
    nm3_h_wet: float
    nm3_h_dry: float
    hhv_mj_nm3_dry: float | None
    lhv_mj_nm3_dry: float | None
    dew_point_c: float | None
    dew_point_note: str | None
    molar_mass_g_mol: float


def gas_properties(s: Stream) -> GasProperties | None:
    if not is_gas(s):
        return None
    mol = {}
    hhv = lhv = 0.0
    for name, kg in s.flows_kg_h.items():
        if kg <= 0:
            continue
        c = s.components[name]
        n = kg * 1000.0 / pp.molar_mass(c.species, c.method)
        mol[c.species] = mol.get(c.species, 0.0) + n
        hhv += n * pp.species_chemical_kj_mol(c.species, c.method)
        lhv += n * pp.species_lhv_kj_mol(c.species, c.method)
    n_wet = sum(mol.values())
    n_dry = n_wet - mol.get("H2O", 0.0)
    v_dry = n_dry * pp.V_NORMAL
    dew, note = (None, "pressure not specified")
    if s.pressure_kpa is not None:
        dew, note = pp.dew_point_c(mol.get("H2O", 0.0) / n_wet * s.pressure_kpa * 1000.0)
    return GasProperties(
        mol_h=mol,
        y_wet={k: v / n_wet for k, v in mol.items()},
        y_dry={k: v / n_dry for k, v in mol.items() if k != "H2O"} if n_dry > 0 else {},
        nm3_h_wet=n_wet * pp.V_NORMAL,
        nm3_h_dry=v_dry,
        hhv_mj_nm3_dry=hhv / 1000.0 / v_dry if v_dry > 0 else None,
        lhv_mj_nm3_dry=lhv / 1000.0 / v_dry if v_dry > 0 else None,
        dew_point_c=dew,
        dew_point_note=note,
        molar_mass_g_mol=mass_kg_h(s) * 1000.0 / n_wet,
    )
