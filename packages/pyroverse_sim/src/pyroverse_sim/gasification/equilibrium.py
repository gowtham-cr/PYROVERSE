"""0-D thermodynamic-equilibrium gasification (M4 v1).

Specification: docs/methodology/gasification-equilibrium.md. Method fixed by the M0 Cantera
spike (spikes/cantera/README.md): NASA species data bundled with Cantera, graphite with a
constant-volume equation of state, the ``gibbs`` multiphase solver, and a post-check of every
returned state from chemical potentials (the solver's return alone is not trusted).

Equilibrium is the limit a gasifier approaches at long residence time and perfect mixing; it
does not predict tar, and real gasifiers usually produce more CH4 and char than equilibrium.
"""

from __future__ import annotations

import math
from dataclasses import dataclass, field
from functools import lru_cache
from typing import Literal

import numpy as np
from scipy.optimize import brentq

from pyroverse_sim.biomass.characterization import ATOMIC_WEIGHTS, CharacterizationError, CharacterizationResult
from pyroverse_sim.biomass.heating_value import DHF_H2O_GAS, DHF_H2O_LIQUID, HeatingValueResult
from pyroverse_sim.core.quantity import Provenance, Quantity

MODEL_ID = "gasification.equilibrium.gibbs_0d"
MODEL_VERSION = "1.0.0"

GAS_SPECIES = ("H2", "CO", "CO2", "CH4", "H2O", "N2", "O2")
REPORTED = ("H2", "CO", "CO2", "CH4", "H2O", "N2", "O2")
#: Temperatures accepted: inside the range where the NASA data reproduce NIST-JANAF reaction Gibbs
#: energies and enthalpies within 2 kJ/mol (800-1500 K; at 1600 K the CH4 reaction enthalpies deviate
#: by 2.3-2.4 kJ/mol, tests/verification/test_gasification.py).
T_MIN_C, T_MAX_C = 600.0, 1200.0
P_MIN_KPA, P_MAX_KPA = 50.0, 3000.0
#: Dry air approximated as 21 mol% O2 and 79 mol% N2 (argon lumped with N2) - a stated assumption.
AIR_O2 = 0.21
R = 8.314462618  # J/(mol K), exact
V_NORMAL = R * 273.15 / 101325.0  # m3/mol at 0 °C and 101.325 kPa (ideal gas)
DH_VAP_MOLAR = DHF_H2O_GAS - DHF_H2O_LIQUID  # kJ/mol, CODATA
POST_CHECK_TOL_KJ = 1e-6
_M = ATOMIC_WEIGHTS
E = Provenance.ENGINEERING_CALCULATION

REFERENCES = {
    "cantera_nasa": "Cantera 3.2 bundled NASA polynomial data (nasa_gas.yaml; C(gr) from nasa_condensed.yaml with a "
    "constant-volume equation of state, density 2.26 g/cm3), verified against NIST-JANAF in the M0 spike and in "
    "the M4 verification tests (500-1600 K).",
    "janaf": "M. W. Chase, Jr., NIST-JANAF Thermochemical Tables, 4th ed., J. Phys. Chem. Ref. Data, Monograph 9 "
    "(1998), https://janaf.nist.gov/ (verification reference only).",
    "codata_nist": "CODATA Key Values via NIST WebBook: ΔfH°(H2O,l) = −285.830, ΔfH°(H2O,g) = −241.826 kJ/mol.",
    "msd_gasification": "PYROVERSE MSD docs/methodology/gasification-equilibrium.md.",
}

Agent = Literal["air", "oxygen", "steam", "air_steam"]


@dataclass(frozen=True)
class GasifierInput:
    agent: Agent
    temperature_mode: Literal["specified", "adiabatic"] = "specified"
    temperature_c: float | None = None
    equivalence_ratio: float | None = None
    """Oxygen supplied / oxygen for complete combustion of the modelled fuel elements."""
    steam_to_biomass: float | None = None
    """kg steam per kg dry fuel."""
    pressure_kpa: float = 101.325
    agent_temperature_c: float = 25.0
    steam_temperature_c: float = 150.0
    feed_rate_kg_h: float | None = None
    feed_rate_basis: Literal["ar", "db"] = "ar"
    ash_cp_kj_kg_k: float | None = None


@dataclass
class EquilibriumState:
    temperature_k: float
    gas_mol: dict[str, float]
    """mol per kg dry fuel."""
    graphite_mol: float
    element_residual: float
    post_check_kj: float


@dataclass
class GasifierResult:
    temperature_c: Quantity
    composition_wet: dict[str, Quantity]
    composition_dry: dict[str, Quantity]
    composition_dry_n2_free: dict[str, Quantity]
    gas_yield_dry_nm3_per_kg: Quantity
    gas_lhv_mj_nm3: Quantity
    gas_hhv_mj_nm3: Quantity
    carbon_conversion: Quantity
    char_kg_per_kg: Quantity
    cold_gas_efficiency_lhv: Quantity | None
    cold_gas_efficiency_hhv: Quantity | None
    heat_duty_mj_per_kg: Quantity | None
    """Heat to supply (positive) or remove (negative) per kg dry fuel to hold the temperature."""
    heat_duty_kw: Quantity | None
    flows_kg_h: dict[str, Quantity]
    mass_in_kg_per_kg: float
    mass_out_kg_per_kg: float
    mass_residual_kg_per_kg: float
    element_residual: float
    post_check_kj: float
    stoichiometric_o2_mol_per_kg: float
    sweep: dict[str, list[float]]
    gas_mol_per_kg: dict[str, float] = field(default_factory=dict)
    """Equilibrium gas, mol per kg dry fuel (for flowsheet streams)."""
    graphite_mol_per_kg: float = 0.0
    agent_mol_per_kg: dict[str, float] = field(default_factory=dict)
    warnings: list[str] = field(default_factory=list)
    assumptions: list[str] = field(default_factory=list)
    missing: list[str] = field(default_factory=list)
    model_id: str = MODEL_ID
    model_version: str = MODEL_VERSION
    references: dict[str, str] = field(default_factory=lambda: dict(REFERENCES))


# ---- Phases -------------------------------------------------------------------------------------


@lru_cache(maxsize=1)
def _species():
    import cantera as ct  # optional dependency: pyroverse-sim[thermo]

    gas = {s.name: s for s in ct.Species.list_from_file("nasa_gas.yaml")}
    cond = {s.name: s for s in ct.Species.list_from_file("nasa_condensed.yaml")}
    gr = cond["C(gr)"].input_data
    # M0 spike finding 2: condensed NASA species carry no equation of state; without one the
    # graphite chemical potential is wrong by ~16 kJ/mol. Constant-volume EOS, 2.26 g/cm3.
    gr["equation-of-state"] = {"model": "constant-volume", "density": "2.26 g/cm^3"}
    return [gas[s] for s in GAS_SPECIES], ct.Species.from_dict(gr)


def _phases():
    """Fresh phase objects per call (Cantera phases are stateful; requests may run concurrently)."""
    import cantera as ct

    gas_sp, gr_sp = _species()
    gas = ct.Solution(thermo="ideal-gas", species=gas_sp)
    graphite = ct.Solution(thermo="fixed-stoichiometry", species=[gr_sp])
    return gas, graphite


def species_enthalpy_kj_mol(gas, name: str, t_k: float) -> float:
    return gas.species(name).thermo.h(t_k) / 1e6


def heats_of_combustion(gas) -> dict[str, tuple[float, float]]:
    """(HHV, LHV) in kJ/mol at 25 °C for each fuel gas, from the same NASA data as the equilibrium."""
    h = {s: species_enthalpy_kj_mol(gas, s, 298.15) for s in ("H2", "CO", "CO2", "CH4", "H2O")}
    h_liq = h["H2O"] - DH_VAP_MOLAR
    out = {}
    for s, (c, hh) in {"H2": (0, 2), "CO": (1, 0), "CH4": (1, 4)}.items():
        hhv = h[s] - (c * h["CO2"] + hh / 2 * h_liq)
        lhv = h[s] - (c * h["CO2"] + hh / 2 * h["H2O"])
        out[s] = (hhv, lhv)
    return out


# ---- Feed ---------------------------------------------------------------------------------------------


@dataclass
class Feed:
    """Per kg of dry fuel."""

    mol: dict[str, float]  # C, H, O, N
    sulfur_kg: float
    ash_kg: float
    moisture_kg: float
    moisture_known: bool


def feed_from(char: CharacterizationResult) -> Feed:
    ult = char.ultimate.get("db")
    if ult is None:
        raise CharacterizationError(
            "carbon", "equilibrium gasification needs an ultimate analysis (carbon and hydrogen)"
        )
    pct = {k: ult[k].value for k in ("carbon", "hydrogen", "oxygen", "nitrogen", "sulfur") if k in ult}
    mol = {
        "C": 10 * pct["carbon"] / _M["C"],
        "H": 10 * pct["hydrogen"] / _M["H"],
        "O": 10 * pct["oxygen"] / _M["O"],
        "N": 10 * pct.get("nitrogen", 0.0) / _M["N"],
    }
    m = char.proximate["ar"]["moisture"].value if "ar" in char.proximate else None
    return Feed(
        mol=mol,
        sulfur_kg=pct.get("sulfur", 0.0) / 100,
        ash_kg=char.proximate["db"]["ash"].value / 100,
        moisture_kg=(m / (100 - m)) if m is not None else 0.0,
        moisture_known=m is not None,
    )


def stoichiometric_o2(feed: Feed) -> float:
    """mol O2 per kg dry fuel for complete combustion of the modelled elements (C, H; fuel O credited)."""
    return feed.mol["C"] + feed.mol["H"] / 4 - feed.mol["O"] / 2


def agent_moles(feed: Feed, inp: GasifierInput) -> dict[str, float]:
    """O2, N2 and steam supplied, mol per kg dry fuel."""
    o2 = n2 = steam = 0.0
    if inp.agent in ("air", "oxygen", "air_steam"):
        o2 = inp.equivalence_ratio * stoichiometric_o2(feed)
        if inp.agent != "oxygen":
            n2 = o2 * (1 - AIR_O2) / AIR_O2
    if inp.agent in ("steam", "air_steam"):
        steam = inp.steam_to_biomass * 1000 / (2 * _M["H"] + _M["O"])
    return {"O2": o2, "N2": n2, "steam": steam}


def element_totals(feed: Feed, agent: dict[str, float]) -> dict[str, float]:
    w = feed.moisture_kg * 1000 / (2 * _M["H"] + _M["O"]) + agent["steam"]
    return {
        "C": feed.mol["C"],
        "H": feed.mol["H"] + 2 * w,
        "O": feed.mol["O"] + w + 2 * agent["O2"],
        "N": feed.mol["N"] + 2 * agent["N2"],
    }


# ---- Equilibrium -------------------------------------------------------------------------------------


_ELEMENTS = ("C", "H", "O", "N")


def _gas_start(c: float, h: float, o: float, n: float) -> dict[str, float]:
    """A non-negative gas composition (mol) holding exactly the given element amounts.
    Requires c <= o + h/4 (carbon placed as CO, then CH4)."""
    co = min(c, o)
    ch4 = c - co
    h_left = h - 4 * ch4
    o_left = o - co
    h2o = min(o_left, h_left / 2)
    out = {"CO": co, "CH4": ch4, "H2O": h2o, "O2": (o_left - h2o) / 2, "H2": (h_left - 2 * h2o) / 2, "N2": n / 2}
    return {k: max(v, 0.0) for k, v in out.items()}


def _gas_equilibrium(gas, c: float, el: dict[str, float], t_k: float, p_pa: float) -> dict[str, float]:
    """Gas-phase equilibrium (Cantera element-potential solver) with c mol of carbon in the gas."""
    start = _gas_start(c, el["H"], el["O"], el["N"])
    total = sum(start.values())
    gas.TPX = t_k, p_pa, {k: v / total for k, v in start.items() if v > 0}
    n_atoms = sum(v * sum(gas.n_atoms(k, e) for e in _ELEMENTS) for k, v in start.items())
    gas.equilibrate("TP")
    # Moles from atom conservation: total atoms / atoms per mole of the equilibrium mixture.
    atoms_per_mol = sum(
        x * sum(gas.n_atoms(s, e) for e in _ELEMENTS) for s, x in zip(gas.species_names, gas.X, strict=True)
    )
    n_gas = n_atoms / atoms_per_mol
    return {s: float(n_gas * x) for s, x in zip(gas.species_names, gas.X, strict=True)}


def _carbon_potential_gap(gas, graphite) -> float:
    """λ_C − μ_C(gr) in kJ/mol, with λ_C = 2 μ_CO − μ_CO2 (from CO = C + O, CO2 = C + 2O).
    Positive: carbon activity above 1, graphite would form."""
    mu = dict(zip(gas.species_names, gas.chemical_potentials / 1e6, strict=True))
    return 2 * mu["CO"] - mu["CO2"] - float(graphite.chemical_potentials[0] / 1e6)


def equilibrate(phases, el: dict[str, float], t_k: float, p_pa: float) -> EquilibriumState:
    """Gibbs minimum of gas + solid carbon at T, P for the given element amounts (mol per kg dry fuel).

    Step 1: gas-phase equilibrium with all carbon in the gas. If the carbon activity is ≤ 1, no
    solid carbon is stable and this is the answer. Step 2 otherwise: find the amount of solid carbon
    for which the gas in equilibrium with the rest has carbon activity exactly 1 (the stability
    condition of a pure solid phase), by Brent's method on the potential gap. Both steps use only
    gas-phase equilibria, which converge reliably where the multiphase ``gibbs`` solver did not
    (830–995 °C at ER 0.12 in the M4 tests); results agree with it where it converges (tested)."""
    gas, graphite = phases
    graphite.TP = t_k, p_pa
    c_tot = el["C"]
    c_gas_max = el["O"] + el["H"] / 4  # carbon the gas species can hold (as CO and CH4)
    lower = max(0.0, c_tot - c_gas_max * (1 - 1e-9))

    def gap(n_gr: float) -> float:
        _gas_equilibrium(gas, c_tot - n_gr, el, t_k, p_pa)
        return _carbon_potential_gap(gas, graphite)

    n_gr = 0.0
    if lower > 0 or gap(0.0) > 0:
        upper = c_tot * (1 - 1e-12)
        n_gr = brentq(gap, lower, upper, xtol=1e-14 * c_tot, rtol=4 * np.finfo(float).eps, maxiter=500)
    gas_mol = _gas_equilibrium(gas, c_tot - n_gr, el, t_k, p_pa)
    after = {e: sum(n * gas.n_atoms(s, e) for s, n in gas_mol.items()) for e in _ELEMENTS}
    after["C"] += n_gr
    scale = max(abs(v) for v in el.values())
    residual = max(abs(after[e] - el[e]) for e in _ELEMENTS) / scale
    return EquilibriumState(t_k, gas_mol, float(n_gr), float(residual), _post_check(gas, graphite, n_gr))


def equilibrate_multiphase(phases, el: dict[str, float], t_k: float, p_pa: float) -> EquilibriumState:
    """Cantera multiphase ``gibbs`` solver (the M0 spike's method). Kept as an independent cross-check
    of :func:`equilibrate`; it may raise CanteraError near the carbon boundary."""
    import cantera as ct

    gas, graphite = phases
    start = {"H2": el["H"] / 2, "O2": el["O"] / 2, "N2": max(el["N"], 1e-12) / 2}
    n_gas = sum(start.values())
    gas.TPX = t_k, p_pa, {k: v / n_gas for k, v in start.items()}
    graphite.TP = t_k, p_pa
    mix = ct.Mixture([(gas, n_gas / 1000), (graphite, el["C"] / 1000)])  # kmol
    before = np.array([mix.element_moles(e) for e in _ELEMENTS])
    mix.equilibrate("TP", solver="gibbs", max_steps=5000)
    after = np.array([mix.element_moles(e) for e in _ELEMENTS])
    residual = float(np.max(np.abs(after - before)) / np.max(np.abs(before)))
    n_gas_eq = mix.phase_moles(0) * 1000
    n_gr = mix.phase_moles(1) * 1000
    gas_mol = {s: float(n_gas_eq * x) for s, x in zip(gas.species_names, gas.X, strict=True)}
    return EquilibriumState(t_k, gas_mol, float(n_gr), residual, _post_check(gas, graphite, n_gr))


def _post_check(gas, graphite, n_graphite: float) -> float:
    """Worst deviation (kJ/mol) of the state from the equilibrium conditions written with element
    potentials: every gas species' chemical potential must equal Σ a_ke·λ_e, graphite's too when
    present; when graphite is absent, forming it must not be favourable (carbon activity ≤ 1)."""
    names = ["C", "H", "O", "N"]
    a = np.array([[gas.n_atoms(s, e) for e in names] for s in gas.species_names])
    mu = gas.chemical_potentials / 1e6  # kJ/mol
    mu_c = float(graphite.chemical_potentials[0] / 1e6)
    rows, rhs = list(a), list(mu)
    if n_graphite > 1e-12:
        rows.append(np.array([1.0, 0.0, 0.0, 0.0]))
        rhs.append(mu_c)
    lam, *_ = np.linalg.lstsq(np.array(rows), np.array(rhs), rcond=None)
    worst = float(np.max(np.abs(np.array(rows) @ lam - np.array(rhs))))
    if n_graphite <= 1e-12:
        worst = max(worst, max(0.0, lam[0] - mu_c))
    return worst


# ---- Energy balance -------------------------------------------------------------------------------------


def _feed_enthalpy_kj(phases, feed: Feed, agent: dict[str, float], hhv_daf: float, inp: GasifierInput) -> float:
    """Enthalpy entering per kg dry fuel (kJ), reference elements at 25 °C."""
    gas, _ = phases
    h = {s: species_enthalpy_kj_mol(gas, s, 298.15) for s in ("CO2", "H2O")}
    h_liq = h["H2O"] - DH_VAP_MOLAR
    # Formation enthalpy of the organic matter (1 - ash kg per kg dry fuel) from its gross heating value
    # (heating-value MSD HV-11); sulfur is not modelled, so its SO2 term is left out (warned).
    h_org = hhv_daf * 1000 * (1.0 - feed.ash_kg) + feed.mol["C"] * h["CO2"] + feed.mol["H"] / 2 * h_liq
    water = feed.moisture_kg * 1000 / (2 * _M["H"] + _M["O"])
    t_a = inp.agent_temperature_c + 273.15
    t_s = inp.steam_temperature_c + 273.15
    h_agent = agent["O2"] * species_enthalpy_kj_mol(gas, "O2", t_a) + agent["N2"] * species_enthalpy_kj_mol(
        gas, "N2", t_a
    )
    h_steam = agent["steam"] * species_enthalpy_kj_mol(gas, "H2O", t_s)
    return h_org + water * h_liq + h_agent + h_steam


def _products_enthalpy_kj(phases, state: EquilibriumState, feed: Feed, ash_cp: float | None) -> float:
    gas, _ = phases
    t = state.temperature_k
    h = sum(n * species_enthalpy_kj_mol(gas, s, t) for s, n in state.gas_mol.items())
    gr_h = phases[1].species(0).thermo.h(t) / 1e6
    h += state.graphite_mol * gr_h
    if ash_cp is not None:
        h += feed.ash_kg * ash_cp * (t - 298.15)
    return h


@dataclass(frozen=True)
class FuelEnergy:
    """Heating values of the solid fuel, MJ/kg (gross values at constant pressure; net at constant pressure)."""

    hhv_p_daf: float
    hhv_p_db: float
    lhv_p_db: float
    lhv_p_ar: float | None = None
    provenance: Provenance = E


def fuel_energy_from(hv: HeatingValueResult | None) -> FuelEnergy | None:
    """Heating values of a characterized biomass (None when no HHV or no ultimate analysis)."""
    if hv is None:
        return None
    hp, lp = hv.hhv_constant_pressure, hv.lhv_constant_pressure
    if hp.get("daf") is None or hp.get("db") is None or lp.get("db") is None:
        return None
    return FuelEnergy(
        hhv_p_daf=hp["daf"].value,
        hhv_p_db=hp["db"].value,
        lhv_p_db=lp["db"].value,
        lhv_p_ar=lp["ar"].value if "ar" in lp else None,
        provenance=hp["daf"].provenance,
    )


# ---- Model ------------------------------------------------------------------------------------------------


def _validate(inp: GasifierInput) -> None:
    if inp.agent not in ("air", "oxygen", "steam", "air_steam"):
        raise CharacterizationError("agent", "must be 'air', 'oxygen', 'steam' or 'air_steam'")
    if inp.agent != "steam":
        er = inp.equivalence_ratio
        if er is None or not math.isfinite(er) or not 0 < er < 1:
            raise CharacterizationError(
                "equivalence_ratio", "must be greater than 0 and less than 1 (ER ≥ 1 is combustion, not gasification)"
            )
    if inp.agent in ("steam", "air_steam"):
        sb = inp.steam_to_biomass
        if sb is None or not math.isfinite(sb) or not 0 < sb <= 5:
            raise CharacterizationError("steam_to_biomass", "must be greater than 0 and at most 5 kg/kg dry fuel")
        if not 100 < inp.steam_temperature_c <= 1000:
            raise CharacterizationError("steam_temperature_c", "must be above 100 °C (steam) and at most 1000 °C")
    if inp.temperature_mode not in ("specified", "adiabatic"):
        raise CharacterizationError("temperature_mode", "must be 'specified' or 'adiabatic'")
    if inp.temperature_mode == "specified":
        t = inp.temperature_c
        if t is None or not math.isfinite(t) or not T_MIN_C <= t <= T_MAX_C:
            raise CharacterizationError(
                "temperature_c",
                f"must be between {T_MIN_C:g} and {T_MAX_C:g} °C, the range in which the thermodynamic data are "
                "verified against NIST-JANAF",
            )
    if not P_MIN_KPA <= inp.pressure_kpa <= P_MAX_KPA:
        raise CharacterizationError("pressure_kpa", f"must be between {P_MIN_KPA:g} and {P_MAX_KPA:g} kPa")
    if not 0 <= inp.agent_temperature_c <= 1000:
        raise CharacterizationError("agent_temperature_c", "must be between 0 and 1000 °C")
    for name in ("feed_rate_kg_h", "ash_cp_kj_kg_k"):
        v = getattr(inp, name)
        if v is not None and (not math.isfinite(v) or v <= 0):
            raise CharacterizationError(name, "must be a positive number")
    if inp.feed_rate_basis not in ("ar", "db"):
        raise CharacterizationError("feed_rate_basis", "must be 'ar' or 'db'")


def _q(value: float, unit: str, prov: Provenance = E, basis: str | None = None, *notes: str) -> Quantity:
    return Quantity(round(value, 10), unit, prov, basis=basis, source=MODEL_ID, assumptions=tuple(notes))


def simulate(char: CharacterizationResult, hv: HeatingValueResult | None, inp: GasifierInput) -> GasifierResult:
    """Equilibrium gasification of a characterized biomass. Raises CharacterizationError on invalid input."""
    _validate(inp)
    return simulate_fuel(feed_from(char), fuel_energy_from(hv), inp)


def simulate_fuel(feed: Feed, energy: FuelEnergy | None, inp: GasifierInput) -> GasifierResult:
    """Equilibrium gasification of any solid fuel given per kg dry fuel (biomass, char, or a mixture)."""
    _validate(inp)
    agent = agent_moles(feed, inp)
    el = element_totals(feed, agent)
    phases = _phases()
    p_pa = inp.pressure_kpa * 1000
    warnings: list[str] = []
    missing: list[str] = []

    hhv_daf = energy.hhv_p_daf if energy is not None else None
    hv_prov = (
        Provenance.ESTIMATED_CORRELATION
        if energy is not None and energy.provenance is Provenance.ESTIMATED_CORRELATION
        else E
    )
    if energy is None:
        missing.append("feed HHV (measured, or the opt-in estimate) for the energy balance and cold gas efficiency")
    elif hv_prov is Provenance.ESTIMATED_CORRELATION:
        warnings.append(
            "The feed HHV is a correlation estimate: the energy balance and cold gas efficiency are estimates."
        )

    h_in = _feed_enthalpy_kj(phases, feed, agent, hhv_daf, inp) if hhv_daf is not None else None

    def duty(t_k: float) -> tuple[float, EquilibriumState]:
        s = equilibrate(phases, el, t_k, p_pa)
        return _products_enthalpy_kj(phases, s, feed, inp.ash_cp_kj_kg_k) - h_in, s

    t_lo, t_hi = T_MIN_C + 273.15, T_MAX_C + 273.15
    if inp.temperature_mode == "adiabatic":
        if h_in is None:
            raise CharacterizationError(
                "temperature_mode", "the adiabatic temperature needs the feed HHV (biomass run)"
            )
        q_lo, q_hi = duty(t_lo)[0], duty(t_hi)[0]
        if q_lo > 0:
            raise CharacterizationError(
                "temperature_mode",
                f"no adiabatic solution at or above {T_MIN_C:g} °C: even at {T_MIN_C:g} °C the products need "
                f"{q_lo / 1000:.2f} MJ per kg dry fuel more than the feed brings (add oxidant or heat)",
            )
        if q_hi < 0:
            raise CharacterizationError(
                "temperature_mode",
                f"the adiabatic temperature is above {T_MAX_C:g} °C, outside the verified range (reduce the oxidant)",
            )
        t_k = brentq(lambda t: duty(t)[0], t_lo, t_hi, xtol=1e-6)
    else:
        t_k = inp.temperature_c + 273.15

    state = equilibrate(phases, el, t_k, p_pa)
    if state.post_check_kj > POST_CHECK_TOL_KJ or state.element_residual > 1e-9:
        raise CharacterizationError(
            "temperature_c",
            f"equilibrium state rejected by the post-check (worst {state.post_check_kj:.2e} kJ/mol, element residual "
            f"{state.element_residual:.1e}); no result is reported",
        )

    # ---- Gas properties ----------------------------------------------------------------------------
    n = state.gas_mol
    n_wet = sum(n.values())
    n_dry = n_wet - n["H2O"]
    n_dry_n2free = n_dry - n["N2"]
    comp_wet = {s: _q(n[s] / n_wet, "mol/mol", basis="wet") for s in REPORTED}
    comp_dry = {s: _q(n[s] / n_dry, "mol/mol", basis="dry") for s in REPORTED if s != "H2O"}
    comp_dnf = {s: _q(n[s] / n_dry_n2free, "mol/mol", basis="dry_N2_free") for s in REPORTED if s not in ("H2O", "N2")}
    hc = heats_of_combustion(phases[0])
    lhv_gas = sum(n[s] * hc[s][1] for s in hc) / 1000  # MJ per kg dry fuel
    hhv_gas = sum(n[s] * hc[s][0] for s in hc) / 1000
    v_dry = n_dry * V_NORMAL
    carbon_conv = 1 - state.graphite_mol / feed.mol["C"]
    if state.graphite_mol > 1e-9:
        warnings.append(
            f"Solid carbon remains at equilibrium ({100 * (1 - carbon_conv):.1f} % of the feed carbon): the conditions "
            "are on the carbon-rich side of the carbon boundary."
        )

    # ---- Efficiencies ------------------------------------------------------------------------------------
    cge_lhv = cge_hhv = None
    if energy is not None:
        lhv_db, hhv_db = energy.lhv_p_db, energy.hhv_p_db
        if feed.moisture_known and energy.lhv_p_ar is not None:
            fuel_lhv = energy.lhv_p_ar * (1 + feed.moisture_kg)  # per kg dry fuel
            basis_note = "fuel LHV as-received"
        else:
            fuel_lhv = lhv_db
            basis_note = "fuel LHV dry (moisture not reported)"
        cge_lhv = _q(lhv_gas / fuel_lhv, "1", hv_prov, None, f"dry gas LHV / {basis_note}, per kg dry fuel")
        cge_hhv = _q(hhv_gas / hhv_db, "1", hv_prov, None, "dry gas HHV / fuel HHV, per kg dry fuel")
        if cge_lhv.value > 1:
            warnings.append(
                "Cold gas efficiency above 1: the gas carries chemical energy supplied as external heat "
                "(endothermic, allothermal operation); the efficiency counts only the fuel's energy as input."
            )
    else:
        missing.append("fuel LHV/HHV for the cold gas efficiency")

    # ---- Energy balance ----------------------------------------------------------------------------------
    q_mj = q_kw = None
    if h_in is not None:
        q = _products_enthalpy_kj(phases, state, feed, inp.ash_cp_kj_kg_k) - h_in
        q_mj = _q(q / 1000, "MJ/kg dry fuel", hv_prov, None, "positive: heat to supply; negative: heat to remove")
        if feed.ash_kg > 0 and inp.ash_cp_kj_kg_k is None:
            per_cp = feed.ash_kg * (t_k - 298.15) / 1000
            warnings.append(
                f"Ash sensible heat is not included (no ash heat capacity entered): each 1 kJ/(kg K) of ash heat "
                f"capacity would add {per_cp:.3f} MJ per kg dry fuel to the heat duty."
            )

    # ---- Mass balance and flows ----------------------------------------------------------------------------
    mw = {s: phases[0].molecular_weights[phases[0].species_index(s)] / 1000 for s in GAS_SPECIES}  # kg/mol
    m_gas = sum(n[s] * mw[s] for s in GAS_SPECIES)
    m_char = state.graphite_mol * _M["C"] / 1000
    m_agent = agent["O2"] * mw["O2"] + agent["N2"] * mw["N2"] + agent["steam"] * mw["H2O"]
    m_elements = sum(feed.mol[e] * _M[e] / 1000 for e in feed.mol)
    mass_in = m_elements + feed.sulfur_kg + feed.ash_kg + feed.moisture_kg + m_agent
    mass_out = m_gas + m_char + feed.ash_kg + feed.sulfur_kg
    residual = mass_in - mass_out
    if abs(m_elements + feed.sulfur_kg + feed.ash_kg - 1.0) > 1e-6:
        warnings.append(
            f"The entered analysis closes to {100 * (m_elements + feed.sulfur_kg + feed.ash_kg):.2f} wt% (dry): "
            "balances use the analysis as entered."
        )

    flows: dict[str, Quantity] = {}
    if inp.feed_rate_kg_h is not None:
        if inp.feed_rate_basis == "ar":
            if not feed.moisture_known:
                raise CharacterizationError("feed_rate_basis", "an as-received feed rate needs the feed moisture")
            dry_rate = inp.feed_rate_kg_h / (1 + feed.moisture_kg)
        else:
            dry_rate = inp.feed_rate_kg_h
        flows = {
            "dry_gas_nm3_h": _q(dry_rate * v_dry, "Nm3/h"),
            "wet_gas_kg_h": _q(dry_rate * m_gas, "kg/h"),
            "char_kg_h": _q(dry_rate * m_char, "kg/h"),
            "ash_kg_h": _q(dry_rate * feed.ash_kg, "kg/h"),
            "air_or_oxygen_kg_h": _q(dry_rate * (agent["O2"] * mw["O2"] + agent["N2"] * mw["N2"]), "kg/h"),
            "steam_kg_h": _q(dry_rate * agent["steam"] * mw["H2O"], "kg/h"),
        }
        if q_mj is not None:
            q_kw = _q(q_mj.value * dry_rate * 1000 / 3600, "kW", hv_prov)

    # ---- Temperature sweep for the chart (same feed and agent) ---------------------------------------------------
    sweep: dict[str, list[float]] = {
        "temperature_c": [],
        "H2": [],
        "CO": [],
        "CO2": [],
        "CH4": [],
        "carbon_conversion": [],
    }
    for tc in np.arange(T_MIN_C, T_MAX_C + 0.1, 25.0):
        s = equilibrate(phases, el, tc + 273.15, p_pa)
        dry = sum(s.gas_mol.values()) - s.gas_mol["H2O"]
        sweep["temperature_c"].append(float(tc))
        for sp in ("H2", "CO", "CO2", "CH4"):
            sweep[sp].append(s.gas_mol[sp] / dry)
        sweep["carbon_conversion"].append(1 - s.graphite_mol / feed.mol["C"])

    if not feed.moisture_known:
        warnings.append("Feed moisture not reported: the feed is treated as dry.")
    if feed.sulfur_kg > 0:
        warnings.append(
            f"Sulfur ({100 * feed.sulfur_kg:.2f} wt% db) is not modelled (no sulfur species); it is carried as an "
            "inert stream. Its oxidation heat is inside the HHV, which can shift the heat duty by up to "
            f"{feed.sulfur_kg * 296.81 / 32.06:.3f} MJ per kg dry fuel."
        )
    if inp.pressure_kpa > 1000:
        warnings.append("Ideal-gas mixture assumed; at elevated pressure non-ideality is not represented.")

    assumptions = [
        "Thermodynamic equilibrium at the stated temperature and pressure (perfect mixing, infinite residence time).",
        "Products limited to H2, CO, CO2, CH4, H2O, N2, O2 and solid carbon; no tar, higher hydrocarbons, NH3, H2S.",
        "Fuel nitrogen leaves as N2; ash is inert; sulfur is not modelled.",
        "Air as 21 mol% O2 / 79 mol% N2 (argon lumped with N2).",
        "Feed enthalpy from its HHV and composition at 25 °C; oxidant at the agent temperature; steam as ideal gas.",
        "Gas yield at 0 °C and 101.325 kPa (ideal gas); heating values of the dry gas at 25 °C.",
        "Real gasifiers usually deviate from equilibrium (more CH4, tar and char); results are an idealised limit.",
    ]
    if inp.temperature_mode == "adiabatic":
        assumptions.append("Adiabatic: no heat loss; the temperature is where the heat duty is zero.")

    return GasifierResult(
        temperature_c=_q(t_k - 273.15, "°C", hv_prov if inp.temperature_mode == "adiabatic" else Provenance.USER_INPUT),
        composition_wet=comp_wet,
        composition_dry=comp_dry,
        composition_dry_n2_free=comp_dnf,
        gas_yield_dry_nm3_per_kg=_q(v_dry, "Nm3/kg dry fuel"),
        gas_lhv_mj_nm3=_q(lhv_gas / v_dry, "MJ/Nm3", basis="dry"),
        gas_hhv_mj_nm3=_q(hhv_gas / v_dry, "MJ/Nm3", basis="dry"),
        carbon_conversion=_q(carbon_conv, "1"),
        char_kg_per_kg=_q(m_char, "kg/kg dry fuel"),
        cold_gas_efficiency_lhv=cge_lhv,
        cold_gas_efficiency_hhv=cge_hhv,
        heat_duty_mj_per_kg=q_mj,
        heat_duty_kw=q_kw,
        flows_kg_h=flows,
        mass_in_kg_per_kg=mass_in,
        mass_out_kg_per_kg=mass_out,
        mass_residual_kg_per_kg=residual,
        element_residual=state.element_residual,
        post_check_kj=state.post_check_kj,
        stoichiometric_o2_mol_per_kg=stoichiometric_o2(feed),
        sweep=sweep,
        gas_mol_per_kg=dict(state.gas_mol),
        graphite_mol_per_kg=state.graphite_mol,
        agent_mol_per_kg=dict(agent),
        warnings=warnings,
        assumptions=assumptions,
        missing=missing,
    )
