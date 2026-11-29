"""Engine streams and units from the actual outputs of M1–M4 (D-EC-10).

The flowsheet result supplies every stream's component flows and temperature; the run's own data supply the
component properties (M1 analysis and HHV, M2 product data, M4 species, route C char data). The engine then
recomputes elements and energy independently. Specification: docs/methodology/engineering-calculation-engine.md §2–§3.
"""

from __future__ import annotations

from pyroverse_sim.biomass.characterization import CharacterizationResult
from pyroverse_sim.biomass.heating_value import HeatingValueResult
from pyroverse_sim.calc import properties as pp
from pyroverse_sim.calc import streams as st
from pyroverse_sim.calc.balance import Audit, UnitSpec, audit
from pyroverse_sim.calc.streams import Component, Stream
from pyroverse_sim.core.quantity import Provenance
from pyroverse_sim.flowsheet import FlowsheetInput, FlowsheetResult
from pyroverse_sim.gasification import GasifierInput
from pyroverse_sim.pyrolysis import thermo as pthermo
from pyroverse_sim.pyrolysis.unit import PyrolyzerInput

_ULT = {"carbon": "C", "hydrogen": "H", "oxygen": "O", "nitrogen": "N", "sulfur": "S"}
SULFUR_NOTE = "Oxidation energy of unreacted sulfur (S is not in the M4 species set; M3 MSD §3)"
ASH_EXCLUDED = "ash sensible heat not counted: no ash heat capacity entered (M4 default)"


def route_for_pyrolysis(inp: PyrolyzerInput) -> FlowsheetInput:
    """An M2 run as flowsheet route B (verified identical to a direct M2 run, M3 MSD §9.1)."""
    return FlowsheetInput(
        "B",
        inp.feed_rate_kg_h,
        inp.feed_rate_basis,
        programme=inp.programme,
        pyrolysis_pressure_kpa=inp.pressure_kpa,
        particle_size_mm=inp.particle_size_mm,
        products=inp.products,
    )


def route_for_gasification(inp: GasifierInput, char: CharacterizationResult) -> FlowsheetInput:
    """An M4 run as flowsheet route A (verified identical, M3 MSD §9.1).

    M4 works per kg of dry fuel *with its moisture*, so a dry-basis rate (or no rate: 1 kg/h of dry fuel) is passed
    to the flowsheet as the equivalent as-received rate when the moisture is known; the flowsheet's own dry basis
    excludes the moisture.
    """
    m = char.proximate["ar"]["moisture"].value if "ar" in char.proximate else None
    rate, basis = (1.0, "db") if inp.feed_rate_kg_h is None else (inp.feed_rate_kg_h, inp.feed_rate_basis)
    if basis == "db" and m:
        rate, basis = rate * 100.0 / (100.0 - m), "ar"
    return FlowsheetInput("A", rate, basis, gasifier=inp)


def _feed_organic(
    name: str, char: CharacterizationResult, hv: HeatingValueResult | None, cp: float | None
) -> Component:
    daf = char.ultimate.get("daf")
    el = {_ULT[k]: daf[k].value / 100.0 for k in _ULT if k in daf} if daf else None
    hhv = hv.hhv_constant_pressure.get("daf") if hv is not None else None
    prov = {}
    if hhv is not None and hhv.provenance is Provenance.ESTIMATED_CORRELATION:
        prov["HHV (correlation estimate)"] = st.ESTIMATED
    if cp is not None:
        prov["heat capacity"] = st.USER
    return st.pseudo(name, el, hhv.value if hhv is not None else None, cp_kj_kg_k=cp, provenance=prov)


def _gas_user(species: str) -> Component:
    return Component(species, "gas", species=species, method="gri", provenance=(("composition", st.USER),))


def _context(char, hv, inp: FlowsheetInput) -> dict[str, dict[str, Component]]:
    p = inp.products
    char_props = inp.char if inp.route == "C" else None
    char_hhv = char_props.hhv_mj_kg if char_props is not None else p.char_hhv_mj_kg
    cp = p.solid_cp_kj_kg_k
    char_el = None
    if char_props is not None:
        c = char_props
        o = c.oxygen if c.oxygen is not None else 100.0 - c.carbon - c.hydrogen - c.nitrogen - c.sulfur
        char_el = {"C": c.carbon / 100, "H": c.hydrogen / 100, "N": c.nitrogen / 100, "S": c.sulfur / 100, "O": o / 100}
    char_prov = {"HHV": st.USER}
    if cp is not None:
        char_prov["heat capacity"] = st.USER
    if char_el is not None:
        char_prov["elemental analysis (route C)"] = st.USER
    tar_prov = {"HHV": st.USER} if p.tar_hhv_mj_kg is not None else {}
    if p.tar_enthalpy_rise_mj_kg is not None:
        tar_prov["enthalpy rise"] = st.USER
    t_f = inp.programme.tf_c if inp.programme else None
    pyro = {
        "char": st.pseudo("char", char_el, char_hhv, cp_kj_kg_k=cp, provenance=char_prov if char_hhv else None),
        "unconverted feed": _feed_organic("unconverted feed", char, hv, cp),
        "ash": st.ash(cp),
        "tar": st.pseudo(
            "tar",
            None,
            p.tar_hhv_mj_kg,
            rise=(t_f, p.tar_enthalpy_rise_mj_kg) if p.tar_enthalpy_rise_mj_kg is not None else None,
            provenance=tar_prov,
        ),
        "water vapour": Component("water vapour", "gas", species="H2O", method="gri"),
        "pyrolysis gas": st.pseudo("pyrolysis gas", None, None),
    }
    ash_cp = inp.gasifier.ash_cp_kj_kg_k if inp.gasifier else None
    gasifier = {s: st.gas(s, "nasa") for s in pp.NASA_SPECIES}
    gasifier |= {
        "steam": Component("steam", "gas", species="H2O", method="nasa"),
        "carbon (char)": st.GRAPHITE,
        "ash": st.ash(ash_cp, excluded=ASH_EXCLUDED),
        "sulfur (not modelled)": st.SULFUR,
    }
    feed = {
        "organic matter": _feed_organic("organic matter", char, hv, None),
        "ash": st.ash(),
        "moisture": st.LIQUID_WATER,
    }
    return {"feed": feed, "pyro": pyro, "gasifier": gasifier}


def flowsheet_streams(
    char: CharacterizationResult, hv: HeatingValueResult | None, inp: FlowsheetInput, result: FlowsheetResult
) -> tuple[list[Stream], list[UnitSpec]]:
    ctx = _context(char, hv, inp)
    gas_x = pthermo.normalise(inp.products.gas_composition_mol_pct) if inp.products.gas_composition_mol_pct else None
    streams: list[Stream] = []
    for s in result.streams:
        if s.source in ("Feedstock", "M-102"):
            group = "feed"
        elif s.source in ("R-201", "S-202", "C-205"):
            group = "pyro"
        else:
            group = "gasifier"
        pressure = None
        if s.kind in ("gas", "vapour"):
            pressure = inp.pyrolysis_pressure_kpa if group == "pyro" else inp.gasifier.pressure_kpa
        flows: dict[str, float] = {}
        comps: dict[str, Component] = {}
        for name, kg in s.components_kg_h.items():
            if name == "pyrolysis gas" and gas_x is not None:
                m_mix = sum(x * pthermo.molar_mass(sp) for sp, x in gas_x.items())
                for sp, x in gas_x.items():
                    flows[sp] = flows.get(sp, 0.0) + float(kg * x * pthermo.molar_mass(sp) / m_mix)
                    comps[sp] = _gas_user(sp)
                continue
            flows[name] = float(kg)
            comps[name] = ctx[group][name]
        reported = float(s.energy_kw) if s.energy_kw is not None else None
        streams.append(
            Stream(s.id, s.name, s.source, s.target, float(s.temperature_c), pressure, flows, comps, s.kind, reported)
        )

    by_id = {s.id: s for s in streams}
    units: list[UnitSpec] = []
    for u in result.units:
        heat, note, adj = (float(u.heat_kw) if u.heat_kw is not None else None), u.energy_note, []
        if u.id == "R-301":
            residue = by_id[u.outlets[-1]]
            s_kg = residue.flows_kg_h.get("sulfur (not modelled)", 0.0)
            s_kw = s_kg * 1000.0 / pp.ATOMIC_WEIGHTS["S"] * pp.SULFUR_ENERGY_KJ_MOL / 3600.0
            if heat is not None:
                heat -= s_kw
            note = "Q: heat duty from the M4 equilibrium energy balance"
            if s_kw:
                adj = [(SULFUR_NOTE, s_kw)]
        elif u.id == "R-201":
            note = "Q: heat duty from the M2 energy balance (heating-value differences, GRI-Mech 3.0 gas data)"
        elif u.id == "C-205":
            note = "Q: sensible heat removed, as reported by the flowsheet"
        else:
            note = "Q = 0 (no heat exchanged)"
        units.append(UnitSpec(u.id, u.name, list(u.inlets), list(u.outlets), heat, note, adj))
    return streams, units


def audit_flowsheet(
    char: CharacterizationResult, hv: HeatingValueResult | None, inp: FlowsheetInput, result: FlowsheetResult
) -> Audit:
    streams, units = flowsheet_streams(char, hv, inp, result)
    return audit(streams, units)
