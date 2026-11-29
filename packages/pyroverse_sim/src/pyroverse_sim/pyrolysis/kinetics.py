"""Primary pyrolysis kinetics: three parallel first-order reactions wood → gas, tar, char.

Specification: docs/methodology/pyrolysis-unit.md (PY-1 … PY-3). Parameter set K1 is
Thurner, Mann and Beck (1980), read from the original DOE report (Table 2).
"""

from __future__ import annotations

import math
from dataclasses import dataclass

import numpy as np
from scipy.integrate import solve_ivp

R_KJ = 8.314462618e-3  # kJ/(mol K), CODATA exact
PRODUCTS = ("gas", "tar", "char")


class PyrolysisError(ValueError):
    """Input that cannot be simulated. ``field`` names the offending input."""

    def __init__(self, field_name: str, message: str) -> None:
        super().__init__(f"{field_name}: {message}")
        self.field = field_name
        self.message = message


@dataclass(frozen=True)
class Reaction:
    product: str
    a_printed: float
    a_unit_printed: str
    e_kj_mol: float
    e_ci90_kj_mol: float

    @property
    def a_per_s(self) -> float:
        return self.a_printed / 60.0 if self.a_unit_printed == "1/min" else self.a_printed


@dataclass(frozen=True)
class KineticSet:
    id: str
    version: str
    label: str
    reactions: tuple[Reaction, ...]
    citation: str
    location: str
    material: str
    fitted_range_c: tuple[float, float]
    investigated_range_c: tuple[float, float]
    kinetic_control_below_c: float
    kinetic_control_particle_mm: float
    char_fraction_reported: tuple[float, float]
    """Residue fraction at complete conversion reported by the source: (mean, standard deviation)."""

    def rate_constants(self, temperature_k: float) -> dict[str, float]:
        """k_i in 1/s at the given temperature."""
        return {r.product: r.a_per_s * math.exp(-r.e_kj_mol / (R_KJ * temperature_k)) for r in self.reactions}


THURNER_MANN_1980 = KineticSet(
    id="pyrolysis.kinetics.thurner_mann_1980",
    version="1.0.0",
    label="Thurner, Mann & Beck (1980), oak sawdust",
    reactions=(
        Reaction("gas", 8.607e5, "1/min", 88.6, 23.1),
        Reaction("tar", 2.475e8, "1/min", 112.7, 29.8),
        Reaction("char", 4.426e7, "1/min", 106.5, 27.2),
    ),
    citation="F. Thurner, U. Mann and S. R. Beck, Kinetic investigation of wood pyrolysis, Texas Tech University, "
    "report for the U.S. Department of Energy, June 1980. OSTI ID 6809951, https://www.osti.gov/servlets/purl/6809951",
    location="Table 2 (report page 40); frequency factors printed in 1/min",
    material="Missouri oak sawdust, dried at 120 °C, surface-average particle size 0.840 mm, nitrogen, atmospheric",
    fitted_range_c=(325.0, 385.0),
    investigated_range_c=(300.0, 400.0),
    kinetic_control_below_c=450.0,
    kinetic_control_particle_mm=2.0,
    char_fraction_reported=(0.299, 0.028),
)


def isothermal_fractions(kset: KineticSet, temperature_k: float, t_s: float) -> dict[str, float]:
    """PY-3: exact mass fractions (of the initial reactive mass) at constant temperature."""
    k = kset.rate_constants(temperature_k)
    ktot = sum(k.values())
    left = math.exp(-ktot * t_s)
    out = {p: k[p] / ktot * (1.0 - left) for p in PRODUCTS}
    out["wood"] = left
    return out


@dataclass(frozen=True)
class TemperatureProgramme:
    """Linear heating from t0 to tf at a constant rate, then a hold at tf (all in °C, K/min, min)."""

    t0_c: float
    tf_c: float
    heating_rate_k_min: float
    hold_min: float

    def validate(self) -> None:
        if not all(math.isfinite(v) for v in (self.t0_c, self.tf_c, self.heating_rate_k_min, self.hold_min)):
            raise PyrolysisError("t0_c", "temperatures, heating rate and hold time must be numbers")
        if self.t0_c < 0:
            raise PyrolysisError("t0_c", "must be at least 0 °C")
        if self.tf_c <= self.t0_c:
            raise PyrolysisError("tf_c", "must exceed the initial temperature")
        if self.heating_rate_k_min <= 0:
            raise PyrolysisError("heating_rate_k_min", "must be greater than 0 K/min")
        if self.hold_min < 0:
            raise PyrolysisError("hold_min", "must not be negative")

    @property
    def ramp_s(self) -> float:
        return (self.tf_c - self.t0_c) / self.heating_rate_k_min * 60.0

    @property
    def total_s(self) -> float:
        return self.ramp_s + self.hold_min * 60.0

    def temperature_c(self, t_s: float) -> float:
        return self.t0_c + self.heating_rate_k_min / 60.0 * t_s if t_s < self.ramp_s else self.tf_c


@dataclass
class KineticSolution:
    t_s: np.ndarray
    temperature_c: np.ndarray
    fractions: dict[str, np.ndarray]
    """wood, gas, tar, char as fractions of the initial reactive (dry ash-free) mass."""
    conversion_outside_fitted: float
    """Share of the final conversion that happened at temperatures outside the fitted range."""


def integrate(kset: KineticSet, prog: TemperatureProgramme, n_points: int = 201) -> KineticSolution:
    """PY-1/PY-2 along the temperature programme (BDF; the ramp and hold are integrated separately)."""
    prog.validate()
    order = [r.product for r in kset.reactions]

    def rhs(t: float, w: np.ndarray) -> np.ndarray:
        k = kset.rate_constants(prog.temperature_c(t) + 273.15)
        ktot = sum(k.values())
        return np.array([-ktot * w[0], *(k[p] * w[0] for p in order)])

    # Integrate on a fine grid, split at the end of the ramp where dT/dt jumps.
    edges = [0.0, prog.ramp_s] + ([prog.total_s] if prog.hold_min > 0 else [])
    grid_t, grid_w = [np.array([0.0])], [np.array([[1.0, 0.0, 0.0, 0.0]]).T]
    w0 = np.array([1.0, 0.0, 0.0, 0.0])
    for a, b in zip(edges[:-1], edges[1:], strict=True):
        t_eval = np.linspace(a, b, 2001)
        sol = solve_ivp(rhs, (a, b), w0, method="BDF", t_eval=t_eval, rtol=1e-10, atol=1e-13, max_step=(b - a) / 200)
        if not sol.success:  # pragma: no cover - solver failure is reported, not hidden
            raise PyrolysisError("tf_c", f"kinetic integration failed: {sol.message}")
        grid_t.append(sol.t[1:])
        grid_w.append(sol.y[:, 1:])
        w0 = sol.y[:, -1]
    t = np.concatenate(grid_t)
    w = np.concatenate(grid_w, axis=1)

    temps = np.array([prog.temperature_c(x) for x in t])
    conv = 1.0 - w[0]
    lo, hi = kset.fitted_range_c
    mid = 0.5 * (temps[1:] + temps[:-1])
    d_conv = np.diff(conv)
    outside = float(d_conv[(mid < lo) | (mid > hi)].sum())
    total = float(conv[-1])
    share = outside / total if total > 0 else 0.0

    pick = np.unique(np.linspace(0, len(t) - 1, n_points).round().astype(int))
    names = ["wood", *order]
    return KineticSolution(
        t_s=t[pick],
        temperature_c=temps[pick],
        fractions={n: w[i][pick] for i, n in enumerate(names)},
        conversion_outside_fitted=share,
    )
