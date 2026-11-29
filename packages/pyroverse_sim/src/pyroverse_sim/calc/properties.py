"""Property methods of the engineering calculation engine (M5).

Specification: docs/methodology/engineering-calculation-engine.md (§3, §4). No new property data: species energies
come from the data the unit models already use (M4: NASA Glenn; M2: GRI-Mech 3.0 sensible enthalpies with CODATA
gross heats of combustion), and the water vapour pressure from IAPWS SR1-86(1992).

Energy basis (D-EC-2): kJ/mol relative to the complete-combustion products at 25 °C (CO2 gas, liquid water, SO2, N2,
O2), i.e. gross chemical energy plus sensible and latent heat.
"""

from __future__ import annotations

import math
from functools import lru_cache
from typing import Literal

from scipy.optimize import brentq

from pyroverse_sim.biomass.characterization import ATOMIC_WEIGHTS, CharacterizationError
from pyroverse_sim.biomass.heating_value import DH_VAP, M_H2O
from pyroverse_sim.gasification import equilibrium as geq
from pyroverse_sim.pyrolysis import thermo as pthermo

Method = Literal["nasa", "gri"]
METHOD_LABEL: dict[str, str] = {
    "nasa": "NASA Glenn polynomials (Cantera nasa_gas.yaml), as in M4",
    "gri": "GRI-Mech 3.0 sensible enthalpies with CODATA heats of combustion, as in M2",
}
#: Gas-phase range of the engine (D-EC-4): 25 °C energy reference to the M4 validity limit.
T_MIN_C, T_MAX_C = 25.0, 1200.0
T_REF_K = 298.15
DHF_SO2 = -296.81  # kJ/mol, CODATA via NIST WebBook (as in M3)
ELEMENTS = ("C", "H", "O", "N", "S", "ash")
#: Atom counts of the gas species the engine knows.
ATOMS: dict[str, dict[str, int]] = {
    "H2": {"H": 2},
    "CO": {"C": 1, "O": 1},
    "CO2": {"C": 1, "O": 2},
    "CH4": {"C": 1, "H": 4},
    "H2O": {"H": 2, "O": 1},
    "N2": {"N": 2},
    "O2": {"O": 2},
    "C2H4": {"C": 2, "H": 4},
    "C2H6": {"C": 2, "H": 6},
    "C3H8": {"C": 3, "H": 8},
}
NASA_SPECIES = ("H2", "CO", "CO2", "CH4", "H2O", "N2", "O2")
GRI_SPECIES = ("H2", "CO", "CO2", "CH4", "H2O", "C2H4", "C2H6", "C3H8")
FUEL_SPECIES = ("H2", "CO", "CH4", "C2H4", "C2H6", "C3H8")


class CalcError(CharacterizationError):
    """An input the engine cannot calculate with; `field` names the input, `message` says why."""


def formula_mass(species: str) -> float:
    """g/mol from the M1 atomic weights (used to split species mass into elements)."""
    return sum(n * ATOMIC_WEIGHTS[e] for e, n in ATOMS[species].items())


def element_fractions(species: str) -> dict[str, float]:
    m = formula_mass(species)
    return {e: n * ATOMIC_WEIGHTS[e] / m for e, n in ATOMS[species].items()}


# ---- Species data ------------------------------------------------------------------------------------------------


@lru_cache(maxsize=1)
def _nasa():
    gas_sp, gr_sp = geq._species()
    return {s.name: s for s in gas_sp}, gr_sp


def _check_t(t_k: float) -> None:
    if not (T_MIN_C + 273.15 - 1e-9 <= t_k <= T_MAX_C + 273.15 + 1e-9):
        raise CalcError(
            "temperature_c", f"{t_k - 273.15:.2f} °C is outside the engine's gas-phase range {T_MIN_C:g}–{T_MAX_C:g} °C"
        )


def molar_mass(species: str, method: Method) -> float:
    """g/mol, from the data set of the method (identical to the M1 atomic weights to rounding)."""
    if method == "nasa":
        return _nasa()[0][species].molecular_weight
    return pthermo.molar_mass(species)


def nasa_enthalpy_kj_mol(species: str, t_k: float) -> float:
    """Absolute NASA Glenn enthalpy (formation enthalpy at 298.15 K + sensible), kJ/mol."""
    return _nasa()[0][species].thermo.h(t_k) / 1e6


def species_energy_kj_mol(species: str, t_k: float, method: Method) -> float:
    """Energy of one mole of gas species at T on the combustion-products basis (D-EC-2)."""
    _check_t(t_k)
    atoms = ATOMS[species]
    c, h = atoms.get("C", 0), atoms.get("H", 0)
    if method == "nasa":
        if species not in NASA_SPECIES:
            raise CalcError("components", f"{species} has no verified NASA-method data in the engine (§4.1)")
        h_co2 = nasa_enthalpy_kj_mol("CO2", T_REF_K)
        h_liq = nasa_enthalpy_kj_mol("H2O", T_REF_K) - geq.DH_VAP_MOLAR
        return nasa_enthalpy_kj_mol(species, t_k) - c * h_co2 - h / 2 * h_liq
    if species not in GRI_SPECIES:
        raise CalcError("components", f"{species} is not in the M2 (GRI) species set")
    if species == "H2O":  # latent heat (CODATA, as M2) + GRI sensible enthalpy
        return DH_VAP * M_H2O + pthermo.sensible_kj_mol("H2O", t_k)
    return pthermo.gross_heat_of_combustion_kj_mol(species) + pthermo.sensible_kj_mol(species, t_k)


def species_chemical_kj_mol(species: str, method: Method) -> float:
    """Gross heat of combustion at 25 °C (the chemical part of the energy), kJ/mol."""
    if species == "H2O":
        return 0.0
    return species_energy_kj_mol(species, T_REF_K, method)


def species_lhv_kj_mol(species: str, method: Method) -> float:
    """Net heat of combustion at 25 °C (product water as vapour), kJ/mol."""
    if species not in FUEL_SPECIES:
        return 0.0
    dh_vap = geq.DH_VAP_MOLAR if method == "nasa" else DH_VAP * M_H2O
    return species_chemical_kj_mol(species, method) - ATOMS[species].get("H", 0) / 2 * dh_vap


def graphite_energy_kj_mol(t_k: float) -> float:
    """Graphite (M4 residue, NASA data) on the combustion-products basis."""
    _check_t(t_k)
    _, gr = _nasa()
    return gr.thermo.h(t_k) / 1e6 - nasa_enthalpy_kj_mol("CO2", T_REF_K)


def graphite_chemical_kj_mol() -> float:
    return graphite_energy_kj_mol(T_REF_K)


SULFUR_ENERGY_KJ_MOL = -DHF_SO2  # S(s) -> SO2(g); no sensible heat (excluded, as in M3)

# ---- Water vapour pressure: IAPWS SR1-86(1992), Eq. (1), valid 273.16-647.096 K -------------------------------------

IAPWS_TC_K = 647.096
IAPWS_PC_PA = 22.064e6
_IAPWS_A = (-7.85951783, 1.84408259, -11.7866497, 22.6807411, -15.9618719, 1.80122502)
IAPWS_T_MIN_K = 273.16
IAPWS_REFERENCE = (
    "IAPWS SR1-86(1992), Revised Supplementary Release on Saturation Properties of Ordinary Water Substance, "
    "Eq. (1) and Table 1 (iapws.org)."
)


def water_vapour_pressure_pa(t_k: float) -> float:
    if not (IAPWS_T_MIN_K <= t_k <= IAPWS_TC_K):
        raise ValueError(f"T = {t_k} K is outside the IAPWS SR1-86 range 273.16-647.096 K")
    tau = 1.0 - t_k / IAPWS_TC_K
    a1, a2, a3, a4, a5, a6 = _IAPWS_A
    s = a1 * tau + a2 * tau**1.5 + a3 * tau**3 + a4 * tau**3.5 + a5 * tau**4 + a6 * tau**7.5
    return IAPWS_PC_PA * math.exp(IAPWS_TC_K / t_k * s)


def dew_point_c(water_partial_pressure_pa: float) -> tuple[float | None, str | None]:
    """Water dew point (°C) for an ideal-gas water partial pressure, or None with the reason."""
    if water_partial_pressure_pa <= 0:
        return None, "no water vapour"
    if water_partial_pressure_pa < water_vapour_pressure_pa(IAPWS_T_MIN_K):
        return None, "below 0.01 °C (outside the IAPWS SR1-86 range)"
    if water_partial_pressure_pa >= IAPWS_PC_PA:
        return None, "water partial pressure at or above the critical pressure"
    t = brentq(
        lambda tk: water_vapour_pressure_pa(tk) - water_partial_pressure_pa,
        IAPWS_T_MIN_K,
        IAPWS_TC_K,
        xtol=1e-10,
        rtol=1e-14,
    )
    return t - 273.15, None


V_NORMAL = geq.V_NORMAL  # m3/mol at 0 °C and 101.325 kPa (the M4 definition)
