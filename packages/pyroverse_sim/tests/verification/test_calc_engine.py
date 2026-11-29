"""Verification of the engineering calculation engine (M5; MSD docs/methodology/engineering-calculation-engine.md §10).

References: IAPWS SR1-86(1992) Table 1 (water vapour pressure), NIST-JANAF H − H(298.15 K) tables (sensible
enthalpy), and the unit models themselves (M2, M3, M4 outputs must be reproduced). Product HHVs, heat capacities, gas
compositions and the char analysis below are arbitrary test inputs, not data for a real material.
"""

import csv
from dataclasses import replace
from pathlib import Path

import pytest

from pyroverse_sim.biomass import BiomassSample, HeatingValueInput, characterize, heating_value
from pyroverse_sim.calc import (
    CROSS_CHECK_TOL,
    ENERGY_TOL,
    MASS_TOL,
    CalcError,
    UnitSpec,
    audit,
    audit_flowsheet,
    dew_point_c,
    elements,
    energy,
    flowsheet_streams,
    gas_properties,
    heat_exchange,
    mix,
    route_for_gasification,
    route_for_pyrolysis,
    water_vapour_pressure_pa,
)
from pyroverse_sim.calc import properties as pp
from pyroverse_sim.calc import streams as st
from pyroverse_sim.calc.streams import Stream
from pyroverse_sim.flowsheet import CharProperties, FlowsheetInput, run
from pyroverse_sim.gasification import GasifierInput
from pyroverse_sim.gasification import simulate as gasify
from pyroverse_sim.pyrolysis import ProductData, PyrolyzerInput, TemperatureProgramme
from pyroverse_sim.pyrolysis import simulate as pyrolyse

COCONUT = dict(  # Jiang et al. (2024) coconut shell values (dry basis); moisture 8 wt% is a test input
    proximate_basis="db",
    moisture_ar=8,
    volatile_matter=81.58,
    fixed_carbon=17.97,
    ash=0.45,
    ultimate_basis="db",
    carbon=50.92,
    hydrogen=6.43,
    nitrogen=0.18,
    sulfur=0.09,
    oxygen=41.98,
)
GAS = GasifierInput("air", temperature_c=800, equivalence_ratio=0.3)
PROG = TemperatureProgramme(25, 375, 10, 30)
PROD = ProductData({"CO": 40, "CO2": 50, "CH4": 6, "H2": 4}, 29.0, 17.0, 1.2, 0.9)
CHAR = CharProperties(carbon=80, hydrogen=3, nitrogen=0.3, hhv_mj_kg=29.0)
ROUTES = {
    "A": FlowsheetInput("A", 100, gasifier=GAS),
    "B": FlowsheetInput("B", 100, programme=PROG, products=PROD),
    "C": FlowsheetInput("C", 100, programme=PROG, products=PROD, gasifier=GAS, char=CHAR),
    "D": FlowsheetInput("D", 100, programme=PROG, products=PROD, gasifier=GAS, split_to_gasifier=0.4),
    "D-steam": FlowsheetInput(
        "D",
        100,
        programme=PROG,
        products=PROD,
        gasifier=GasifierInput("steam", temperature_c=850, steam_to_biomass=0.5),
        split_to_gasifier=0.5,
    ),
}


@pytest.fixture(scope="module")
def feed():
    c = characterize(BiomassSample(name="coconut", **COCONUT))
    return c, heating_value(HeatingValueInput(hhv_measured=20.5, hhv_condition="constant_volume"), c)


def streams_of(feed, inp):
    c, hv = feed
    return flowsheet_streams(c, hv, inp, run(c, hv, inp))


def by_id(items, sid):
    return next(x for x in items if x.id == sid)


def n2(sid, t_c, mol_h, p=101.325):
    return Stream(
        sid,
        sid,
        "test",
        "test",
        t_c,
        p,
        {"N2": mol_h * pp.molar_mass("N2", "nasa") / 1000},
        {"N2": st.gas("N2", "nasa")},
    )


# ---- Property data against primary references --------------------------------------------------------------------


@pytest.mark.parametrize(
    ("t_k", "p_pa", "rel"),
    [(273.16, 611.657, 1e-6), (373.1243, 0.101325e6, 1e-6), (647.096, 22.064e6, 1e-12)],
)
def test_water_vapour_pressure_reproduces_iapws_table_1(t_k, p_pa, rel):
    assert water_vapour_pressure_pa(t_k) == pytest.approx(p_pa, rel=rel)


def test_dew_point_inverts_the_vapour_pressure():
    t, note = dew_point_c(101325.0)
    assert note is None and t == pytest.approx(373.1243 - 273.15, abs=1e-4)  # IAPWS Table 1 normal boiling point
    assert dew_point_c(0.0) == (None, "no water vapour")
    assert dew_point_c(100.0)[0] is None  # below the triple point


def _janaf():
    path = Path(__file__).parent / "data" / "janaf_sensible_enthalpy.csv"
    rows = [r for r in csv.reader(line for line in path.open() if not line.startswith("#"))][1:]
    return [(sp, float(t), float(h)) for sp, t, h in rows]


@pytest.mark.parametrize("species", ["N2", "O2", "H2O", "CO", "CO2", "H2"])
def test_nasa_sensible_enthalpy_agrees_with_janaf(species):
    for sp, t, h in _janaf():
        if sp != species:
            continue
        dev = pp.nasa_enthalpy_kj_mol(sp, t) - pp.nasa_enthalpy_kj_mol(sp, 298.15) - h
        assert abs(dev) <= (0.03 if t <= 1200 else 0.09), (sp, t, dev)


def test_ch4_sensible_enthalpy_deviation_is_as_documented():
    dev = {
        t: pp.nasa_enthalpy_kj_mol("CH4", t) - pp.nasa_enthalpy_kj_mol("CH4", 298.15) - h
        for sp, t, h in _janaf()
        if sp == "CH4"
    }
    assert all(abs(dev[t]) <= 0.05 for t in (300, 400, 500))
    assert 0.4 < dev[1000] < 0.5 and 0.8 < dev[1200] < 0.9  # stated limitation (MSD §4.2)


def test_engine_temperature_range_is_enforced():
    with pytest.raises(CalcError, match="outside the engine"):
        pp.species_energy_kj_mol("N2", 1300 + 273.15, "nasa")


# ---- Independent recomputation of the actual model outputs ---------------------------------------------------------


@pytest.mark.parametrize("route", list(ROUTES))
def test_engine_reproduces_flowsheet_stream_energies_and_closes_every_balance(feed, route):
    c, hv = feed
    inp = ROUTES[route]
    a = audit_flowsheet(c, hv, inp, run(c, hv, inp))
    assert all(x.agrees for x in a.cross_checks), [(x.stream, x.difference) for x in a.cross_checks]
    assert max(x.difference for x in a.cross_checks if x.difference is not None) <= CROSS_CHECK_TOL
    for b in [*a.units, a.overall]:
        assert b.mass_residual <= MASS_TOL, b.id
        assert b.element_residual is None or b.element_residual <= MASS_TOL, b.id
        assert b.energy_residual is None or b.energy_residual <= ENERGY_TOL, b.id
    assert a.checks_passed and a.consistent


def test_gasifier_closes_every_element_and_reports_the_sulfur_term(feed):
    c, hv = feed
    a = audit_flowsheet(c, hv, ROUTES["A"], run(c, hv, ROUTES["A"]))
    g = by_id(a.units, "R-301")
    assert {r.element for r in g.elements} == {"C", "H", "O", "N", "S", "ash"}
    assert all(r.residual <= MASS_TOL for r in g.elements)
    s_kw = 100 * 0.92 * 0.0009 * 1000 / 32.06 * 296.81 / 3600  # dry rate 92 kg/h, 0.09 wt% S
    assert g.adjustments[0][1] == pytest.approx(s_kw, rel=1e-9)
    assert g.closure_kg_h == pytest.approx(-0.046, abs=1e-6)  # analysis closes to 100.05 wt% (dry)


def test_engine_gas_properties_reproduce_m4_outputs(feed):
    c, hv = feed
    m4_input = replace(GAS, feed_rate_kg_h=100)
    direct = gasify(c, hv, m4_input)
    streams, _ = streams_of(feed, route_for_gasification(m4_input, c))
    g = gas_properties(by_id(streams, "S2-syngas"))
    for k, q in direct.composition_dry.items():  # M4 reports values rounded to 10 decimals
        assert g.y_dry.get(k, 0.0) == pytest.approx(q.value, abs=1e-10), k
    assert g.lhv_mj_nm3_dry == pytest.approx(direct.gas_lhv_mj_nm3.value, abs=1e-9)
    assert g.hhv_mj_nm3_dry == pytest.approx(direct.gas_hhv_mj_nm3.value, abs=1e-9)
    assert g.nm3_h_dry / 92.0 == pytest.approx(direct.gas_yield_dry_nm3_per_kg.value, abs=1e-9)  # 8 % moisture


def test_m4_dry_basis_run_keeps_its_moisture_in_the_audit(feed):
    c, hv = feed
    m4_input = replace(GAS, feed_rate_kg_h=100, feed_rate_basis="db")
    direct = gasify(c, hv, m4_input)
    inp = route_for_gasification(m4_input, c)
    assert inp.feed_rate_basis == "ar" and inp.feed_rate_kg_h == pytest.approx(100 / 0.92, rel=1e-12)
    r = run(c, hv, inp)
    syngas = next(s for s in r.streams if s.id == "S2-syngas")
    assert syngas.mass_kg_h == pytest.approx(direct.flows_kg_h["wet_gas_kg_h"].value, rel=1e-9)
    assert audit_flowsheet(c, hv, inp, r).checks_passed


def test_m4_run_without_feed_rate_is_audited_per_kg_dry_fuel(feed):
    c, hv = feed
    inp = route_for_gasification(GAS, c)  # 1 kg/h of dry fuel with its 8 wt% moisture
    assert inp.feed_rate_basis == "ar" and inp.feed_rate_kg_h * 0.92 == pytest.approx(1.0, rel=1e-12)
    assert audit_flowsheet(c, hv, inp, run(c, hv, inp)).checks_passed


def test_m2_run_as_route_b_reproduces_the_pyrolyzer(feed):
    c, hv = feed
    pin = PyrolyzerInput(PROG, 100, products=PROD)
    direct = pyrolyse(c, hv, pin)
    streams, units = streams_of(feed, route_for_pyrolysis(pin))
    assert by_id(streams, "S4").flows_kg_h["char"] == pytest.approx(direct.flows_kg_h["char"].value, rel=1e-12)
    assert by_id(units, "R-201").heat_kw == pytest.approx(direct.energy.total_kw.value, rel=1e-12)


def test_m2_gas_with_propane_closes_with_its_own_property_method(feed):
    prod = ProductData({"CO": 40, "CO2": 40, "CH4": 10, "C3H8": 10}, 29.0, 17.0, 1.2, 0.9)
    c, hv = feed
    inp = FlowsheetInput("B", 100, programme=PROG, products=prod)
    a = audit_flowsheet(c, hv, inp, run(c, hv, inp))
    assert by_id(a.units, "R-201").energy_residual <= ENERGY_TOL
    # NASA Glenn and GRI-Mech differ for C3H8 (MSD §4.1): the engine does not evaluate it with NASA data.
    with pytest.raises(CalcError, match="no verified NASA-method data"):
        pp.species_energy_kj_mol("C3H8", 600.0, "nasa")


# ---- Element balances by difference and data consistency -----------------------------------------------------------


def test_route_c_gives_the_tar_composition_by_difference(feed):
    c, hv = feed
    a = audit_flowsheet(c, hv, ROUTES["C"], run(c, hv, ROUTES["C"]))
    pyro = by_id(a.units, "R-201")
    assert pyro.elements is None and set(pyro.implied.components) == {"tar"}
    tar_kg = pyro.implied.components["tar"]
    implied = pyro.implied.flows_kg_h
    assert all(v >= 0 for v in implied.values()) and implied["ash"] == pytest.approx(0, abs=1e-9)
    # The implied elements make up the tar mass, less the analysis closure (feed analysis ≠ 100 wt%) used up.
    closure = elements(by_id(a.streams, "S1")).closure_kg_h - elements(by_id(a.streams, "S3")).closure_kg_h
    assert sum(implied.values()) == pytest.approx(tar_kg - closure, rel=1e-9)


def test_negative_implied_element_flow_flags_inconsistent_product_data():
    fuel = st.pseudo("fuel", {"C": 0.5, "H": 0.06, "O": 0.44}, 20.0)
    feed_s = Stream("F", "feed", "in", "U", 25.0, None, {"fuel": 100.0}, {"fuel": fuel}, "solid")
    gas_s = Stream("G", "gas", "U", "out", 25.0, 101.325, {"CO2": 70.0}, {"CO2": st.gas("CO2", "nasa")})
    tar = st.pseudo("tar", None, 10.0)
    tar_s = Stream("T", "tar", "U", "out", 25.0, None, {"tar": 30.0}, {"tar": tar}, "liquid")
    a = audit([feed_s, gas_s, tar_s], [UnitSpec("U", "test unit", ["F"], ["G", "T"], 0.0)])
    imp = a.units[0].implied
    # 70 kg of CO2 holds 50.9 kg of O, more than the 44 kg in the feed: the implied tar O is negative.
    assert imp.side == "outlet" and imp.negative == ["O"]
    assert imp.flows_kg_h["O"] == pytest.approx(44.0 - 70.0 * 2 * 15.999 / (12.011 + 2 * 15.999), rel=1e-12)
    assert not a.consistent and a.units[0].mass_residual == 0.0


# ---- Missing, estimated and excluded properties --------------------------------------------------------------------


def test_missing_product_data_leave_energy_unknown_and_named(feed):
    c, hv = feed
    inp = FlowsheetInput("B", 100, programme=PROG)
    a = audit_flowsheet(c, hv, inp, run(c, hv, inp))
    pyro = by_id(a.units, "R-201")
    assert pyro.energy_residual is None
    assert "tar: heating value (HHV) not available" in pyro.energy_note
    assert any("pyrolysis gas: elemental composition not available" in n for n in a.notes["missing"])


def test_estimated_hhv_and_inherited_exclusions_are_reported(feed):
    c, _ = feed
    hv_est = heating_value(HeatingValueInput(estimate_method="channiwala_parikh_2002"), c)
    a = audit_flowsheet(c, hv_est, ROUTES["A"], run(c, hv_est, ROUTES["A"]))
    assert any("correlation estimate" in n for n in a.notes["estimated"])
    assert any("ash sensible heat not counted" in n for n in a.notes["excluded"])
    assert a.checks_passed


def test_component_energy_rules():
    tar = st.pseudo("tar", None, 17.0, rise=(375.0, 0.9))
    assert st.component_energy(tar, 375.0).total_mj_kg == pytest.approx(17.9)
    assert "only for 375 °C" in st.component_energy(tar, 400.0).missing
    assert st.component_energy(st.pseudo("x", None, 10.0), 25.0).total_mj_kg == 10.0  # no c_p needed at 25 °C
    assert "liquid water above 25 °C" in st.component_energy(st.LIQUID_WATER, 60.0).missing


# ---- Operations ---------------------------------------------------------------------------------------------------


def test_adiabatic_mixing_of_nitrogen_matches_janaf():
    # Equal molar flows of N2 at 400 K and 600 K: H(T_out) is the mean of the two JANAF enthalpies
    # (2.971 and 8.894 kJ/mol), which JANAF places at 500.72 K by linear interpolation between 500 and 600 K.
    r = mix([n2("a", 400 - 273.15, 100.0), n2("b", 600 - 273.15, 100.0)])
    t_janaf = 500 + (0.5 * (2.971 + 8.894) - 5.911) / (8.894 - 5.911) * 100
    assert r.outlet.temperature_c + 273.15 == pytest.approx(t_janaf, abs=0.3)
    assert r.heat_kw == 0.0 and r.balance.energy_residual <= 1e-12


def test_mixing_conserves_mass_elements_and_energy_and_is_consistent(feed):
    streams, _ = streams_of(feed, ROUTES["A"])
    syn, air = by_id(streams, "S2-syngas"), by_id(streams, "S2-agent")
    r = mix([syn, air])
    assert r.balance.mass_residual <= 1e-14 and r.balance.element_residual <= 1e-14
    assert r.balance.energy_residual <= 1e-12 and r.checks_passed
    assert air.temperature_c < r.outlet.temperature_c < syn.temperature_c
    same = mix(
        [syn, Stream("copy", "copy", "x", "y", syn.temperature_c, syn.pressure_kpa, syn.flows_kg_h, syn.components)]
    )
    assert same.outlet.temperature_c == pytest.approx(syn.temperature_c, abs=1e-6)


def test_cooler_duty_equals_the_species_enthalpy_change(feed):
    streams, _ = streams_of(feed, ROUTES["A"])
    syn = by_id(streams, "S2-syngas")
    r = heat_exchange(syn, 200.0)
    expected = 0.0
    for sp, kg in syn.flows_kg_h.items():
        n = kg * 1000 / pp.molar_mass(sp, "nasa")
        expected += n * (pp.nasa_enthalpy_kj_mol(sp, 473.15) - pp.nasa_enthalpy_kj_mol(sp, syn.temperature_c + 273.15))
    assert r.heat_kw == pytest.approx(expected / 3600, rel=1e-12) and r.heat_kw < 0
    assert r.gas.dew_point_c == pytest.approx(gas_properties(syn).dew_point_c, rel=1e-12)


def test_operations_refuse_what_the_engine_cannot_calculate(feed):
    streams, _ = streams_of(feed, ROUTES["B"])
    vapour = by_id(streams, "S5")
    with pytest.raises(CalcError, match="tar") as e:
        heat_exchange(vapour, 300.0)
    assert e.value.field == "sources"
    syn = by_id(streams_of(feed, ROUTES["A"])[0], "S2-syngas")
    dew = gas_properties(syn).dew_point_c
    with pytest.raises(CalcError, match="dew point") as e:
        heat_exchange(syn, dew - 5)
    assert e.value.field == "temperature_c"
    with pytest.raises(CalcError) as e:
        heat_exchange(syn, 300.0, pressure_kpa=200.0)
    assert e.value.field == "outlet_pressure_kpa"
    with pytest.raises(CalcError) as e:
        heat_exchange(syn, 1300.0)
    assert e.value.field == "temperature_c"
    with pytest.raises(CalcError, match="at least two"):
        mix([syn])


def test_gri_inlet_is_re_evaluated_with_nasa_and_the_difference_reported():
    comps = {"CO": st.gas("CO", "gri"), "CH4": st.gas("CH4", "gri")}
    s = Stream("P", "pyrolysis gas", "x", "y", 375.0, 101.325, {"CO": 10.0, "CH4": 2.0}, comps)
    r = heat_exchange(s, 500.0)
    d = r.method_differences[0]
    assert d.method == "gri" and abs(d.difference_kw) < 1e-3 * d.reported_kw
    assert any("re-evaluated with NASA data" in w for w in r.warnings)


def test_stream_element_and_energy_helpers_agree_with_mass(feed):
    streams, _ = streams_of(feed, ROUTES["A"])
    syn = by_id(streams, "S2-syngas")
    el = elements(syn)
    assert el.complete and sum(el.flows_kg_h.values()) == pytest.approx(st.mass_kg_h(syn), rel=1e-12)
    en = energy(syn)
    assert en.total_kw == pytest.approx(en.chemical_kw + en.sensible_kw, rel=1e-12)
