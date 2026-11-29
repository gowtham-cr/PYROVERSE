"""Verification of the M3 flowsheet (MSD docs/methodology/process-flowsheet.md §9).

References are the unit models run on their own (a route must reproduce them exactly), exact
conservation in the splitter and separator, and the independent energy identity between the
flowsheet's stream energies and each unit model's own heat duty. Product HHVs, heat capacities and
the char analysis below are arbitrary test inputs, not data for a real material.
"""

import pytest

from pyroverse_sim.biomass import BiomassSample, CharacterizationError, HeatingValueInput, characterize, heating_value
from pyroverse_sim.flowsheet import CharProperties, FlowsheetInput, run
from pyroverse_sim.flowsheet.engine import ENERGY_TOL, MASS_TOL
from pyroverse_sim.gasification import GasifierInput
from pyroverse_sim.gasification import simulate as gasify
from pyroverse_sim.pyrolysis import ProductData, PyrolyzerInput, TemperatureProgramme
from pyroverse_sim.pyrolysis import simulate as pyrolyse

COCONUT = dict(  # Jiang et al. (2024) coconut shell values (dry basis; S reported); moisture 8 wt% is a test input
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
PROD = ProductData(
    {"CO": 40, "CO2": 50, "CH4": 6, "H2": 4},
    char_hhv_mj_kg=29.0,
    tar_hhv_mj_kg=17.0,
    solid_cp_kj_kg_k=1.2,
    tar_enthalpy_rise_mj_kg=0.9,
)
CHAR = CharProperties(carbon=80, hydrogen=3, nitrogen=0.3, hhv_mj_kg=29.0)


@pytest.fixture(scope="module")
def feed():
    c = characterize(BiomassSample(name="coconut", **COCONUT))
    return c, heating_value(HeatingValueInput(hhv_measured=20.5, hhv_condition="constant_volume"), c)


def by_id(result, sid):
    return next(s for s in result.streams if s.id == sid)


def unit(result, uid):
    return next(u for u in result.units if u.id == uid)


def assert_closed(r):
    assert r.checks_passed
    assert r.mass_residual <= MASS_TOL
    for u in r.units:
        assert u.mass_residual <= MASS_TOL, u.id
        assert u.element_residual is None or u.element_residual <= MASS_TOL, u.id
        assert u.energy_residual is None or u.energy_residual <= ENERGY_TOL, u.id


# ---- Routes reproduce the unit models -------------------------------------------------------------------------


def test_route_a_equals_a_direct_gasifier_run(feed):
    c, hv = feed
    r = run(c, hv, FlowsheetInput("A", 100, gasifier=GAS))
    direct = gasify(c, hv, GasifierInput("air", temperature_c=800, equivalence_ratio=0.3, feed_rate_kg_h=100))
    syngas = by_id(r, "S2-syngas")
    assert syngas.mass_kg_h == pytest.approx(direct.flows_kg_h["wet_gas_kg_h"].value, rel=1e-9)
    assert unit(r, "R-301").summary["h2_dry"] == pytest.approx(direct.composition_dry["H2"].value, rel=1e-12)
    # Heat duty: M4's value plus the oxidation energy of the unreacted sulfur (S is not modelled by M4).
    s_term = 100 * (1 - 0.08) * 0.0009 * 1000 / 32.06 * 296.81 / 3600  # dry rate: 92 kg/h
    assert unit(r, "R-301").heat_kw == pytest.approx(direct.heat_duty_kw.value + s_term, rel=1e-9)
    assert_closed(r)


def test_route_b_equals_a_direct_pyrolyzer_run(feed):
    c, hv = feed
    r = run(c, hv, FlowsheetInput("B", 100, programme=PROG, products=PROD))
    direct = pyrolyse(c, hv, PyrolyzerInput(PROG, 100, products=PROD))
    vapour, solid = by_id(r, "S5"), by_id(r, "S4")
    assert vapour.components_kg_h["tar"] == pytest.approx(direct.flows_kg_h["tar"].value, rel=1e-12)
    assert solid.components_kg_h["char"] == pytest.approx(direct.flows_kg_h["char"].value, rel=1e-12)
    assert unit(r, "R-201").heat_kw == pytest.approx(direct.energy.total_kw.value, rel=1e-12)
    assert_closed(r)


def test_route_d_branches_scale_routes_a_and_b(feed):
    c, hv = feed
    f = 0.4
    d = run(c, hv, FlowsheetInput("D", 100, programme=PROG, products=PROD, gasifier=GAS, split_to_gasifier=f))
    a = run(c, hv, FlowsheetInput("A", 100, gasifier=GAS))
    b = run(c, hv, FlowsheetInput("B", 100, programme=PROG, products=PROD))
    assert by_id(d, "S2-syngas").mass_kg_h == pytest.approx(f * by_id(a, "S2-syngas").mass_kg_h, rel=1e-9)
    assert by_id(d, "S5").mass_kg_h == pytest.approx((1 - f) * by_id(b, "S5").mass_kg_h, rel=1e-9)
    assert unit(d, "M-102").mass_residual == 0.0
    assert_closed(d)


def test_route_c_gasifies_the_measured_char(feed):
    c, hv = feed
    r = run(c, hv, FlowsheetInput("C", 100, programme=PROG, products=PROD, gasifier=GAS, char=CHAR))
    assert_closed(r)
    cooled = by_id(r, "S6")
    assert cooled.temperature_c == 25.0 and unit(r, "C-205").heat_kw < 0  # sensible heat removed in the transfer
    assert any("measured values entered for route C" in w for w in r.warnings)
    assert r.sankey_energy is not None


def test_route_c_includes_unconverted_feed_in_the_gasifier_fuel(feed):
    c, hv = feed
    short = TemperatureProgramme(25, 320, 50, 0)  # stops before complete conversion
    r = run(c, hv, FlowsheetInput("C", 100, programme=short, products=PROD, gasifier=GAS, char=CHAR))
    assert by_id(r, "S4").components_kg_h["unconverted feed"] > 0
    assert unit(r, "R-301").element_residual <= MASS_TOL
    assert_closed(r)


# ---- Energy accounting and incompleteness ----------------------------------------------------------------------


def test_flowsheet_energy_balance_closes_with_unit_heat_duties(feed):
    c, hv = feed
    r = run(c, hv, FlowsheetInput("D", 100, programme=PROG, products=PROD, gasifier=GAS, split_to_gasifier=0.5))
    assert r.energy_in_kw + r.heat_total_kw == pytest.approx(r.energy_out_kw, rel=1e-9)


def test_missing_product_data_leave_energy_incomplete_not_estimated(feed):
    c, hv = feed
    r = run(c, hv, FlowsheetInput("B", 100, programme=PROG))
    assert r.energy_in_kw is None and r.sankey_energy is None and r.energy_missing
    assert r.sankey_mass["links"] and r.mass_residual <= MASS_TOL
    assert unit(r, "R-201").element_residual is None and "not modelled" in unit(r, "R-201").element_note


def test_mass_sankey_balances_at_every_unit(feed):
    c, hv = feed
    r = run(c, hv, FlowsheetInput("C", 100, programme=PROG, products=PROD, gasifier=GAS, char=CHAR))
    for u in r.units:
        inflow = sum(x["value"] for x in r.sankey_mass["links"] if x["target"] == u.name)
        outflow = sum(x["value"] for x in r.sankey_mass["links"] if x["source"] == u.name)
        closure = float(u.summary.get("analysis_closure_kg_h") or 0.0)
        assert inflow == pytest.approx(outflow + closure, rel=1e-9), u.id


def test_analysis_closure_is_reported_not_hidden(feed):
    c, hv = feed  # this analysis closes to 100.05 wt% (dry)
    r = run(c, hv, FlowsheetInput("A", 100, gasifier=GAS))
    assert unit(r, "R-301").summary["analysis_closure_kg_h"] < 0
    assert any("analysis closure" in w for w in r.warnings)
    assert r.mass_residual <= MASS_TOL


def test_dry_basis_feed_rate_gives_the_gasifier_the_same_dry_feed(feed):
    # Found by the M5 cross-check: with a dry-basis rate the feed stream carries no moisture (as in M2), so the
    # gasifier must not add it back; before the fix routes A and D failed their closure checks.
    c, hv = feed
    for inp in (
        FlowsheetInput("A", 100, "db", gasifier=GAS),
        FlowsheetInput("D", 100, "db", programme=PROG, products=PROD, gasifier=GAS, split_to_gasifier=0.4),
    ):
        r = run(c, hv, inp)
        assert_closed(r)
        assert by_id(r, "S1").components_kg_h["moisture"] == 0.0
        assert any("dry basis" in w and "gasifier feed" in w for w in r.warnings)
    wet = run(c, hv, FlowsheetInput("A", 100 / 0.92, gasifier=GAS))  # same dry solids with 8 wt% moisture
    dry = run(c, hv, FlowsheetInput("A", 100, "db", gasifier=GAS))
    assert by_id(dry, "S2-syngas").components_kg_h["H2O"] < by_id(wet, "S2-syngas").components_kg_h["H2O"]


# ---- Validation -------------------------------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("inp", "field"),
    [
        (FlowsheetInput("C", 100, programme=PROG, gasifier=GAS), "char"),
        (FlowsheetInput("C", 100, programme=PROG, gasifier=GAS, char=CharProperties(80, 30, 29.0)), "char"),
        (FlowsheetInput("C", 100, programme=PROG, gasifier=GAS, char=CharProperties(80, 3, 75.0)), "char"),
        (FlowsheetInput("D", 100, programme=PROG, gasifier=GAS), "split_to_gasifier"),
        (FlowsheetInput("D", 100, programme=PROG, gasifier=GAS, split_to_gasifier=1.0), "split_to_gasifier"),
        (FlowsheetInput("A", 100), "gasifier"),
        (FlowsheetInput("B", 100), "programme"),
        (FlowsheetInput("A", 0, gasifier=GAS), "feed_rate_kg_h"),
    ],
)
def test_invalid_configurations_name_the_field(feed, inp, field):
    c, hv = feed
    with pytest.raises(CharacterizationError) as e:
        run(c, hv, inp)
    assert e.value.field == field


def test_as_received_rate_needs_moisture():
    c = characterize(BiomassSample(name="dry", **{**COCONUT, "moisture_ar": None}))
    hv = heating_value(HeatingValueInput(hhv_measured=20.5), c)
    with pytest.raises(CharacterizationError) as e:
        run(c, hv, FlowsheetInput("A", 100, gasifier=GAS))
    assert e.value.field == "feed_rate_basis"
    assert run(c, hv, FlowsheetInput("A", 100, feed_rate_basis="db", gasifier=GAS)).checks_passed
