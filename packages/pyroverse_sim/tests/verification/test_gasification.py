"""Verification of the M4 equilibrium gasifier (MSD docs/methodology/gasification-equilibrium.md).

Independent references: NIST-JANAF tables (data/janaf_gasification.csv, copied unchanged),
the law of mass action with JANAF equilibrium constants, Cantera's own HP equilibrium as a
second algorithm for the adiabatic temperature, and CODATA heats of combustion. No experimental
gasifier data are used: experimental validation is a separate, planned step.
"""

import csv
import math
from pathlib import Path

import pytest

from pyroverse_sim import Provenance
from pyroverse_sim.biomass import BiomassSample, CharacterizationError, HeatingValueInput, characterize, heating_value
from pyroverse_sim.gasification import GasifierInput, simulate
from pyroverse_sim.gasification import equilibrium as eq

R_KJ = 8.314462618e-3
P_ATM, P_BAR = 101325.0, 1.0e5
DATA = Path(__file__).parent / "data" / "janaf_gasification.csv"

REACTIONS = {
    "water-gas shift": {"CO": -1, "H2O": -1, "CO2": 1, "H2": 1},
    "steam reforming": {"CH4": -1, "H2O": -1, "CO": 1, "H2": 3},
    "Boudouard": {"C(gr)": -1, "CO2": -1, "CO": 2},
    "methanation": {"C(gr)": -1, "H2": -2, "CH4": 1},
}


def janaf():
    lines = [line for line in DATA.read_text(encoding="utf-8").splitlines() if not line.startswith("#")]
    rows = list(csv.reader(lines))
    out = {}
    for name, t, dh, dg in rows[1:]:
        out[(name, float(t))] = (float(dh), float(dg))
    return out


JANAF = janaf()


def janaf_dg(rxn, t):
    return sum(nu * (0.0 if s in ("H2", "C(gr)") else JANAF[(s, t)][1]) for s, nu in rxn.items())


def janaf_dh(rxn, t):
    return sum(nu * (0.0 if s in ("H2", "C(gr)") else JANAF[(s, t)][0]) for s, nu in rxn.items())


def cantera_standard(gas, graphite, s, t):
    """(h, g) in kJ/mol at the JANAF standard pressure of 1 bar (NASA data use 1 atm)."""
    th = graphite.species(0).thermo if s == "C(gr)" else gas.species(s).thermo
    h = th.h(t) / 1e6
    g = h - t * th.s(t) / 1e6
    if s != "C(gr)":
        g += R_KJ * t * math.log(P_BAR / P_ATM)
    return h, g


def cantera_reaction(gas, graphite, rxn, t, el_h):
    """ΔrH°, ΔrG° from absolute species enthalpies minus elements (formation basis)."""
    dh = sum(nu * (cantera_standard(gas, graphite, s, t)[0] - el_h[s](t)) for s, nu in rxn.items())
    dg = sum(nu * cantera_standard(gas, graphite, s, t)[1] for s, nu in rxn.items())
    return dh, dg


# ---- Thermodynamic data against NIST-JANAF (extends the M0 spike to 1600 K) ----------------------------


@pytest.mark.parametrize("t", [800.0, 1000.0, 1200.0, 1300.0, 1400.0, 1500.0, 1600.0])
@pytest.mark.parametrize("name", list(REACTIONS))
def test_reaction_gibbs_energy_agrees_with_janaf(name, t):
    gas, graphite = eq._phases()
    rxn = REACTIONS[name]
    dg = sum(nu * cantera_standard(gas, graphite, s, t)[1] for s, nu in rxn.items())
    # Elements cancel in a balanced reaction, so absolute Gibbs energies give ΔrG° directly.
    assert dg == pytest.approx(janaf_dg(rxn, t), abs=2.0)


@pytest.mark.parametrize("t", [800.0, 1000.0, 1200.0, 1300.0, 1400.0, 1500.0])
@pytest.mark.parametrize("name", list(REACTIONS))
def test_reaction_enthalpy_agrees_with_janaf(name, t):
    gas, graphite = eq._phases()
    rxn = REACTIONS[name]
    dh = sum(nu * cantera_standard(gas, graphite, s, t)[0] for s, nu in rxn.items())
    assert dh == pytest.approx(janaf_dh(rxn, t), abs=2.0)


# ---- Equilibrium states: element balance, post-check and law of mass action ------------------------------

BAGASSE = dict(  # Nunes et al. (2021) library record, dry-basis inputs; moisture 3.31 wt% as published
    proximate_basis="db",
    moisture_ar=3.31,
    volatile_matter=82.25,
    fixed_carbon=16.38,
    ash=1.36,
    ultimate_basis="db",
    carbon=47.30,
    hydrogen=6.56,
    nitrogen=0.601,
)


def char(**kw):
    return characterize(BiomassSample(name="t", **{**BAGASSE, **kw}))


def hv_est(c):
    return heating_value(HeatingValueInput(estimate_method="channiwala_parikh_2002"), c)


def state_at(c, t_c, **agent):
    feed = eq.feed_from(c)
    inp = GasifierInput(temperature_c=t_c, **agent)
    el = eq.element_totals(feed, eq.agent_moles(feed, inp))
    return eq.equilibrate(eq._phases(), el, t_c + 273.15, 101325.0)


@pytest.mark.parametrize("t_c", [600.0, 700.0, 800.0, 1000.0, 1200.0])
def test_states_conserve_elements_and_pass_the_post_check(t_c):
    s = state_at(char(), t_c, agent="air", equivalence_ratio=0.25)
    assert s.element_residual < 1e-9
    assert s.post_check_kj < 1e-6


@pytest.mark.parametrize("t_k", [1000.0, 1200.0])
def test_water_gas_shift_composition_matches_the_janaf_constant(t_k):
    s = state_at(char(), t_k - 273.15, agent="steam", steam_to_biomass=0.8)
    x = s.gas_mol
    k_model = (x["CO2"] * x["H2"]) / (x["CO"] * x["H2O"])  # Δn = 0: pressure-independent
    k_janaf = math.exp(-janaf_dg(REACTIONS["water-gas shift"], t_k) / (R_KJ * t_k))
    assert R_KJ * t_k * abs(math.log(k_model / k_janaf)) < 2.0


def test_carbon_rich_state_matches_boudouard_and_methanation_constants():
    t_k = 1000.0
    s = state_at(char(), t_k - 273.15, agent="air", equivalence_ratio=0.12)
    assert s.graphite_mol > 0  # solid carbon present, so both heterogeneous equilibria apply
    n = sum(s.gas_mol.values())
    y = {k: v / n for k, v in s.gas_mol.items()}
    p = 101325.0 / P_BAR  # pressure in bar
    k_boud = (y["CO"] ** 2 * p) / y["CO2"]
    k_meth = y["CH4"] / (y["H2"] ** 2 * p)
    for k_model, name in ((k_boud, "Boudouard"), (k_meth, "methanation")):
        k_janaf = math.exp(-janaf_dg(REACTIONS[name], t_k) / (R_KJ * t_k))
        assert R_KJ * t_k * abs(math.log(k_model / k_janaf)) < 2.0


# ---- Energy balance: an independent algorithm for the adiabatic temperature -----------------------------------


def test_adiabatic_temperature_matches_cantera_hp_equilibrium_for_a_methane_feed():
    import cantera as ct

    gas, graphite = eq._phases()
    m = 12.011 + 4 * 1.008
    c_pct, h_pct = 100 * 12.011 / m, 100 * 4 * 1.008 / m
    h = {s: gas.species(s).thermo.h(298.15) / 1e6 for s in ("CH4", "CO2", "H2O")}
    hhv = (h["CH4"] - h["CO2"] - 2 * (h["H2O"] - eq.DH_VAP_MOLAR)) / m  # MJ/kg, same data as the model
    c = characterize(
        BiomassSample(
            "methane",
            proximate_basis="db",
            volatile_matter=100,
            ash=0,
            ultimate_basis="db",
            carbon=c_pct,
            hydrogen=h_pct,
        )
    )
    hv = heating_value(HeatingValueInput(hhv_measured=hhv, hhv_condition="constant_pressure"), c)
    er = 0.35
    r = simulate(c, hv, GasifierInput("air", temperature_mode="adiabatic", equivalence_ratio=er))

    # Independent: Cantera HP equilibrium of CH4 + air (gas and graphite) from 25 °C.
    o2 = er * 2.0
    gas.TPX = 298.15, 101325.0, {"CH4": 1.0, "O2": o2, "N2": o2 * 79 / 21}
    graphite.TP = 298.15, 101325.0
    mix = ct.Mixture([(gas, 1.0 + o2 * (1 + 79 / 21)), (graphite, 0.0)])
    mix.equilibrate("HP", solver="gibbs", max_steps=5000)
    assert r.temperature_c.value + 273.15 == pytest.approx(mix.T, abs=0.5)


def test_steam_gasification_is_endothermic_and_heat_duty_scales_with_feed_rate():
    c = char()
    r = simulate(c, hv_est(c), GasifierInput("steam", temperature_c=800, steam_to_biomass=0.5, feed_rate_kg_h=36))
    assert r.heat_duty_mj_per_kg.value > 0
    dry_rate = 36 / (1 + 3.31 / 96.69)
    assert r.heat_duty_kw.value == pytest.approx(r.heat_duty_mj_per_kg.value * dry_rate / 3.6, rel=1e-9)
    assert any("above 1" in w for w in r.warnings) == (r.cold_gas_efficiency_lhv.value > 1)


# ---- Gas properties, balances and labels -----------------------------------------------------------------------


def test_heats_of_combustion_agree_with_codata_values():
    hc = eq.heats_of_combustion(eq._phases()[0])
    assert hc["H2"][0] == pytest.approx(285.830, abs=0.05)  # CODATA ΔfH°(H2O,l)
    assert hc["H2"][1] == pytest.approx(241.826, abs=0.05)
    assert hc["CO"][0] == pytest.approx(393.51 - 110.53, abs=0.3)  # CODATA CO2, CO


def test_compositions_close_and_mass_balance_holds():
    c = char()
    r = simulate(c, hv_est(c), GasifierInput("air", temperature_c=800, equivalence_ratio=0.3, feed_rate_kg_h=10))
    for comp in (r.composition_wet, r.composition_dry, r.composition_dry_n2_free):
        assert sum(q.value for q in comp.values()) == pytest.approx(1.0, abs=1e-9)
    assert abs(r.mass_residual_kg_per_kg) < 1e-8
    assert r.flows_kg_h["dry_gas_nm3_h"].value == pytest.approx(
        10 / (1 + 3.31 / 96.69) * r.gas_yield_dry_nm3_per_kg.value, rel=1e-9
    )
    assert r.carbon_conversion.value == pytest.approx(1.0, abs=1e-9)


def test_char_remains_below_the_carbon_boundary_and_conversion_rises_with_temperature():
    c = char()
    r = simulate(c, hv_est(c), GasifierInput("air", temperature_c=650, equivalence_ratio=0.12))
    assert r.carbon_conversion.value < 1 and r.char_kg_per_kg.value > 0
    assert any("Solid carbon remains" in w for w in r.warnings)
    conv = r.sweep["carbon_conversion"]
    assert all(b >= a - 1e-9 for a, b in zip(conv, conv[1:], strict=False))


def test_estimated_feed_hhv_labels_efficiency_and_duty_as_estimates():
    c = char()
    r = simulate(c, hv_est(c), GasifierInput("air", temperature_c=800, equivalence_ratio=0.3))
    assert r.cold_gas_efficiency_lhv.provenance is Provenance.ESTIMATED_CORRELATION
    assert r.heat_duty_mj_per_kg.provenance is Provenance.ESTIMATED_CORRELATION


def test_without_a_feed_hhv_composition_is_reported_and_the_energy_results_are_missing():
    r = simulate(char(), None, GasifierInput("air", temperature_c=800, equivalence_ratio=0.3))
    assert r.heat_duty_mj_per_kg is None and r.cold_gas_efficiency_lhv is None
    assert r.missing and r.composition_dry["H2"].value > 0


# ---- Validation ----------------------------------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("kw", "field"),
    [
        (dict(agent="air", temperature_c=550, equivalence_ratio=0.3), "temperature_c"),
        (dict(agent="air", temperature_c=1250, equivalence_ratio=0.3), "temperature_c"),
        (dict(agent="air", temperature_c=800, equivalence_ratio=1.0), "equivalence_ratio"),
        (dict(agent="oxygen", temperature_c=800), "equivalence_ratio"),
        (dict(agent="steam", temperature_c=800), "steam_to_biomass"),
        (dict(agent="steam", temperature_c=800, steam_to_biomass=0.5, steam_temperature_c=90), "steam_temperature_c"),
        (dict(agent="air", temperature_c=800, equivalence_ratio=0.3, pressure_kpa=10), "pressure_kpa"),
    ],
)
def test_invalid_inputs_name_the_field(kw, field):
    c = char()
    with pytest.raises(CharacterizationError) as e:
        simulate(c, hv_est(c), GasifierInput(**kw))
    assert e.value.field == field


def test_adiabatic_mode_needs_a_heating_value_and_a_solution_in_range():
    c = char()
    with pytest.raises(CharacterizationError) as e:
        simulate(c, None, GasifierInput("air", temperature_mode="adiabatic", equivalence_ratio=0.3))
    assert e.value.field == "temperature_mode"
    with pytest.raises(CharacterizationError, match="no adiabatic solution"):
        simulate(c, hv_est(c), GasifierInput("steam", temperature_mode="adiabatic", steam_to_biomass=0.5))


def test_feed_without_ultimate_analysis_is_refused():
    c = characterize(BiomassSample("x", proximate_basis="db", volatile_matter=80, ash=5))
    with pytest.raises(CharacterizationError) as e:
        simulate(c, None, GasifierInput("air", temperature_c=800, equivalence_ratio=0.3))
    assert e.value.field == "carbon"


def test_methane_reaction_enthalpies_leave_the_criterion_at_1600_k_which_sets_the_limit():
    gas, graphite = eq._phases()
    rxn = REACTIONS["steam reforming"]
    dh = sum(nu * cantera_standard(gas, graphite, s, 1600.0)[0] for s, nu in rxn.items())
    assert abs(dh - janaf_dh(rxn, 1600.0)) > 2.0  # why T_MAX_C is 1200 °C (1473 K), below 1500 K
    assert eq.T_MAX_C + 273.15 < 1500.0


def test_solver_is_robust_across_the_carbon_boundary():
    # The multiphase gibbs solver failed at 26 of these temperatures for this feed (830-995 °C).
    c = char()
    feed = eq.feed_from(c)
    el = eq.element_totals(feed, eq.agent_moles(feed, GasifierInput("air", temperature_c=800, equivalence_ratio=0.12)))
    phases = eq._phases()
    had_char = had_no_char = False
    for t_c in range(600, 1201, 5):
        s = eq.equilibrate(phases, el, t_c + 273.15, 101325.0)
        assert s.element_residual < 1e-9 and s.post_check_kj < 1e-6, t_c
        had_char |= s.graphite_mol > 0
        had_no_char |= s.graphite_mol == 0
    assert had_char and had_no_char  # the sweep crosses the carbon boundary


@pytest.mark.parametrize(("t_c", "er"), [(650.0, 0.12), (700.0, 0.2), (800.0, 0.3), (1000.0, 0.25), (1200.0, 0.4)])
def test_two_step_method_agrees_with_the_multiphase_gibbs_solver(t_c, er):
    c = char()
    feed = eq.feed_from(c)
    el = eq.element_totals(feed, eq.agent_moles(feed, GasifierInput("air", temperature_c=t_c, equivalence_ratio=er)))
    a = eq.equilibrate(eq._phases(), el, t_c + 273.15, 101325.0)
    b = eq.equilibrate_multiphase(eq._phases(), el, t_c + 273.15, 101325.0)
    for sp in a.gas_mol:
        assert a.gas_mol[sp] == pytest.approx(b.gas_mol[sp], rel=1e-6, abs=1e-9)
    assert a.graphite_mol == pytest.approx(b.graphite_mol, rel=1e-6, abs=1e-9)
