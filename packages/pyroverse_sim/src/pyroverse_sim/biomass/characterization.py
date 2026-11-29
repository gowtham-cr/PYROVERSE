"""Definitional biomass characterization calculations.

Scope (no empirical parameters):
  * Proximate analysis on as-received (ar), dry (db) and dry ash-free (daf)
    bases, using the basis-conversion relations of ASTM D3180.
  * Fixed carbon and oxygen by difference, when not reported.
  * Ultimate analysis on db and daf bases.
  * Molar atomic ratios (H/C, O/C, N/C, S/C) and the empirical formula
    CH_x O_y N_z S_w, from IUPAC standard atomic weights.

Conventions:
  * All compositions in wt% (mass percent).
  * Ultimate analysis on db/daf excludes moisture, so H and O contain no
    moisture hydrogen or oxygen. Ultimate analysis on an as-received basis
    is not produced, because it needs a convention for moisture H and O
    that the user has not chosen.
  * Values the user entered keep provenance USER_INPUT on the basis they
    were entered on; every derived value is ENGINEERING_CALCULATION.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Literal

from pyroverse_sim.core.quantity import Provenance, Quantity

ProximateBasis = Literal["ar", "db"]
UltimateBasis = Literal["db", "daf"]

#: IUPAC conventional standard atomic weights (g/mol).
ATOMIC_WEIGHTS = {"C": 12.011, "H": 1.008, "N": 14.007, "O": 15.999, "S": 32.06}

METHOD_REFERENCES = {
    "astm_d3180": "ASTM D3180, Standard Practice for Calculating Coal and Coke Analyses "
    "from As-Determined to Different Bases (basis-conversion relations).",
    "iupac_atomic_weights": "IUPAC Commission on Isotopic Abundances and Atomic Weights, "
    "conventional standard atomic weights: C 12.011, H 1.008, N 14.007, O 15.999, S 32.06.",
}

MODEL_ID = "biomass.characterization.definitional"
MODEL_VERSION = "1.0.0"

PCT = "wt%"


class CharacterizationError(ValueError):
    """Input that cannot be characterized. ``field`` names the offending input."""

    def __init__(self, field_name: str, message: str) -> None:
        super().__init__(f"{field_name}: {message}")
        self.field = field_name
        self.message = message


@dataclass(frozen=True)
class BiomassSample:
    """User-entered composition. ``None`` means "not reported"."""

    name: str
    proximate_basis: ProximateBasis
    volatile_matter: float
    ash: float
    fixed_carbon: float | None = None
    moisture_ar: float | None = None
    ultimate_basis: UltimateBasis | None = None
    carbon: float | None = None
    hydrogen: float | None = None
    nitrogen: float | None = None
    sulfur: float | None = None
    oxygen: float | None = None
    closure_tolerance: float = 0.5
    """Allowed deviation (wt%) of a reported analysis from 100 %. A data-quality
    setting chosen by the user, not a scientific constant."""


@dataclass(frozen=True)
class ClosureCheck:
    name: str
    total: float
    tolerance: float
    passed: bool


@dataclass
class CharacterizationResult:
    proximate: dict[str, dict[str, Quantity]]
    ultimate: dict[str, dict[str, Quantity]]
    atomic_ratios: dict[str, Quantity]
    empirical_formula: str | None
    checks: list[ClosureCheck]
    warnings: list[str] = field(default_factory=list)
    assumptions: list[str] = field(default_factory=list)
    model_id: str = MODEL_ID
    model_version: str = MODEL_VERSION
    references: dict[str, str] = field(default_factory=lambda: dict(METHOD_REFERENCES))


def _check_pct(name: str, value: float | None, *, upper_exclusive: bool = False) -> None:
    if value is None:
        return
    if not isinstance(value, (int, float)) or value != value:
        raise CharacterizationError(name, "must be a number")
    if value < 0:
        raise CharacterizationError(name, "must not be negative")
    if value > 100 or (upper_exclusive and value >= 100):
        raise CharacterizationError(name, "must be below 100 wt%" if upper_exclusive else "must not exceed 100 wt%")


def _q(value: float, prov: Provenance, basis: str, source: str = "astm_d3180", note: str | None = None) -> Quantity:
    assumptions = (note,) if note else ()
    src = None if prov is Provenance.USER_INPUT else source
    return Quantity(round(value, 10), PCT, prov, basis=basis, source=src, assumptions=assumptions)


def characterize(s: BiomassSample) -> CharacterizationResult:
    """Validate a sample and express it on every supported basis."""
    for name in ("volatile_matter", "ash", "fixed_carbon", "carbon", "hydrogen", "nitrogen", "sulfur", "oxygen"):
        _check_pct(name, getattr(s, name))
    _check_pct("moisture_ar", s.moisture_ar, upper_exclusive=True)
    if not (0 < s.closure_tolerance <= 5):
        raise CharacterizationError("closure_tolerance", "must be greater than 0 and at most 5 wt%")
    if s.proximate_basis not in ("ar", "db"):
        raise CharacterizationError("proximate_basis", "must be 'ar' or 'db'")

    warnings: list[str] = []
    assumptions = [
        "Compositions are mass percentages (wt%).",
        "Ultimate analysis on dry and dry ash-free bases excludes moisture hydrogen and oxygen.",
    ]
    checks: list[ClosureCheck] = []
    tol = s.closure_tolerance
    E, U = Provenance.ENGINEERING_CALCULATION, Provenance.USER_INPUT
    M = s.moisture_ar

    # ---- Proximate analysis on the entered basis ------------------------------
    if s.proximate_basis == "ar":
        if M is None:
            raise CharacterizationError("moisture_ar", "is required when the proximate analysis is as-received")
        base_total = M + s.volatile_matter + s.ash
    else:
        base_total = s.volatile_matter + s.ash

    fc_by_difference = s.fixed_carbon is None
    if fc_by_difference:
        fc = 100.0 - base_total
        if fc < 0:
            raise CharacterizationError(
                "fixed_carbon", f"by difference would be negative ({fc:.3f} wt%): the entered components exceed 100 wt%"
            )
        assumptions.append("Fixed carbon calculated by difference.")
    else:
        fc = float(s.fixed_carbon)  # type: ignore[arg-type]
        total = base_total + fc
        label = "Proximate (as-received) M + VM + FC + Ash"
        if s.proximate_basis == "db":
            label = "Proximate (dry) VM + FC + Ash"
        ok = abs(total - 100.0) <= tol
        checks.append(ClosureCheck(label, round(total, 10), tol, ok))
        if not ok:
            raise CharacterizationError(
                "fixed_carbon", f"proximate analysis sums to {total:.3f} wt%, outside 100 ± {tol} wt%"
            )

    # Normalize to dry basis.
    if s.proximate_basis == "ar":
        assert M is not None
        f_db = 100.0 / (100.0 - M)
        vm_db, fc_db, a_db = s.volatile_matter * f_db, fc * f_db, s.ash * f_db
    else:
        vm_db, fc_db, a_db = s.volatile_matter, fc, s.ash

    if a_db >= 100:
        raise CharacterizationError("ash", "dry-basis ash must be below 100 wt%")
    f_daf = 100.0 / (100.0 - a_db)

    prox: dict[str, dict[str, Quantity]] = {}
    fc_note = "by difference" if fc_by_difference else None

    def src_prov(basis: str) -> Provenance:
        return U if basis == s.proximate_basis else E

    if M is not None:
        f_ar = (100.0 - M) / 100.0
        b = "ar"
        prox[b] = {
            "moisture": _q(M, U, b),
            "volatile_matter": _q(vm_db * f_ar, src_prov(b), b),
            "fixed_carbon": _q(fc_db * f_ar, E if fc_by_difference else src_prov(b), b, note=fc_note),
            "ash": _q(a_db * f_ar, src_prov(b), b),
        }
    else:
        warnings.append("As-received moisture not reported: as-received values are not calculated.")
    prox["db"] = {
        "volatile_matter": _q(vm_db, src_prov("db"), "db"),
        "fixed_carbon": _q(fc_db, E if fc_by_difference else src_prov("db"), "db", note=fc_note),
        "ash": _q(a_db, src_prov("db"), "db"),
    }
    prox["daf"] = {
        "volatile_matter": _q(vm_db * f_daf, E, "daf"),
        "fixed_carbon": _q(fc_db * f_daf, E, "daf", note=fc_note),
    }

    # ---- Ultimate analysis -------------------------------------------------------
    ult: dict[str, dict[str, Quantity]] = {}
    ratios: dict[str, Quantity] = {}
    formula: str | None = None
    elements = {"carbon": s.carbon, "hydrogen": s.hydrogen, "nitrogen": s.nitrogen, "sulfur": s.sulfur}
    any_ultimate = any(v is not None for v in (*elements.values(), s.oxygen))

    if any_ultimate or s.ultimate_basis is not None:
        if s.ultimate_basis not in ("db", "daf"):
            raise CharacterizationError("ultimate_basis", "choose 'db' or 'daf' for the ultimate analysis")
        for req in ("carbon", "hydrogen"):
            if elements[req] is None:
                raise CharacterizationError(req, "is required for an ultimate analysis")
        if s.carbon == 0:
            raise CharacterizationError("carbon", "must be greater than zero")
        if s.nitrogen is None:
            warnings.append("Nitrogen not reported: treated as not determined; oxygen by difference includes it.")
        if s.sulfur is None:
            warnings.append("Sulfur not reported: treated as not determined; oxygen by difference includes it.")

        reported = {k: v for k, v in elements.items() if v is not None}
        ash_on_basis = a_db if s.ultimate_basis == "db" else 0.0
        o_by_difference = s.oxygen is None
        if o_by_difference:
            o = 100.0 - sum(reported.values()) - ash_on_basis
            if o < 0:
                raise CharacterizationError(
                    "oxygen", f"by difference would be negative ({o:.3f} wt%): C + H + N + S exceed the available mass"
                )
            assumptions.append("Oxygen calculated by difference.")
            assumptions.append(
                "Oxygen by difference also contains every element not entered "
                "(for example chlorine, or sulfur/nitrogen if not reported)."
            )
        else:
            o = float(s.oxygen)  # type: ignore[arg-type]
            total = sum(reported.values()) + o + ash_on_basis
            label = "Ultimate (dry) C + H + N + S + O + Ash"
            if s.ultimate_basis == "daf":
                label = "Ultimate (daf) C + H + N + S + O"
            ok = abs(total - 100.0) <= tol
            checks.append(ClosureCheck(label, round(total, 10), tol, ok))
            if not ok:
                raise CharacterizationError(
                    "oxygen", f"ultimate analysis sums to {total:.3f} wt%, outside 100 ± {tol} wt%"
                )

        on_basis = {**reported, "oxygen": o}
        if s.ultimate_basis == "db":
            db_vals = on_basis
        else:
            db_vals = {k: v * (100.0 - a_db) / 100.0 for k, v in on_basis.items()}
        daf_vals = {k: v * f_daf for k, v in db_vals.items()}

        for basis, vals in (("db", db_vals), ("daf", daf_vals)):
            ult[basis] = {}
            for k, v in vals.items():
                by_diff = k == "oxygen" and o_by_difference
                prov = U if (basis == s.ultimate_basis and not by_diff) else E
                ult[basis][k] = _q(v, prov, basis, note="by difference" if by_diff else None)
            if basis == "db":
                ult[basis]["ash"] = _q(a_db, src_prov("db"), "db")

        # Molar ratios on daf basis (any basis gives the same ratio).
        mol = {
            "C": daf_vals["carbon"] / ATOMIC_WEIGHTS["C"],
            "H": daf_vals["hydrogen"] / ATOMIC_WEIGHTS["H"],
            "O": daf_vals["oxygen"] / ATOMIC_WEIGHTS["O"],
        }
        if "nitrogen" in daf_vals:
            mol["N"] = daf_vals["nitrogen"] / ATOMIC_WEIGHTS["N"]
        if "sulfur" in daf_vals:
            mol["S"] = daf_vals["sulfur"] / ATOMIC_WEIGHTS["S"]
        for el in ("H", "O", "N", "S"):
            if el in mol:
                ratios[f"{el}/C"] = Quantity(
                    round(mol[el] / mol["C"], 10), "mol/mol", E, source="iupac_atomic_weights",
                    assumptions=("O by difference",) if el == "O" and o_by_difference else (),
                )
        parts = ["C"] + [f"{el}{mol[el] / mol['C']:.3f}" for el in ("H", "O", "N", "S") if el in mol]
        formula = "".join(parts)

    return CharacterizationResult(
        proximate=prox, ultimate=ult, atomic_ratios=ratios, empirical_formula=formula,
        checks=checks, warnings=warnings, assumptions=assumptions,
    )
