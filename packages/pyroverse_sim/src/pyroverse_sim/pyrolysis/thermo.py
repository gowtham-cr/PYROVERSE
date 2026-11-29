"""Gas-phase thermochemistry for the pyrolyzer energy balance.

Ideal-gas enthalpies come from the GRI-Mech 3.0 species data shipped with Cantera
(``gri30.yaml``, NASA 7-coefficient polynomials). Their 298.15 K formation enthalpies
agree with the NIST Chemistry WebBook values within the stated uncertainties (verified
in tests). Gross heats of combustion use the CODATA values for CO2(g) and H2O(l), the same
constants as the heating-value model, so feed and product heating values share one reference.
"""

from __future__ import annotations

from functools import lru_cache

from pyroverse_sim.biomass.heating_value import DHF_H2O_LIQUID
from pyroverse_sim.pyrolysis.kinetics import PyrolysisError

#: Species a user may give for the non-condensable gas, with their (C, H, O) atom counts.
GAS_SPECIES: dict[str, tuple[int, int, int]] = {
    "CO": (1, 0, 1),
    "CO2": (1, 0, 2),
    "CH4": (1, 4, 0),
    "H2": (0, 2, 0),
    "C2H4": (2, 4, 0),
    "C2H6": (2, 6, 0),
    "C3H8": (3, 8, 0),
}
DHF_CO2_GAS = -393.51  # kJ/mol, CODATA via NIST WebBook
T_REF_K = 298.15
SOURCE = "GRI-Mech 3.0 species thermodynamic data (Cantera gri30.yaml, NASA polynomials)"


@lru_cache(maxsize=1)
def _gri30():
    try:
        import cantera as ct  # optional dependency: pyroverse-sim[thermo]
    except ImportError as exc:  # pragma: no cover - environment problem, reported clearly
        raise RuntimeError("Cantera is required for gas thermochemistry (install pyroverse-sim[thermo])") from exc
    return ct.Solution("gri30.yaml")


def _species(name: str):
    g = _gri30()
    return g.species(g.species_index(name))


def molar_mass(name: str) -> float:
    """g/mol."""
    return _species(name).molecular_weight


def enthalpy_kj_mol(name: str, temperature_k: float) -> float:
    """Ideal-gas molar enthalpy (formation enthalpy at 298.15 K + sensible), kJ/mol."""
    return _species(name).thermo.h(temperature_k) / 1e6


def sensible_kj_mol(name: str, temperature_k: float) -> float:
    return enthalpy_kj_mol(name, temperature_k) - enthalpy_kj_mol(name, T_REF_K)


def gross_heat_of_combustion_kj_mol(name: str) -> float:
    """HHV per mole at 25 °C, products CO2(g) and H2O(l); 0 for CO2."""
    if name == "CO2":
        return 0.0  # already fully oxidised (avoids a 0.002 kJ/mol GRI/CODATA rounding residue)
    c, h, _ = GAS_SPECIES[name]
    return enthalpy_kj_mol(name, T_REF_K) - (c * DHF_CO2_GAS + h / 2 * DHF_H2O_LIQUID)


def normalise(composition_mol_pct: dict[str, float], tolerance_pct: float = 1.0) -> dict[str, float]:
    """Validate a dry, N2-free gas composition in mol% and return mole fractions summing to 1."""
    if not composition_mol_pct:
        raise PyrolysisError("gas_composition", "enter at least one species")
    for k, v in composition_mol_pct.items():
        if k not in GAS_SPECIES:
            raise PyrolysisError("gas_composition", f"unknown species '{k}' (allowed: {', '.join(GAS_SPECIES)})")
        if not (v >= 0):
            raise PyrolysisError("gas_composition", f"{k} must not be negative")
    total = sum(composition_mol_pct.values())
    if abs(total - 100.0) > tolerance_pct:
        raise PyrolysisError("gas_composition", f"sums to {total:.2f} mol%, outside 100 ± {tolerance_pct} mol%")
    return {k: v / total for k, v in composition_mol_pct.items() if v > 0}


def mixture_properties(x: dict[str, float], temperature_k: float) -> dict[str, float]:
    """Mean molar mass (g/mol), gross heating value (MJ/kg) and sensible enthalpy 25 °C → T (MJ/kg)."""
    m = sum(xi * molar_mass(s) for s, xi in x.items())
    hhv = sum(xi * gross_heat_of_combustion_kj_mol(s) for s, xi in x.items()) / m  # kJ/g = MJ/kg
    sens = sum(xi * sensible_kj_mol(s, temperature_k) for s, xi in x.items()) / m
    return {"molar_mass": m, "hhv_mj_kg": hhv, "sensible_mj_kg": sens}


def water_vapour_sensible_mj_kg(temperature_k: float) -> float:
    """Ideal-gas sensible enthalpy of water vapour from 25 °C to T, MJ/kg."""
    return sensible_kj_mol("H2O", temperature_k) / molar_mass("H2O")
