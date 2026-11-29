"""Biomass heating value: measured HHV, optional Channiwala–Parikh estimate, LHV.

Specification: docs/methodology/biomass-heating-value.md (MSD, equations HV-1 … HV-10).

* A measured gross calorific value (HHV) is always preferred and is only
  converted between bases (definitional relations).
* The Channiwala & Parikh (2002) correlation is applied only when the user
  selects it. Its result and everything derived from it carry provenance
  ESTIMATED_CORRELATION; it is never reported as measured.
* The net calorific value (LHV) at constant pressure is derived from the
  first law with CODATA constants: constant-volume → constant-pressure
  correction (HV-5), evaporation of the water formed from hydrogen (HV-6) and
  of the moisture (HV-9).

Conventions: compositions in wt%; H and O on dry / dry ash-free bases exclude
moisture (as in the characterization model); heating values in MJ/kg of fuel
on the stated basis; reference temperature 25 °C.
"""

from __future__ import annotations

import math
from dataclasses import dataclass, field
from typing import Literal

from pyroverse_sim.biomass.characterization import (
    ATOMIC_WEIGHTS,
    METHOD_REFERENCES,
    CharacterizationError,
    CharacterizationResult,
)
from pyroverse_sim.core.quantity import Provenance, Quantity

HHVBasis = Literal["db", "ar", "daf"]
HHVCondition = Literal["constant_volume", "constant_pressure", "not_stated"]
EstimateMethod = Literal["none", "channiwala_parikh_2002"]

UNIT = "MJ/kg"

# ---- Constants (sources: MSD §7.2) ----------------------------------------------
#: Standard enthalpies of formation at 298.15 K, kJ/mol. CODATA Key Values, as listed
#: in the NIST Chemistry WebBook (SRD 69).
DHF_H2O_LIQUID = -285.830
DHF_H2O_GAS = -241.826
#: Molar gas constant, J/(mol K), exact (CODATA, NIST).
GAS_CONSTANT = 8.314462618
#: Reference temperature, K.
T_REF = 298.15

_M_H, _M_O, _M_N = ATOMIC_WEIGHTS["H"], ATOMIC_WEIGHTS["O"], ATOMIC_WEIGHTS["N"]
M_H2O = 2 * _M_H + _M_O  # g/mol
#: Standard enthalpy of vaporization of water at 25 °C, MJ per kg of water.
DH_VAP = (DHF_H2O_GAS - DHF_H2O_LIQUID) / M_H2O
_RT = GAS_CONSTANT * T_REF / 1e6  # MJ/mol
#: MJ/kg per wt% (MSD §7.2).
K_H_VAP = DH_VAP * (M_H2O / (2 * _M_H)) / 100
K_H_V = _RT * 10 / (4 * _M_H)
K_O_V = _RT * 10 / (2 * _M_O)
K_N_V = _RT * 10 / (2 * _M_N)
K_M = DH_VAP / 100

# ---- Channiwala & Parikh (2002) -------------------------------------------------------
#: Coefficients, MJ/kg per wt% (dry basis). Verification: MSD §3.1.
CP_COEFFICIENTS = {
    "carbon": 0.3491,
    "hydrogen": 1.1783,
    "sulfur": 0.1005,
    "oxygen": -0.1034,
    "nitrogen": -0.0151,
    "ash": -0.0211,
}
#: Published validity range of each input, wt% dry basis (original abstract).
CP_RANGES = {
    "carbon": (0.0, 92.25),
    "hydrogen": (0.43, 25.15),
    "oxygen": (0.0, 50.0),
    "nitrogen": (0.0, 5.60),
    "sulfur": (0.0, 94.08),
    "ash": (0.0, 71.4),
}
#: Published HHV range of the correlation, MJ/kg.
CP_HHV_RANGE = (4.745, 55.345)
CP_PUBLISHED_ERROR = (
    "Estimate — Channiwala & Parikh (2002) correlation. Published average absolute error 1.45 %, "
    "bias error 0.00 % (authors' dataset: 225 + 50 fuels of all types). Not a measured value."
)
#: Change of the estimate per wt% of an element counted in oxygen by difference (MSD §6.5).
CP_LUMPED_EFFECT = {
    "sulfur": CP_COEFFICIENTS["oxygen"] - CP_COEFFICIENTS["sulfur"],
    "nitrogen": CP_COEFFICIENTS["oxygen"] - CP_COEFFICIENTS["nitrogen"],
    "chlorine": CP_COEFFICIENTS["oxygen"],
}

MEASURED_MODEL = ("biomass.hhv.measured", "1.0.0")
CP_MODEL = ("biomass.hhv.channiwala_parikh_2002", "1.0.0")
LHV_MODEL = ("biomass.lhv.definitional", "1.0.0")

REFERENCES = {
    "channiwala_parikh_2002": 'S. A. Channiwala and P. P. Parikh, "A unified correlation for estimating HHV of '
    'solid, liquid and gaseous fuels," Fuel 81(8), 1051–1063, 2002. doi:10.1016/S0016-2361(01)00131-4.',
    "codata_nist": "CODATA Key Values for Thermodynamics (Cox, Wagman, Medvedev) via NIST Chemistry WebBook, "
    "SRD 69: ΔfH°(H2O,l) = −285.830, ΔfH°(H2O,g) = −241.826 kJ/mol; R = 8.314462618 J/(mol K) (exact).",
    "astm_d3180": METHOD_REFERENCES["astm_d3180"],  # same text as the characterization model
    "msd_heating_value": "PYROVERSE MSD docs/methodology/biomass-heating-value.md (equations HV-1 … HV-10).",
}


@dataclass(frozen=True)
class HeatingValueInput:
    """What the user entered for the heating value. ``None`` means not reported."""

    hhv_measured: float | None = None
    """Measured gross calorific value, MJ/kg on ``hhv_basis``."""
    hhv_basis: HHVBasis = "db"
    hhv_condition: HHVCondition = "not_stated"
    estimate_method: EstimateMethod = "none"


@dataclass
class HeatingValueResult:
    method: Literal["measured", "channiwala_parikh_2002"] | None
    """Origin of the HHV used for every value below (None: no heating value)."""
    hhv_constant_volume: dict[str, Quantity] = field(default_factory=dict)
    hhv_constant_pressure: dict[str, Quantity] = field(default_factory=dict)
    lhv_constant_pressure: dict[str, Quantity] = field(default_factory=dict)
    estimate_comparison: Quantity | None = None
    """Correlation estimate (dry basis) shown next to a measured value; never used downstream."""
    published_error: str | None = None
    models: dict[str, str] = field(default_factory=dict)
    warnings: list[str] = field(default_factory=list)
    notes: list[str] = field(default_factory=list)
    assumptions: list[str] = field(default_factory=list)
    references: dict[str, str] = field(default_factory=dict)


# ---- Pure equations (MJ/kg; compositions wt%) --------------------------------------------


def channiwala_parikh(
    carbon: float, hydrogen: float, sulfur: float, oxygen: float, nitrogen: float, ash: float
) -> float:
    """HV-3: estimated gross calorific value, MJ/kg dry basis (inputs wt% dry basis)."""
    c = CP_COEFFICIENTS
    return (
        c["carbon"] * carbon
        + c["hydrogen"] * hydrogen
        + c["sulfur"] * sulfur
        + c["oxygen"] * oxygen
        + c["nitrogen"] * nitrogen
        + c["ash"] * ash
    )


def volume_to_pressure_correction(hydrogen: float, oxygen: float, nitrogen: float) -> float:
    """HV-5 correction q_p,gr − q_V,gr (MJ/kg) for the composition on the same basis."""
    return K_H_V * hydrogen - K_O_V * oxygen - K_N_V * nitrogen


def net_from_gross_constant_pressure(hhv_p: float, hydrogen: float) -> float:
    """HV-6: net calorific value from the constant-pressure gross value (same moisture-free basis)."""
    return hhv_p - K_H_VAP * hydrogen


def to_as_received_gross(value_db: float, moisture_ar: float) -> float:
    """HV-8: gross value, dry → as-received."""
    return value_db * (100.0 - moisture_ar) / 100.0


def to_as_received_net(lhv_db: float, moisture_ar: float) -> float:
    """HV-9: net value, dry → as-received (the moisture must also be evaporated)."""
    return lhv_db * (100.0 - moisture_ar) / 100.0 - K_M * moisture_ar


def to_dry_ash_free(value_db: float, ash_db: float) -> float:
    """HV-2 / HV-7: dry → dry ash-free (ash releases no heat)."""
    return value_db * 100.0 / (100.0 - ash_db)


# ---- Model ------------------------------------------------------------------------------------


def _hv(value: float, prov: Provenance, basis: str, source: str | None, *notes: str) -> Quantity:
    return Quantity(round(value, 10), UNIT, prov, basis=basis, source=source, assumptions=tuple(n for n in notes if n))


def heating_value(inp: HeatingValueInput, char: CharacterizationResult) -> HeatingValueResult:
    """Heating values for a characterized sample. Raises CharacterizationError on invalid input."""
    if inp.hhv_basis not in ("db", "ar", "daf"):
        raise CharacterizationError("hhv_basis", "must be 'db', 'ar' or 'daf'")
    if inp.hhv_condition not in ("constant_volume", "constant_pressure", "not_stated"):
        raise CharacterizationError("hhv_condition", "must be 'constant_volume', 'constant_pressure' or 'not_stated'")
    if inp.estimate_method not in ("none", "channiwala_parikh_2002"):
        raise CharacterizationError("hhv_estimate_method", "must be 'none' or 'channiwala_parikh_2002'")
    m = inp.hhv_measured
    if m is not None and (not isinstance(m, (int, float)) or not math.isfinite(m) or not 0 < m < 60):
        raise CharacterizationError("hhv_measured_mj_kg", "must be greater than 0 and less than 60 MJ/kg")

    ash_db = char.proximate["db"]["ash"].value
    moisture = char.proximate["ar"]["moisture"].value if "ar" in char.proximate else None
    ult = char.ultimate.get("db")
    result = HeatingValueResult(method=None, references=dict(REFERENCES))
    warnings, notes, assumptions = result.warnings, result.notes, result.assumptions

    # ---- Measured value, converted to dry basis ------------------------------------------
    measured_db: float | None = None
    if m is not None:
        if inp.hhv_basis == "db":
            measured_db = float(m)
        elif inp.hhv_basis == "ar":
            if moisture is None:
                raise CharacterizationError("moisture_ar", "is needed to convert an as-received HHV to dry basis")
            measured_db = m * 100.0 / (100.0 - moisture)
        else:
            measured_db = m * (100.0 - ash_db) / 100.0

    # ---- Optional correlation estimate (explicit user choice only) --------------------------
    estimate_db: float | None = None
    if inp.estimate_method == "channiwala_parikh_2002":
        if ult is None:
            raise CharacterizationError(
                "carbon", "the Channiwala–Parikh estimate needs an ultimate analysis (carbon and hydrogen)"
            )
        values = {k: ult[k].value for k in ("carbon", "hydrogen", "oxygen") if k in ult}
        values["ash"] = ash_db
        for k in ("nitrogen", "sulfur"):
            if k in ult:
                values[k] = ult[k].value
        for k, v in values.items():
            lo, hi = CP_RANGES[k]
            if not lo <= v <= hi:
                raise CharacterizationError(
                    k,
                    f"{v:.2f} wt% (dry basis) is outside the Channiwala–Parikh published range "
                    f"{lo:g}–{hi:g} wt%; the estimate is not calculated",
                )
        estimate_db = channiwala_parikh(
            values["carbon"],
            values["hydrogen"],
            values.get("sulfur", 0.0),
            values["oxygen"],
            values.get("nitrogen", 0.0),
            values["ash"],
        )
        lo, hi = CP_HHV_RANGE
        if not lo <= estimate_db <= hi:
            raise CharacterizationError(
                "hhv_estimate_method",
                f"the estimate ({estimate_db:.3f} MJ/kg) is outside the correlation's published HHV range "
                f"{lo}–{hi} MJ/kg",
            )
        o_by_difference = "by difference" in ult["oxygen"].assumptions
        for k in ("sulfur", "nitrogen"):
            if k not in ult:
                warnings.append(
                    f"{k.capitalize()} not reported: it is counted in oxygen by difference, which changes the "
                    f"Channiwala–Parikh estimate by {CP_LUMPED_EFFECT[k]:+.4f} MJ/kg per wt% {k}."
                )
        if o_by_difference:
            warnings.append(
                "The correlation has no chlorine term; any chlorine is counted in oxygen by difference "
                f"({CP_LUMPED_EFFECT['chlorine']:+.4f} MJ/kg per wt% Cl)."
            )
        result.published_error = CP_PUBLISHED_ERROR
        result.models[CP_MODEL[0]] = CP_MODEL[1]

    # ---- Which HHV is used ---------------------------------------------------------------
    if measured_db is not None:
        result.method = "measured"
        hhv_db = measured_db
        result.models[MEASURED_MODEL[0]] = MEASURED_MODEL[1]
        if estimate_db is not None:
            result.estimate_comparison = _hv(
                estimate_db,
                Provenance.ESTIMATED_CORRELATION,
                "db",
                "channiwala_parikh_2002",
                "comparison only; not used downstream",
            )
            diff = estimate_db - measured_db
            warnings.append(
                "A measured HHV is available: only the measured value is used downstream. "
                f"Estimate − measured = {diff:+.3f} MJ/kg ({100 * diff / measured_db:+.1f} %)."
            )
    elif estimate_db is not None:
        result.method = "channiwala_parikh_2002"
        hhv_db = estimate_db
    else:
        notes.append("No heating value: enter a measured HHV or select the Channiwala–Parikh estimate.")
        return result

    estimate = result.method == "channiwala_parikh_2002"
    E = Provenance.ESTIMATED_CORRELATION if estimate else Provenance.ENGINEERING_CALCULATION

    def prov_for(basis: str, condition_matches: bool) -> Provenance:
        if not estimate and condition_matches and basis == inp.hhv_basis:
            return Provenance.USER_INPUT
        return E

    basis_src = "channiwala_parikh_2002" if estimate else "astm_d3180"
    measured_at_p = not estimate and inp.hhv_condition == "constant_pressure"
    if estimate:
        assumptions.append(
            "The Channiwala–Parikh estimate is treated as a gross value at constant volume (MSD D-HV-6)."
        )
    elif inp.hhv_condition == "not_stated":
        assumptions.append("Measurement condition not stated: treated as constant volume (bomb calorimeter).")
    assumptions += [
        "Heating values at 25 °C; ash releases no heat; moisture is liquid water at 25 °C.",
        "Hydrogen and oxygen on dry and dry ash-free bases exclude moisture.",
    ]

    def bases(value_db: float, *, net: bool) -> dict[str, float]:
        out = {"db": value_db, "daf": to_dry_ash_free(value_db, ash_db)}
        if moisture is not None:
            out["ar"] = to_as_received_net(value_db, moisture) if net else to_as_received_gross(value_db, moisture)
        return out

    # Gross value at the condition it was measured (or estimated) at.
    entered = result.hhv_constant_pressure if measured_at_p else result.hhv_constant_volume
    for b, v in bases(hhv_db, net=False).items():
        entered[b] = _hv(v, prov_for(b, True), b, None if prov_for(b, True) is Provenance.USER_INPUT else basis_src)
    if moisture is None:
        notes.append("As-received heating values need the moisture content.")

    if ult is None:
        notes.append("Constant-pressure values and the LHV need the hydrogen content (ultimate analysis).")
        return result

    h, o = ult["hydrogen"].value, ult["oxygen"].value
    n = ult["nitrogen"].value if "nitrogen" in ult else 0.0
    corr = volume_to_pressure_correction(h, o, n)
    hhv_v_db, hhv_p_db = (hhv_db - corr, hhv_db) if measured_at_p else (hhv_db, hhv_db + corr)
    other = result.hhv_constant_volume if measured_at_p else result.hhv_constant_pressure
    other_db = hhv_v_db if measured_at_p else hhv_p_db
    for b, v in bases(other_db, net=False).items():
        other[b] = _hv(v, E, b, "codata_nist", "constant-volume ↔ constant-pressure correction (HV-5)")

    lhv_db = net_from_gross_constant_pressure(hhv_p_db, h)
    for b, v in bases(lhv_db, net=True).items():
        result.lhv_constant_pressure[b] = _hv(v, E, b, "codata_nist", "net, constant pressure (HV-6, HV-7, HV-9)")
    if "ar" in result.lhv_constant_pressure and result.lhv_constant_pressure["ar"].value <= 0:
        warnings.append(
            "As-received LHV ≤ 0: at this moisture, evaporating the water absorbs more heat than the fuel releases."
        )
    if "nitrogen" not in ult:
        assumptions.append(
            "Nitrogen not reported: it is inside oxygen by difference for the constant-volume correction."
        )
    result.models[LHV_MODEL[0]] = LHV_MODEL[1]
    return result
