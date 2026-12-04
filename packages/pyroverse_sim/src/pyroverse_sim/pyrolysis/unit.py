"""Pyrolyzer unit: product yields along a temperature programme, mass balance and energy balance.

Specification: docs/methodology/pyrolysis-unit.md. Decisions applied (team approval 2026-11-29):
D-PY-1 product data are user-supplied (no unverified composition correlation); D-PY-2 kinetics
refused above 450 °C and below 300 °C, warned outside the fitted 325–385 °C; D-PY-3 no secondary
tar cracking; D-PY-4 product heat capacities and tar enthalpy are user input; D-PY-6 ideal batch /
continuous operation with every particle following the same temperature programme.

Energy balance (reference 25 °C, CODATA standard state, gross heating values):
  reaction heat at 25 °C  Q_r = Σ m_i·HHV_i(products) − m_converted·HHV_feed           (Hess's law)
  drying                  Q_d = m_water·[Δh_vap + h_vap(T) − h_vap(25 °C)]
  sensible                Q_s = gas (GRI-Mech 3.0) + solid residue (c_p user) + tar (Δh user)
A positive heat is heat the reactor must supply.
"""

from __future__ import annotations

import math
from dataclasses import dataclass, field
from typing import Literal

from pyroverse_sim.biomass.characterization import CharacterizationResult
from pyroverse_sim.biomass.heating_value import DH_VAP, HeatingValueResult
from pyroverse_sim.core.quantity import Provenance, Quantity
from pyroverse_sim.pyrolysis import thermo
from pyroverse_sim.pyrolysis.kinetics import (
    THURNER_MANN_1980,
    KineticSet,
    PyrolysisError,
    TemperatureProgramme,
    integrate,
)

MODEL_ID = "pyrolysis.unit.isothermal_particle"
#: 1.0.1 (2026-12-04): the run states the kinetic set's test material (MSD §7); no numerical change.
MODEL_VERSION = "1.0.1"
E = Provenance.ENGINEERING_CALCULATION
U = Provenance.USER_INPUT

REFERENCES = {
    "thurner_mann_1980": THURNER_MANN_1980.citation,
    "gri30": thermo.SOURCE,
    "codata_nist": "CODATA Key Values via NIST Chemistry WebBook: ΔfH°(CO2,g) = −393.51, ΔfH°(H2O,l) = −285.830, "
    "ΔfH°(H2O,g) = −241.826 kJ/mol.",
    "msd_pyrolysis": "PYROVERSE MSD docs/methodology/pyrolysis-unit.md (PY-1 … PY-4).",
}


@dataclass(frozen=True)
class ProductData:
    """Measured product properties supplied by the user (D-PY-1, D-PY-4). ``None``: not available."""

    gas_composition_mol_pct: dict[str, float] | None = None
    """Dry, N2-free non-condensable gas, mol%."""
    char_hhv_mj_kg: float | None = None
    """Gross heating value of the char, MJ per kg of ash-free char."""
    tar_hhv_mj_kg: float | None = None
    """Gross heating value of the condensate (tar including reaction water), MJ/kg."""
    solid_cp_kj_kg_k: float | None = None
    """Mean heat capacity of the solid residue (char, ash, unconverted feed) between 25 °C and T."""
    tar_enthalpy_rise_mj_kg: float | None = None
    """Enthalpy change of the condensate from liquid at 25 °C to vapour at the reactor temperature."""


@dataclass(frozen=True)
class PyrolyzerInput:
    programme: TemperatureProgramme
    feed_rate_kg_h: float
    feed_rate_basis: Literal["ar", "db"] = "ar"
    pressure_kpa: float = 101.325
    particle_size_mm: float | None = None
    products: ProductData = field(default_factory=ProductData)


@dataclass
class EnergyBalance:
    drying_kw: Quantity | None = None
    reaction_25c_kw: Quantity | None = None
    reaction_25c_mj_per_kg_converted: Quantity | None = None
    sensible_kw: Quantity | None = None
    total_kw: Quantity | None = None
    gas_hhv_mj_kg: Quantity | None = None
    missing: list[str] = field(default_factory=list)


@dataclass
class PyrolyzerResult:
    t_s: list[float]
    temperature_c: list[float]
    fractions: dict[str, list[float]]
    yields_daf: dict[str, Quantity]
    flows_kg_h: dict[str, Quantity]
    mass_balance_residual_kg_h: float
    energy: EnergyBalance
    conversion_outside_fitted: float
    kinetic_set: KineticSet
    warnings: list[str] = field(default_factory=list)
    assumptions: list[str] = field(default_factory=list)
    model_id: str = MODEL_ID
    model_version: str = MODEL_VERSION
    references: dict[str, str] = field(default_factory=lambda: dict(REFERENCES))


def _positive(name: str, v: float | None, *, allow_zero: bool = False) -> None:
    if v is None:
        return
    if not isinstance(v, (int, float)) or not math.isfinite(v) or v < 0 or (v == 0 and not allow_zero):
        raise PyrolysisError(name, "must be a positive number")


def hess_reaction_heat(products: list[tuple[float, float]], converted: float, feed_hhv: float) -> float:
    """Heat absorbed at 25 °C (MJ) when ``converted`` kg of feed (gross heating value ``feed_hhv`` MJ/kg)
    becomes products given as (kg, gross heating value MJ/kg). Exact by Hess's law when the products
    contain exactly the converted feed's elements, because the combustion products then cancel."""
    return sum(m * h for m, h in products) - converted * feed_hhv


def _kw(kg_h: float, mj_kg: float) -> float:
    return kg_h * mj_kg * 1000.0 / 3600.0  # MJ/h -> kW


def simulate(
    char: CharacterizationResult,
    hv: HeatingValueResult | None,
    inp: PyrolyzerInput,
    kset: KineticSet = THURNER_MANN_1980,
) -> PyrolyzerResult:
    """Simulate the pyrolyzer for a characterized feed. Raises PyrolysisError on invalid input."""
    prog = inp.programme
    prog.validate()
    _positive("feed_rate_kg_h", inp.feed_rate_kg_h)
    _positive("pressure_kpa", inp.pressure_kpa)
    _positive("particle_size_mm", inp.particle_size_mm)
    p = inp.products
    for name in ("char_hhv_mj_kg", "tar_hhv_mj_kg", "solid_cp_kj_kg_k"):
        _positive(name, getattr(p, name))
    if p.tar_enthalpy_rise_mj_kg is not None and not math.isfinite(p.tar_enthalpy_rise_mj_kg):
        raise PyrolysisError("tar_enthalpy_rise_mj_kg", "must be a number")

    warnings: list[str] = []
    lo_inv, hi_inv = kset.investigated_range_c
    lo_fit, hi_fit = kset.fitted_range_c
    if prog.tf_c > kset.kinetic_control_below_c:
        raise PyrolysisError(
            "tf_c",
            f"{prog.tf_c:g} °C is above {kset.kinetic_control_below_c:g} °C, the limit below which the kinetic source "
            "established chemical rate control; no verified kinetics are available above it (D-PY-2)",
        )
    if prog.tf_c < lo_inv:
        raise PyrolysisError("tf_c", f"{prog.tf_c:g} °C is below the investigated range {lo_inv:g}–{hi_inv:g} °C")
    if not lo_fit <= prog.tf_c <= hi_fit:
        warnings.append(
            f"Final temperature {prog.tf_c:g} °C is outside the fitted range {lo_fit:g}–{hi_fit:g} °C of the kinetics: "
            "the rates are extrapolated."
        )
    if inp.particle_size_mm is not None and inp.particle_size_mm > kset.kinetic_control_particle_mm:
        warnings.append(
            f"Particle size {inp.particle_size_mm:g} mm exceeds {kset.kinetic_control_particle_mm:g} mm: the source "
            "established kinetic control only for smaller particles; heat transfer may limit the rate."
        )
    if abs(inp.pressure_kpa - 101.325) > 10:
        warnings.append("The kinetics were measured at atmospheric pressure; other pressures are extrapolated.")

    # ---- Feed split -----------------------------------------------------------------------------
    ash_db = char.proximate["db"]["ash"].value
    moisture = char.proximate["ar"]["moisture"].value if "ar" in char.proximate else None
    if inp.feed_rate_basis == "ar":
        if moisture is None:
            raise PyrolysisError(
                "feed_rate_basis",
                "an as-received feed rate needs the feed moisture; enter it or give the rate on dry basis",
            )
        water = inp.feed_rate_kg_h * moisture / 100.0
        dry = inp.feed_rate_kg_h - water
    elif inp.feed_rate_basis == "db":
        water, dry = 0.0, inp.feed_rate_kg_h
        if moisture:
            warnings.append("Feed rate given on dry basis: the feed moisture and its drying heat are not included.")
    else:
        raise PyrolysisError("feed_rate_basis", "must be 'ar' or 'db'")
    ash = dry * ash_db / 100.0
    daf = dry - ash

    # ---- Kinetics -------------------------------------------------------------------------------------
    sol = integrate(kset, prog)
    final = {k: float(v[-1]) for k, v in sol.fractions.items()}
    if sol.conversion_outside_fitted > 0.05:
        warnings.append(
            f"{100 * sol.conversion_outside_fitted:.1f} % of the conversion happened outside the fitted temperature "
            f"range {lo_fit:g}–{hi_fit:g} °C."
        )
    src = kset.id
    yields = {k: Quantity(round(v, 10), "kg/kg daf", E, basis="daf", source=src) for k, v in final.items()}
    flows = {
        "water_vapour": water,
        "gas": daf * final["gas"],
        "tar": daf * final["tar"],
        "char": daf * final["char"],
        "unconverted": daf * final["wood"],
        "ash": ash,
    }
    feed_total = water + dry
    residual = feed_total - sum(flows.values())
    flow_q = {k: Quantity(round(v, 10), "kg/h", E, source=src) for k, v in flows.items()}

    # ---- Energy balance -----------------------------------------------------------------------------
    T = prog.tf_c + 273.15
    en = EnergyBalance()
    hv_prov = E
    if water > 0:
        en.drying_kw = Quantity(
            round(_kw(water, DH_VAP + thermo.water_vapour_sensible_mj_kg(T)), 10),
            "kW",
            E,
            source="gri30",
            assumptions=("moisture evaporated and leaving as vapour at the reactor temperature",),
        )
    else:
        en.drying_kw = Quantity(0.0, "kW", E)

    gas_props = None
    if p.gas_composition_mol_pct:
        gas_props = thermo.mixture_properties(thermo.normalise(p.gas_composition_mol_pct), T)
        en.gas_hhv_mj_kg = Quantity(round(gas_props["hhv_mj_kg"], 10), "MJ/kg", E, source="gri30")

    feed_hhv = None
    if hv is not None and hv.hhv_constant_pressure.get("daf") is not None:
        q = hv.hhv_constant_pressure["daf"]
        feed_hhv = q.value
        if q.provenance is Provenance.ESTIMATED_CORRELATION:
            hv_prov = Provenance.ESTIMATED_CORRELATION
            warnings.append(
                "The feed HHV is a correlation estimate: the reaction heat and total heat demand are estimates."
            )

    missing = en.missing
    if feed_hhv is None:
        missing.append("feed HHV with an ultimate analysis (biomass run)")
    if gas_props is None:
        missing.append("gas composition")
    if p.char_hhv_mj_kg is None:
        missing.append("char HHV")
    if p.tar_hhv_mj_kg is None:
        missing.append("tar HHV")
    converted = daf - flows["unconverted"]
    if not missing:
        q_r = hess_reaction_heat(
            [
                (flows["gas"], gas_props["hhv_mj_kg"]),
                (flows["tar"], p.tar_hhv_mj_kg),
                (flows["char"], p.char_hhv_mj_kg),
            ],
            converted,
            feed_hhv,
        )  # MJ/h
        en.reaction_25c_kw = Quantity(
            round(q_r * 1000 / 3600, 10),
            "kW",
            hv_prov,
            source="msd_pyrolysis",
            assumptions=(
                "Hess's law: products assumed to contain exactly the converted feed's elements (not checked)",
            ),
        )
        if converted > 0:
            en.reaction_25c_mj_per_kg_converted = Quantity(
                round(q_r / converted, 10), "MJ/kg", hv_prov, source="msd_pyrolysis"
            )

    sens_missing = []
    if gas_props is None:
        sens_missing.append("gas composition")
    if p.solid_cp_kj_kg_k is None:
        sens_missing.append("solid residue heat capacity")
    if p.tar_enthalpy_rise_mj_kg is None:
        sens_missing.append("tar enthalpy rise to vapour")
    if not sens_missing:
        solids = flows["char"] + flows["unconverted"] + flows["ash"]
        q_s = (
            flows["gas"] * gas_props["sensible_mj_kg"]
            + solids * p.solid_cp_kj_kg_k * (prog.tf_c - 25.0) / 1000.0
            + flows["tar"] * p.tar_enthalpy_rise_mj_kg
        )
        en.sensible_kw = Quantity(round(q_s * 1000 / 3600, 10), "kW", E, source="msd_pyrolysis")
    missing += [m for m in sens_missing if m not in missing]
    if en.reaction_25c_kw is not None and en.sensible_kw is not None:
        total = en.drying_kw.value + en.reaction_25c_kw.value + en.sensible_kw.value
        en.total_kw = Quantity(round(total, 10), "kW", hv_prov, source="msd_pyrolysis")

    assumptions = [
        "Every particle follows the stated temperature programme (thermally thin, kinetically controlled).",
        f"Kinetic set {kset.id} was measured on {kset.material} ({kset.label}). No feedstock-specific kinetics are "
        "available, so for any other feedstock the conversion rates are extrapolated from that wood (MSD §7).",
        "Kinetics act on the dry ash-free organic mass; ash leaves with the char; moisture evaporates completely.",
        "Primary reactions only: no secondary tar cracking (D-PY-3); kinetic 'tar' is the condensable fraction, "
        "not a measured bio-oil yield.",
        "Continuous operation: product flows are the feed rate times the yields at the end of the programme.",
        "Feed enters at 25 °C; products leave at the final temperature; reference 25 °C.",
    ]
    return PyrolyzerResult(
        t_s=[float(x) for x in sol.t_s],
        temperature_c=[float(x) for x in sol.temperature_c],
        fractions={k: [float(x) for x in v] for k, v in sol.fractions.items()},
        yields_daf=yields,
        flows_kg_h=flow_q,
        mass_balance_residual_kg_h=residual,
        energy=en,
        conversion_outside_fitted=sol.conversion_outside_fitted,
        kinetic_set=kset,
        warnings=warnings,
        assumptions=assumptions,
    )
