"""Stream operations of the engineering calculation engine (M5): mixer and heater/cooler for gas streams.

All inlets are evaluated with the NASA method; an inlet produced with another method (M2 gas) reports the difference
as a named line (D-EC-3). No phase change is modelled: an inlet or outlet below its water dew point is refused
(D-EC-5). Specification: docs/methodology/engineering-calculation-engine.md §6.
"""

from __future__ import annotations

from dataclasses import dataclass

from scipy.optimize import brentq

from pyroverse_sim.calc import streams as st
from pyroverse_sim.calc.balance import ENERGY_TOL, MASS_TOL, Balance, balance
from pyroverse_sim.calc.properties import NASA_SPECIES, T_MAX_C, T_MIN_C, CalcError
from pyroverse_sim.calc.streams import GasProperties, Stream

MAX_INLETS = 6


@dataclass
class MethodDifference:
    stream: str
    method: str
    reported_kw: float
    nasa_kw: float

    @property
    def difference_kw(self) -> float:
        return self.nasa_kw - self.reported_kw


@dataclass
class OperationResult:
    operation: str
    inlets: list[Stream]
    outlet: Stream
    heat_kw: float
    balance: Balance
    gas: GasProperties
    inlet_gas: list[GasProperties]
    method_differences: list[MethodDifference]
    reference_energy_kw: float
    warnings: list[str]

    @property
    def checks_passed(self) -> bool:
        return self.balance.passed()


def _to_nasa(s: Stream, field: str) -> tuple[Stream, MethodDifference | None]:
    flows: dict[str, float] = {}
    comps: dict[str, st.Component] = {}
    for name, kg in s.flows_kg_h.items():
        if kg <= 0:
            continue
        c = s.components[name]
        if c.kind != "gas":
            raise CalcError(
                field,
                f"stream {s.id} contains {name}, which has no temperature-dependent enthalpy in the engine; "
                "only gas streams can be mixed, heated or cooled",
            )
        if c.species not in NASA_SPECIES:
            raise CalcError(field, f"stream {s.id} contains {c.species}, which has no verified NASA-method data (§4.1)")
        flows[c.species] = flows.get(c.species, 0.0) + kg
        comps[c.species] = st.gas(c.species, "nasa")
    if not flows:
        raise CalcError(field, f"stream {s.id} has no flow")
    if s.pressure_kpa is None:
        raise CalcError(field, f"the pressure of stream {s.id} is not known")
    t = Stream(s.id, s.name, s.source, s.target, s.temperature_c, s.pressure_kpa, flows, comps, "gas")
    e_nasa = st.energy(t)
    if e_nasa.total_kw is None:
        raise CalcError(field, f"stream {s.id}: " + "; ".join(e_nasa.missing))
    methods = {s.components[n].method for n, kg in s.flows_kg_h.items() if kg > 0}
    diff = None
    if methods != {"nasa"}:
        e_orig = st.energy(s).total_kw
        diff = MethodDifference(s.id, "/".join(sorted(m or "?" for m in methods)), e_orig, e_nasa.total_kw)
    return t, diff


def operable(s: Stream) -> tuple[bool, str | None]:
    """Whether a stream can enter an operation (mixer, heater/cooler), and why not."""
    try:
        t, _ = _to_nasa(s, "sources")
        _dew_guard(t, "sources", f"stream {s.id}")
    except CalcError as e:
        return False, e.message
    return True, None


def _dew_guard(s: Stream, field: str, what: str) -> GasProperties:
    g = st.gas_properties(s)
    if g.dew_point_c is not None and s.temperature_c < g.dew_point_c - 1e-9:
        raise CalcError(
            field,
            f"{what} at {s.temperature_c:.2f} °C is below its water dew point {g.dew_point_c:.2f} °C: it would contain "
            "liquid water, and the engine models no condensation",
        )
    return g


def _outlet(flows: dict[str, float], t_c: float, p_kpa: float, oid: str, name: str) -> Stream:
    return Stream(oid, name, "OP", "Product", t_c, p_kpa, dict(flows), {k: st.gas(k, "nasa") for k in flows}, "gas")


def _operate(
    operation: str,
    inlets: list[Stream],
    temperature_c: float | None,
    pressure_kpa: float | None,
) -> OperationResult:
    if not 1 <= len(inlets) <= MAX_INLETS:
        raise CalcError("sources", f"choose between 1 and {MAX_INLETS} streams")
    if len({s.id for s in inlets}) != len(inlets):
        raise CalcError("sources", "the same stream is chosen twice")
    conv = [_to_nasa(s, "sources") for s in inlets]
    ins = [c[0] for c in conv]
    diffs = [c[1] for c in conv if c[1] is not None]
    in_gas = [_dew_guard(s, "sources", f"stream {s.id}") for s in ins]

    p_min = min(s.pressure_kpa for s in ins)
    p_out = p_min if pressure_kpa is None else pressure_kpa
    if not (p_out > 0) or p_out > p_min + 1e-9:
        raise CalcError(
            "outlet_pressure_kpa",
            f"must be above 0 and not above the lowest inlet pressure ({p_min:g} kPa; no compressor is modelled)",
        )
    flows: dict[str, float] = {}
    for s in ins:
        for k, v in s.flows_kg_h.items():
            flows[k] = flows.get(k, 0.0) + v
    h_in = sum(st.energy(s).total_kw for s in ins)
    oid = "MIX-out" if operation.startswith("mix") else "HX-out"
    name = "Mixed gas" if operation.startswith("mix") else "Heated/cooled gas"

    def h_out(t_c: float) -> float:
        return st.energy(_outlet(flows, t_c, p_out, oid, name)).total_kw

    if temperature_c is None:
        f_lo, f_hi = h_out(T_MIN_C) - h_in, h_out(T_MAX_C) - h_in
        if f_lo > 0 or f_hi < 0:
            where = "below" if f_lo > 0 else "above"
            raise CalcError(
                "sources", f"the adiabatic outlet temperature lies {where} the engine range {T_MIN_C:g}–{T_MAX_C:g} °C"
            )
        t_out = brentq(lambda t: h_out(t) - h_in, T_MIN_C, T_MAX_C, xtol=1e-10, rtol=1e-14)
    else:
        if not (T_MIN_C <= temperature_c <= T_MAX_C):
            raise CalcError("temperature_c", f"must be within the engine range {T_MIN_C:g}–{T_MAX_C:g} °C")
        t_out = temperature_c
    out = _outlet(flows, t_out, p_out, oid, name)
    g_out = _dew_guard(out, "temperature_c" if temperature_c is not None else "sources", "the outlet")
    heat = 0.0 if temperature_c is None else st.energy(out).total_kw - h_in
    ref = h_in if h_in > 0 else max(abs(heat), 1.0)
    uname = {"mix_adiabatic": "Mixer (adiabatic)", "mix": "Mixer (outlet temperature set)", "heat": "Heater/cooler"}[
        operation
    ]
    bal = balance(
        "OP", uname, ins, [out], heat, ref, "adiabatic: Q = 0" if temperature_c is None else "Q = H_out − ΣH_in"
    )
    warnings = [
        "Only the water dew point is checked. Tar and other condensables are not represented in these streams "
        "(M4 equilibrium gas contains no tar); a real producer gas would condense tar on cooling.",
    ]
    if heat < 0:
        warnings.append(f"{-heat:.3f} kW is removed from the gas; no heat-exchanger design is implied.")
    for d in diffs:
        warnings.append(
            f"Stream {d.stream} was produced with the {d.method.upper()} property method; re-evaluated with NASA data "
            f"its energy changes by {d.difference_kw:+.6f} kW (D-EC-3)."
        )
    return OperationResult(operation, ins, out, heat, bal, g_out, in_gas, diffs, ref, warnings)


def mix(inlets: list[Stream], temperature_c: float | None = None, pressure_kpa: float | None = None) -> OperationResult:
    """Mix gas streams adiabatically (temperature_c None) or to a set outlet temperature (§6)."""
    if len(inlets) < 2:
        raise CalcError("sources", "mixing needs at least two streams")
    return _operate("mix_adiabatic" if temperature_c is None else "mix", inlets, temperature_c, pressure_kpa)


def heat_exchange(inlet: Stream, temperature_c: float, pressure_kpa: float | None = None) -> OperationResult:
    """Heat or cool one gas stream to a set temperature; Q = H(T_out) − H(T_in) (§6)."""
    return _operate("heat", [inlet], temperature_c, pressure_kpa)


__all__ = ["ENERGY_TOL", "MASS_TOL", "MethodDifference", "OperationResult", "heat_exchange", "mix", "operable"]
