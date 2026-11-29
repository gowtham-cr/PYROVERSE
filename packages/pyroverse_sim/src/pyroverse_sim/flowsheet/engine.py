"""Integrated process flowsheet (M3 v1): template routes over the verified unit models.

Specification: docs/methodology/process-flowsheet.md. Decisions approved by the project team on
2026-11-29: D-FS-1 route C needs a measured char composition and HHV; D-FS-2 unit set (feed, splitter,
pyrolyzer M2, ideal separator, gasifier M4, collectors); D-FS-3 acyclic only; D-FS-4 template routes;
D-FS-5 ideal separator; D-FS-6 energy Sankey only where every stream energy is known; D-FS-7 tolerances.

Stream energy basis (kW): energy relative to the complete-combustion products at 25 °C (CO2 gas, liquid
water, SO2, N2, O2) = gross chemical energy (HHV) + sensible and latent heat. Elements are conserved in
every unit, so a unit's heat duty equals E_out − E_in in this basis. The energy check compares that with
the duty the unit model computes its own way (M4 from formation enthalpies; M2 from heating values).
"""

from __future__ import annotations

import math
from dataclasses import dataclass, field, replace
from typing import Literal

from pyroverse_sim.biomass.characterization import ATOMIC_WEIGHTS, CharacterizationError, CharacterizationResult
from pyroverse_sim.biomass.heating_value import DH_VAP, K_H_VAP, HeatingValueResult
from pyroverse_sim.core.quantity import Provenance
from pyroverse_sim.gasification import equilibrium as geq
from pyroverse_sim.gasification.equilibrium import Feed, FuelEnergy, GasifierInput, feed_from, fuel_energy_from
from pyroverse_sim.pyrolysis import thermo as pthermo
from pyroverse_sim.pyrolysis.kinetics import PyrolysisError, TemperatureProgramme
from pyroverse_sim.pyrolysis.unit import ProductData, PyrolyzerInput
from pyroverse_sim.pyrolysis.unit import simulate as simulate_pyrolyzer

MODEL_ID = "flowsheet.sequential_modular"
MODEL_VERSION = "1.0.0"
Route = Literal["A", "B", "C", "D"]
ROUTES: dict[str, str] = {
    "A": "Direct gasification: feed → gasifier → product gas and solid residue",
    "B": "Pyrolysis: feed → pyrolyzer → separator → char and vapour/gas collectors",
    "C": "Pyrolysis then char gasification: feed → pyrolyzer → separator → char → gasifier",
    "D": "Split feed: feed → splitter → gasifier (route A) and pyrolyzer (route B)",
}
MASS_TOL = 1e-8  # relative (D-FS-7)
ENERGY_TOL = 1e-6  # relative to the feed's chemical energy flow (D-FS-7)
DHF_SO2 = -296.81  # kJ/mol, CODATA via NIST WebBook
#: Fields that describe the feed itself (reported unqualified); every other unit error is qualified by its unit.
_FEED_FIELDS = {"carbon", "hydrogen", "moisture_ar", "feed_rate_basis", "feed_rate_kg_h"}
#: Pyrolyzer error fields mapped to the flowsheet request.
_PYRO_FIELDS = {
    "t0_c": "programme.t0_c",
    "tf_c": "programme.tf_c",
    "heating_rate_k_min": "programme.heating_rate_k_min",
    "hold_min": "programme.hold_min",
    "pressure_kpa": "pyrolysis_pressure_kpa",
    "gas_composition": "products.gas_composition_mol_pct",
    "char_hhv_mj_kg": "products.char_hhv_mj_kg",
    "tar_hhv_mj_kg": "products.tar_hhv_mj_kg",
    "solid_cp_kj_kg_k": "products.solid_cp_kj_kg_k",
    "tar_enthalpy_rise_mj_kg": "products.tar_enthalpy_rise_mj_kg",
}
_M = ATOMIC_WEIGHTS
E = Provenance.ENGINEERING_CALCULATION
_ATOMS = {
    "H2": (0, 2, 0, 0),
    "CO": (1, 0, 1, 0),
    "CO2": (1, 0, 2, 0),
    "CH4": (1, 4, 0, 0),
    "H2O": (0, 2, 1, 0),
    "N2": (0, 0, 0, 2),
    "O2": (0, 0, 2, 0),
    "C2H4": (2, 4, 0, 0),
    "C2H6": (2, 6, 0, 0),
    "C3H8": (3, 8, 0, 0),
}


@dataclass(frozen=True)
class CharProperties:
    """Measured properties of the ash-free char (D-FS-1): ultimate analysis in wt% daf, gross HHV in MJ/kg daf."""

    carbon: float
    hydrogen: float
    hhv_mj_kg: float
    nitrogen: float = 0.0
    sulfur: float = 0.0
    oxygen: float | None = None


@dataclass(frozen=True)
class FlowsheetInput:
    route: Route
    feed_rate_kg_h: float
    feed_rate_basis: Literal["ar", "db"] = "ar"
    split_to_gasifier: float | None = None
    programme: TemperatureProgramme | None = None
    pyrolysis_pressure_kpa: float = 101.325
    particle_size_mm: float | None = None
    products: ProductData = field(default_factory=ProductData)
    gasifier: GasifierInput | None = None
    char: CharProperties | None = None


@dataclass
class Stream:
    id: str
    name: str
    kind: str  # solid, gas, vapour, liquid
    source: str
    target: str
    mass_kg_h: float
    temperature_c: float
    components_kg_h: dict[str, float]
    elements_kg_h: dict[str, float] | None
    energy_kw: float | None
    energy_note: str | None = None
    provenance: Provenance = E


@dataclass
class UnitResult:
    id: str
    name: str
    model: str
    inlets: list[str]
    outlets: list[str]
    heat_kw: float | None
    mass_residual: float
    element_residual: float | None = None
    element_note: str | None = None
    energy_residual: float | None = None
    energy_note: str | None = None
    summary: dict[str, float | str | None] = field(default_factory=dict)


@dataclass
class FlowsheetResult:
    route: str
    description: str
    streams: list[Stream]
    units: list[UnitResult]
    mass_in_kg_h: float
    mass_out_kg_h: float
    mass_residual: float
    energy_in_kw: float | None
    energy_out_kw: float | None
    heat_total_kw: float | None
    energy_residual: float | None
    energy_missing: list[str]
    sankey_mass: dict[str, list]
    sankey_energy: dict[str, list] | None
    checks_passed: bool
    warnings: list[str] = field(default_factory=list)
    assumptions: list[str] = field(default_factory=list)
    model_id: str = MODEL_ID
    model_version: str = MODEL_VERSION


# ---- Helpers --------------------------------------------------------------------------------------------------


def _water_elements(kg: float) -> dict[str, float]:
    m = 2 * _M["H"] + _M["O"]
    return {"H": kg * 2 * _M["H"] / m, "O": kg * _M["O"] / m}


def _add(*dicts: dict[str, float] | None) -> dict[str, float] | None:
    if any(d is None for d in dicts):
        return None
    out: dict[str, float] = {}
    for d in dicts:
        for k, v in d.items():
            out[k] = out.get(k, 0.0) + v
    return out


def _elements_of_species(kg_h: dict[str, float]) -> dict[str, float]:
    out = {"C": 0.0, "H": 0.0, "O": 0.0, "N": 0.0}
    for s, kg in kg_h.items():
        c, h, o, n = _ATOMS[s]
        mw = c * _M["C"] + h * _M["H"] + o * _M["O"] + n * _M["N"]
        out["C"] += kg * c * _M["C"] / mw
        out["H"] += kg * h * _M["H"] / mw
        out["O"] += kg * o * _M["O"] / mw
        out["N"] += kg * n * _M["N"] / mw
    return out


def _rel(residual: float, scale: float) -> float:
    return abs(residual) / scale if scale > 0 else abs(residual)


def _element_residual(inp: dict[str, float], out: dict[str, float]) -> float:
    keys = set(inp) | set(out)
    scale = max(sum(inp.values()), 1e-30)
    return max(abs(inp.get(k, 0.0) - out.get(k, 0.0)) for k in keys) / scale


# ---- Feed -----------------------------------------------------------------------------------------------------


def _feed_stream(
    char: CharacterizationResult, hv: HeatingValueResult | None, rate: float, basis: str, sid: str, target: str
) -> tuple[Stream, float]:
    """Biomass feed stream at 25 °C and its dry mass flow (kg/h)."""
    ash_db = char.proximate["db"]["ash"].value
    m = char.proximate["ar"]["moisture"].value if "ar" in char.proximate else None
    if basis == "ar":
        if m is None:
            raise CharacterizationError("feed_rate_basis", "an as-received feed rate needs the feed moisture")
        water = rate * m / 100
        dry = rate - water
    else:
        water, dry = 0.0, rate
    ult = char.ultimate.get("db")
    elements = None
    if ult is not None:
        key = {"carbon": "C", "hydrogen": "H", "oxygen": "O", "nitrogen": "N", "sulfur": "S"}
        elements = {key[k]: dry * ult[k].value / 100 for k in key if k in ult}
        elements = _add(elements, _water_elements(water))
    hhv = hv.hhv_constant_pressure.get("db") if hv is not None else None
    energy = dry * hhv.value / 3.6 if hhv is not None else None  # MJ/h -> kW; moisture: liquid at 25 °C, zero
    prov = hhv.provenance if hhv is not None else E
    stream = Stream(
        sid,
        "Biomass feed",
        "solid",
        "Feedstock",
        target,
        rate,
        25.0,
        {"organic matter": dry * (1 - ash_db / 100), "ash": dry * ash_db / 100, "moisture": water},
        elements,
        energy,
        None if hhv is not None else "feed HHV not available",
        prov,
    )
    return stream, dry


# ---- Gasifier -------------------------------------------------------------------------------------------------


def _gasifier(
    uid: str,
    fuel_stream: Stream,
    feed: Feed,
    energy: FuelEnergy | None,
    dry_rate: float,
    ginp: GasifierInput,
    ids: tuple[str, str, str],
    terminals: tuple[str, str],
):
    try:
        r = geq.simulate_fuel(feed, energy, replace(ginp, feed_rate_kg_h=None))
    except CharacterizationError as e:
        raise CharacterizationError(e.field if e.field in _FEED_FIELDS else f"gasifier.{e.field}", e.message) from e
    gas_phase, graphite = geq._phases()
    t_k = r.temperature_c.value + 273.15
    h_co2 = geq.species_enthalpy_kj_mol(gas_phase, "CO2", 298.15)
    h_liq = geq.species_enthalpy_kj_mol(gas_phase, "H2O", 298.15) - geq.DH_VAP_MOLAR

    def e_species(s: str, t: float) -> float:  # kJ/mol relative to combustion products at 25 °C
        c, h, _, _ = _ATOMS[s]
        return geq.species_enthalpy_kj_mol(gas_phase, s, t) - c * h_co2 - h / 2 * h_liq

    k = dry_rate / 3600  # (per kg dry fuel) kJ -> kW
    n = r.gas_mol_per_kg
    mw = {s: gas_phase.molecular_weights[gas_phase.species_index(s)] / 1000 for s in n}
    gas_kg = {s: n[s] * mw[s] * dry_rate for s in n}
    e_gas = sum(n[s] * e_species(s, t_k) for s in n) * k
    n_gr = r.graphite_mol_per_kg
    e_gr = n_gr * (graphite.species(0).thermo.h(t_k) / 1e6 - h_co2) * k
    n_s = feed.sulfur_kg * 1000 / _M["S"]
    e_s = -n_s * DHF_SO2 * k  # unreacted sulfur keeps its oxidation energy
    ash_cp = ginp.ash_cp_kj_kg_k
    e_ash = feed.ash_kg * ash_cp * (t_k - 298.15) * k if ash_cp is not None else 0.0
    solid_kg = {
        "carbon (char)": n_gr * _M["C"] / 1000 * dry_rate,
        "ash": feed.ash_kg * dry_rate,
        "sulfur (not modelled)": feed.sulfur_kg * dry_rate,
    }

    a = r.agent_mol_per_kg
    t_a, t_s = ginp.agent_temperature_c + 273.15, ginp.steam_temperature_c + 273.15
    agent_kg = {
        "O2": a["O2"] * mw["O2"] * dry_rate,
        "N2": a["N2"] * mw["N2"] * dry_rate,
        "steam": a["steam"] * mw["H2O"] * dry_rate,
    }
    e_agent = (
        a["O2"]
        * (geq.species_enthalpy_kj_mol(gas_phase, "O2", t_a) - geq.species_enthalpy_kj_mol(gas_phase, "O2", 298.15))
        + a["N2"]
        * (geq.species_enthalpy_kj_mol(gas_phase, "N2", t_a) - geq.species_enthalpy_kj_mol(gas_phase, "N2", 298.15))
        + a["steam"] * (geq.species_enthalpy_kj_mol(gas_phase, "H2O", t_s) - h_liq)
    ) * k
    agent_el = _elements_of_species({"O2": agent_kg["O2"], "N2": agent_kg["N2"], "H2O": agent_kg["steam"]})
    sid_agent, sid_gas, sid_solid = ids
    agent = Stream(
        sid_agent,
        "Gasifying agent",
        "gas",
        "Agent supply",
        uid,
        sum(agent_kg.values()),
        ginp.agent_temperature_c if a["steam"] == 0 else ginp.steam_temperature_c,
        {k2: v for k2, v in agent_kg.items() if v > 0},
        agent_el,
        e_agent,
    )
    gas_el = _elements_of_species(gas_kg)
    syngas = Stream(
        sid_gas,
        "Syngas (equilibrium)",
        "gas",
        uid,
        terminals[0],
        sum(gas_kg.values()),
        t_k - 273.15,
        gas_kg,
        gas_el,
        e_gas if energy is not None else None,
        None if energy is not None else "feed HHV not available",
    )
    solid_el = {"C": n_gr * _M["C"] / 1000 * dry_rate, "S": feed.sulfur_kg * dry_rate}
    solid = Stream(
        sid_solid,
        "Solid residue (char, ash)",
        "solid",
        uid,
        terminals[1],
        sum(solid_kg.values()),
        t_k - 273.15,
        solid_kg,
        solid_el,
        e_gr + e_s + e_ash if energy is not None else None,
        None if ash_cp is not None else "ash sensible heat excluded (no ash heat capacity)",
    )

    # The model converts the entered analysis; if it closes to slightly more or less than 100 wt% (within the
    # M1 tolerance), the difference is reported as "analysis closure" instead of being hidden or normalised away.
    modelled = sum(fuel_stream.elements_kg_h.values()) + feed.ash_kg * dry_rate
    closure = fuel_stream.mass_kg_h - modelled
    mass_in = fuel_stream.mass_kg_h + agent.mass_kg_h
    mass_out = syngas.mass_kg_h + solid.mass_kg_h + closure
    el_in = _add(fuel_stream.elements_kg_h, agent_el)
    el_out = _add(gas_el, solid_el)
    heat = None
    e_res = None
    e_note = None
    if r.heat_duty_mj_per_kg is not None:
        heat = r.heat_duty_mj_per_kg.value * dry_rate / 3.6 + n_s * (-DHF_SO2) * k
        e_out = syngas.energy_kw + solid.energy_kw
        e_in = fuel_stream.energy_kw + agent.energy_kw
        e_res = _rel(e_out - e_in - heat, fuel_stream.energy_kw)
        e_note = "E_out − E_in − Q, with Q from the M4 formation-enthalpy balance (+ unreacted sulfur term)"
    else:
        e_note = "not checkable: feed HHV not available"
    unit = UnitResult(
        uid,
        "Gasifier (0-D equilibrium)",
        geq.MODEL_ID,
        [fuel_stream.id, agent.id],
        [syngas.id, solid.id],
        heat,
        _rel(mass_in - mass_out, mass_in),
        _element_residual(el_in, el_out) if el_in is not None else None,
        None if el_in is not None else "feed elements unknown",
        e_res,
        e_note,
        {
            "temperature_c": r.temperature_c.value,
            "h2_dry": r.composition_dry["H2"].value,
            "co_dry": r.composition_dry["CO"].value,
            "co2_dry": r.composition_dry["CO2"].value,
            "ch4_dry": r.composition_dry["CH4"].value,
            "gas_lhv_mj_nm3": r.gas_lhv_mj_nm3.value,
            "carbon_conversion": r.carbon_conversion.value,
            "cold_gas_efficiency_lhv": r.cold_gas_efficiency_lhv.value if r.cold_gas_efficiency_lhv else None,
            "dry_gas_nm3_h": r.gas_yield_dry_nm3_per_kg.value * dry_rate,
            "analysis_closure_kg_h": closure,
        },
    )
    return agent, syngas, solid, unit, r


# ---- Pyrolyzer and separator ---------------------------------------------------------------------------------------


def _pyrolyzer(
    uid: str,
    sep_id: str,
    feed_stream: Stream,
    char: CharacterizationResult,
    hv: HeatingValueResult | None,
    rate: float,
    inp: FlowsheetInput,
    products: ProductData,
    ids: tuple[str, str, str],
    solid_target: str,
    vapour_target: str,
):
    prog = inp.programme
    try:
        r = simulate_pyrolyzer(
            char,
            hv,
            PyrolyzerInput(prog, rate, inp.feed_rate_basis, inp.pyrolysis_pressure_kpa, inp.particle_size_mm, products),
        )
    except PyrolysisError as e:
        raise CharacterizationError(_PYRO_FIELDS.get(e.field, e.field), e.message) from e
    f = {k: q.value for k, q in r.flows_kg_h.items()}
    t = prog.tf_c
    dt = t - 25.0
    p = products
    hhv_daf = hv.hhv_constant_pressure["daf"].value if hv is not None and "daf" in hv.hhv_constant_pressure else None
    missing: list[str] = []
    gas_e = tar_e = None
    if p.gas_composition_mol_pct:
        props = pthermo.mixture_properties(pthermo.normalise(p.gas_composition_mol_pct), t + 273.15)
        gas_e = f["gas"] * (props["hhv_mj_kg"] + props["sensible_mj_kg"]) / 3.6
    else:
        missing.append("pyrolysis gas composition")
    if p.tar_hhv_mj_kg is not None and p.tar_enthalpy_rise_mj_kg is not None:
        tar_e = f["tar"] * (p.tar_hhv_mj_kg + p.tar_enthalpy_rise_mj_kg) / 3.6
    else:
        missing.append("tar HHV and enthalpy rise")
    water_e = f["water_vapour"] * (DH_VAP + pthermo.water_vapour_sensible_mj_kg(t + 273.15)) / 3.6
    solid_e = None
    if p.char_hhv_mj_kg is not None and p.solid_cp_kj_kg_k is not None and (f["unconverted"] == 0 or hhv_daf):
        solids = f["char"] + f["unconverted"] + f["ash"]
        solid_e = (
            f["char"] * p.char_hhv_mj_kg + f["unconverted"] * (hhv_daf or 0.0) + solids * p.solid_cp_kj_kg_k * dt / 1000
        ) / 3.6
    else:
        missing.append("char HHV and solid heat capacity")
    vapour_e = gas_e + tar_e + water_e if gas_e is not None and tar_e is not None else None

    sid_mix, sid_solid, sid_vap = ids
    comps_solid = {"char": f["char"], "unconverted feed": f["unconverted"], "ash": f["ash"]}
    comps_vap = {"pyrolysis gas": f["gas"], "tar": f["tar"], "water vapour": f["water_vapour"]}
    mix = Stream(
        sid_mix,
        "Char + vapours + gas",
        "vapour",
        uid,
        sep_id,
        sum(comps_solid.values()) + sum(comps_vap.values()),
        t,
        {**comps_solid, **comps_vap},
        None,
        solid_e + vapour_e if solid_e is not None and vapour_e is not None else None,
        None if not missing else "needs " + ", ".join(missing),
    )
    solid = Stream(
        sid_solid,
        "Pyrolysis char (with ash, unconverted feed)",
        "solid",
        sep_id,
        solid_target,
        sum(comps_solid.values()),
        t,
        comps_solid,
        None,
        solid_e,
        None if solid_e is not None else "needs char HHV and solid heat capacity",
    )
    vapour = Stream(
        sid_vap,
        "Vapours and gas",
        "vapour",
        sep_id,
        vapour_target,
        sum(comps_vap.values()),
        t,
        comps_vap,
        None,
        vapour_e,
        None if vapour_e is not None else "needs gas composition, tar HHV and enthalpy rise",
    )

    heat = r.energy.total_kw.value if r.energy.total_kw is not None else None
    e_res = e_note = None
    if heat is not None and mix.energy_kw is not None and feed_stream.energy_kw is not None:
        e_res = _rel(mix.energy_kw - feed_stream.energy_kw - heat, feed_stream.energy_kw)
        e_note = "E_out − E_in − Q, with Q from the M2 energy balance"
    else:
        e_note = "not checkable: " + ", ".join(r.energy.missing or ["feed HHV"])
    pyro = UnitResult(
        uid,
        "Pyrolyzer (M2 kinetics)",
        r.model_id,
        [feed_stream.id],
        [mix.id],
        heat,
        _rel(feed_stream.mass_kg_h - mix.mass_kg_h, feed_stream.mass_kg_h),
        None,
        "not checkable: product elemental compositions are not modelled (D-PY-1)",
        e_res,
        e_note,
        {
            "temperature_c": t,
            "gas_kg_h": f["gas"],
            "tar_kg_h": f["tar"],
            "char_kg_h": f["char"],
            "conversion": 1 - r.yields_daf["wood"].value,
            "outside_fitted_range": r.conversion_outside_fitted,
        },
    )
    sep = UnitResult(
        sep_id,
        "Char/vapour separator (ideal)",
        "flowsheet.separator.ideal",
        [mix.id],
        [solid.id, vapour.id],
        0.0,
        _rel(mix.mass_kg_h - solid.mass_kg_h - vapour.mass_kg_h, mix.mass_kg_h),
        None,
        "same composition on both sides (ideal split by phase)",
        0.0 if mix.energy_kw is not None else None,
        "ideal split: no heat exchanged" if mix.energy_kw is not None else "not checkable: stream energies incomplete",
    )
    return mix, solid, vapour, pyro, sep, r


def _char_fuel(
    char_props: CharProperties, char: CharacterizationResult, hv: HeatingValueResult | None, solid: Stream
) -> tuple[Feed, FuelEnergy, dict[str, float]]:
    """Gasifier fuel from the separator's solids: measured char + unconverted feed + ash (D-FS-1)."""
    cp = char_props
    o = cp.oxygen if cp.oxygen is not None else 100 - cp.carbon - cp.hydrogen - cp.nitrogen - cp.sulfur
    if o < 0:
        raise CharacterizationError("char", "char C + H + N + S exceed 100 wt% (daf); oxygen by difference is negative")
    if abs(cp.carbon + cp.hydrogen + cp.nitrogen + cp.sulfur + o - 100) > 0.5:
        raise CharacterizationError("char", "char ultimate analysis does not close to 100 ± 0.5 wt% (daf)")
    m_char = solid.components_kg_h["char"]
    m_unc = solid.components_kg_h["unconverted feed"]
    m_ash = solid.components_kg_h["ash"]
    pct_char = {"C": cp.carbon, "H": cp.hydrogen, "N": cp.nitrogen, "S": cp.sulfur, "O": o}
    el = {e: m_char * v / 100 for e, v in pct_char.items()}
    hhv_feed_daf = None
    if m_unc > 0:
        daf = char.ultimate.get("daf")
        if daf is None or hv is None or "daf" not in hv.hhv_constant_pressure:
            raise CharacterizationError(
                "char", "unconverted feed reaches the gasifier: the feed needs an ultimate analysis and HHV"
            )
        key = {"carbon": "C", "hydrogen": "H", "oxygen": "O", "nitrogen": "N", "sulfur": "S"}
        for k2, e in key.items():
            if k2 in daf:
                el[e] = el.get(e, 0.0) + m_unc * daf[k2].value / 100
        hhv_feed_daf = hv.hhv_constant_pressure["daf"].value
    dry = m_char + m_unc + m_ash
    feed = Feed(
        mol={e: el.get(e, 0.0) / dry * 1000 / _M[e] for e in ("C", "H", "O", "N")},
        sulfur_kg=el.get("S", 0.0) / dry,
        ash_kg=m_ash / dry,
        moisture_kg=0.0,
        moisture_known=True,
    )
    hhv_daf = (m_char * cp.hhv_mj_kg + m_unc * (hhv_feed_daf or 0.0)) / (m_char + m_unc)
    hhv_db = hhv_daf * (1 - m_ash / dry)
    h_db = 100 * el["H"] / dry
    lhv_db = hhv_db - K_H_VAP * h_db  # heating-value MSD HV-6
    prov = (
        Provenance.ESTIMATED_CORRELATION
        if m_unc > 0
        and hv is not None
        and hv.hhv_constant_pressure["daf"].provenance is Provenance.ESTIMATED_CORRELATION
        else E
    )
    return feed, FuelEnergy(hhv_daf, hhv_db, lhv_db, lhv_db, prov), el


# ---- Flowsheet -----------------------------------------------------------------------------------------------------


def _validate(inp: FlowsheetInput) -> None:
    if inp.route not in ROUTES:
        raise CharacterizationError("route", "must be A, B, C or D")
    if not (
        isinstance(inp.feed_rate_kg_h, (int, float)) and math.isfinite(inp.feed_rate_kg_h) and inp.feed_rate_kg_h > 0
    ):
        raise CharacterizationError("feed_rate_kg_h", "must be a positive number")
    if inp.route in ("B", "C", "D") and inp.programme is None:
        raise CharacterizationError("programme", "routes B, C and D need the pyrolysis temperature programme")
    if inp.route in ("A", "C", "D") and inp.gasifier is None:
        raise CharacterizationError("gasifier", "routes A, C and D need the gasifier conditions")
    if inp.route == "C":
        cp = inp.char
        if cp is None:
            raise CharacterizationError(
                "char", "route C needs the measured char ultimate analysis and HHV (decision D-FS-1)"
            )
        for name in ("carbon", "hydrogen", "nitrogen", "sulfur"):
            v = getattr(cp, name)
            if not (math.isfinite(v) and 0 <= v <= 100):
                raise CharacterizationError("char", f"char {name} must be between 0 and 100 wt% (daf)")
        if cp.carbon <= 0:
            raise CharacterizationError("char", "char carbon must be greater than 0")
        if not (math.isfinite(cp.hhv_mj_kg) and 0 < cp.hhv_mj_kg < 60):
            raise CharacterizationError("char", "char HHV must be greater than 0 and less than 60 MJ/kg")
    if inp.route == "D":
        f = inp.split_to_gasifier
        if f is None or not (0 < f < 1):
            raise CharacterizationError("split_to_gasifier", "must be greater than 0 and less than 1")


def run(char: CharacterizationResult, hv: HeatingValueResult | None, inp: FlowsheetInput) -> FlowsheetResult:
    """Solve a template route sequentially (acyclic, D-FS-3). Raises CharacterizationError or PyrolysisError."""
    _validate(inp)
    streams: list[Stream] = []
    units: list[UnitResult] = []
    warnings: list[str] = []
    boundary_in: list[Stream] = []
    terminals: list[Stream] = []

    def gasify(feed_stream: Stream, dry_rate: float, uid: str, prefix: str):
        g_feed = feed_from(char)
        # A dry-basis feed rate excludes the feed moisture from the feed stream (as M2 does); the gasifier must
        # receive the same dry feed, or its balances do not close (found by the M5 cross-check, 2026-11-29).
        dry_feed = inp.feed_rate_basis == "db" and g_feed.moisture_kg > 0
        if dry_feed:
            g_feed = replace(g_feed, moisture_kg=0.0, moisture_known=False)
        agent, syngas, solid, unit, r = _gasifier(
            uid,
            feed_stream,
            g_feed,
            fuel_energy_from(hv),
            dry_rate,
            inp.gasifier,
            (f"{prefix}-agent", f"{prefix}-syngas", f"{prefix}-residue"),
            ("Product gas", "Solid residue"),
        )
        streams.extend([agent, syngas, solid])
        units.append(unit)
        boundary_in.append(agent)
        terminals.extend([syngas, solid])
        warnings.extend(
            f"Gasifier: {w}" for w in r.warnings if not (dry_feed and w.startswith("Feed moisture not reported"))
        )
        if dry_feed:
            warnings.append(
                "Feed rate given on dry basis: the feed moisture is not included in the gasifier feed, as in the feed "
                "stream and the pyrolyzer (M2); the cold gas efficiency uses the dry-basis fuel LHV."
            )

    def pyrolyse(feed_stream: Stream, rate: float, solid_target: str, products: ProductData):
        mix, solid, vapour, pyro, sep, r = _pyrolyzer(
            "R-201",
            "S-202",
            feed_stream,
            char,
            hv,
            rate,
            inp,
            products,
            ("S3", "S4", "S5"),
            solid_target,
            "Vapour and gas collection",
        )
        streams.extend([mix, solid, vapour])
        units.extend([pyro, sep])
        terminals.append(vapour)
        warnings.extend(f"Pyrolyzer: {w}" for w in r.warnings)
        return solid

    if inp.route == "A":
        feed, dry = _feed_stream(char, hv, inp.feed_rate_kg_h, inp.feed_rate_basis, "S1", "R-301")
        streams.append(feed)
        boundary_in.append(feed)
        gasify(feed, dry, "R-301", "S2")
    elif inp.route == "B":
        feed, _ = _feed_stream(char, hv, inp.feed_rate_kg_h, inp.feed_rate_basis, "S1", "R-201")
        streams.append(feed)
        boundary_in.append(feed)
        solid = pyrolyse(feed, inp.feed_rate_kg_h, "Char collection", inp.products)
        terminals.append(solid)
    elif inp.route == "C":
        cp = inp.char
        products = replace(inp.products, char_hhv_mj_kg=cp.hhv_mj_kg)
        feed, _ = _feed_stream(char, hv, inp.feed_rate_kg_h, inp.feed_rate_basis, "S1", "R-201")
        streams.append(feed)
        boundary_in.append(feed)
        solid = pyrolyse(feed, inp.feed_rate_kg_h, "C-205", products)
        g_feed, g_energy, g_el = _char_fuel(cp, char, hv, solid)
        dry = solid.mass_kg_h
        cold_e = dry * g_energy.hhv_p_db / 3.6  # solids at 25 °C: chemical energy only
        cooled = Stream(
            "S6",
            "Char to gasifier (25 °C)",
            "solid",
            "C-205",
            "R-301",
            dry,
            25.0,
            dict(solid.components_kg_h),
            g_el,
            cold_e,
        )
        solid.elements_kg_h = dict(g_el)
        heat_cool = cooled.energy_kw - solid.energy_kw if solid.energy_kw is not None else None
        units.append(
            UnitResult(
                "C-205",
                "Char transfer (cools to 25 °C)",
                "flowsheet.transfer.cooling",
                [solid.id],
                [cooled.id],
                heat_cool,
                _rel(solid.mass_kg_h - cooled.mass_kg_h, solid.mass_kg_h),
                0.0,
                None,
                0.0 if heat_cool is not None else None,
                "heat removed = sensible heat of the solids"
                if heat_cool is not None
                else "not checkable: solid heat capacity missing",
            )
        )
        streams.append(cooled)
        agent, syngas, residue, unit, r = _gasifier(
            "R-301",
            cooled,
            g_feed,
            g_energy,
            dry,
            inp.gasifier,
            ("S7", "S8", "S9"),
            ("Product gas", "Solid residue"),
        )
        streams.extend([agent, syngas, residue])
        units.append(unit)
        boundary_in.append(agent)
        terminals.extend([syngas, residue])
        warnings.extend(f"Gasifier: {w}" for w in r.warnings)
        warnings.append("Char composition and HHV are the measured values entered for route C (D-FS-1).")
    else:  # D
        f = inp.split_to_gasifier
        feed, dry = _feed_stream(char, hv, inp.feed_rate_kg_h, inp.feed_rate_basis, "S1", "M-102")
        streams.append(feed)
        boundary_in.append(feed)

        def part(frac: float, sid: str, target: str) -> Stream:
            return Stream(
                sid,
                f"Feed to {target}",
                "solid",
                "M-102",
                target,
                feed.mass_kg_h * frac,
                25.0,
                {k2: v * frac for k2, v in feed.components_kg_h.items()},
                {k2: v * frac for k2, v in feed.elements_kg_h.items()} if feed.elements_kg_h else None,
                feed.energy_kw * frac if feed.energy_kw is not None else None,
                None,
                feed.provenance,
            )

        to_gas, to_pyro = part(f, "S1a", "R-301"), part(1 - f, "S1b", "R-201")
        streams.extend([to_gas, to_pyro])
        units.append(
            UnitResult(
                "M-102",
                "Feed splitter",
                "flowsheet.splitter",
                [feed.id],
                [to_gas.id, to_pyro.id],
                0.0,
                _rel(feed.mass_kg_h - to_gas.mass_kg_h - to_pyro.mass_kg_h, feed.mass_kg_h),
                0.0,
                None,
                0.0,
                "splitting conserves every component",
                {"fraction_to_gasifier": f},
            )
        )
        gasify(to_gas, dry * f, "R-301", "S2")
        solid = pyrolyse(to_pyro, inp.feed_rate_kg_h * (1 - f), "Char collection", inp.products)
        terminals.append(solid)

    # ---- Flowsheet balances -------------------------------------------------------------------------------------
    mass_in = sum(s.mass_kg_h for s in boundary_in)
    closures = sum(float(u.summary.get("analysis_closure_kg_h") or 0.0) for u in units)
    mass_out = sum(s.mass_kg_h for s in terminals)
    mass_res = _rel(mass_in - mass_out - closures, mass_in)
    if abs(closures) > MASS_TOL * mass_in:
        warnings.append(
            f"The entered analysis does not close exactly to 100 wt%: {closures:+.4f} kg/h of feed mass carries no "
            "element in the gasifier model (reported as analysis closure, not hidden)."
        )
    heats = [u.heat_kw for u in units]
    e_streams = boundary_in + terminals
    energy_missing = sorted(
        {f"{s.name}: {s.energy_note or 'energy unknown'}" for s in e_streams if s.energy_kw is None}
        | {f"{u.name}: heat duty unknown" for u in units if u.heat_kw is None}
    )
    e_in = e_out = heat_total = e_res = None
    if not energy_missing:
        e_in = sum(s.energy_kw for s in boundary_in)
        e_out = sum(s.energy_kw for s in terminals)
        heat_total = sum(heats)
        feed_e = boundary_in[0].energy_kw
        e_res = _rel(e_in + heat_total - e_out, feed_e)

    unit_ok = (
        all(u.mass_residual <= MASS_TOL for u in units)
        and all(u.element_residual is None or u.element_residual <= MASS_TOL for u in units)
        and all(u.energy_residual is None or u.energy_residual <= ENERGY_TOL for u in units)
    )
    checks_passed = unit_ok and mass_res <= MASS_TOL and (e_res is None or e_res <= ENERGY_TOL)
    if not checks_passed:
        warnings.append("A closure check failed: results are shown for inspection but flagged as not balanced.")

    # ---- Sankey diagrams --------------------------------------------------------------------------------------------
    names = {u.id: u.name for u in units}

    def node(x: str) -> str:
        return names.get(x, x)

    sankey_mass = {
        "nodes": sorted({node(s.source) for s in streams} | {node(s.target) for s in streams}),
        "links": [
            {"source": node(s.source), "target": node(s.target), "value": s.mass_kg_h, "stream": s.id}
            for s in streams
            if s.mass_kg_h > 0
        ],
    }
    sankey_energy = None
    if not energy_missing:
        links = [
            {"source": node(s.source), "target": node(s.target), "value": s.energy_kw, "stream": s.id}
            for s in streams
            if s.energy_kw and s.energy_kw > 0
        ]
        for u in units:
            if u.heat_kw and u.heat_kw > 0:
                links.append({"source": "External heat", "target": u.name, "value": u.heat_kw, "stream": "heat"})
            elif u.heat_kw and u.heat_kw < 0:
                links.append({"source": u.name, "target": "Heat removed", "value": -u.heat_kw, "stream": "heat"})
        sankey_energy = {"nodes": sorted({x["source"] for x in links} | {x["target"] for x in links}), "links": links}

    assumptions = [
        "Sequential solution of an acyclic template route (D-FS-3, D-FS-4); every unit uses its verified model "
        "unchanged.",
        "Stream energy: gross chemical energy (HHV, 25 °C, liquid water) plus sensible and latent heat.",
        "Ideal separator: char, ash and unconverted feed to the solid outlet; gas, tar and water vapour to the vapour "
        "outlet (D-FS-5).",
        "Product compositions of pyrolysis are not modelled (D-PY-1): pyrolysis element balances are not checkable.",
    ]
    if inp.route == "C":
        assumptions.append(
            "Char cools to 25 °C before the gasifier (the gasifier model takes its feed at 25 °C); "
            "the sensible heat removed is reported on the transfer unit."
        )
    return FlowsheetResult(
        inp.route,
        ROUTES[inp.route],
        streams,
        units,
        mass_in,
        mass_out,
        mass_res,
        e_in,
        e_out,
        heat_total,
        e_res,
        energy_missing,
        sankey_mass,
        sankey_energy,
        checks_passed,
        warnings,
        assumptions,
    )


__all__ = [
    "CharProperties",
    "FlowsheetInput",
    "FlowsheetResult",
    "PyrolysisError",
    "ROUTES",
    "Stream",
    "UnitResult",
    "run",
]
