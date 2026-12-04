"""Verification of the M2 pyrolyzer (MSD docs/methodology/pyrolysis-unit.md §8).

Reference values are independent of the implementation: the printed Table 2 of the
kinetic source, closed-form or quadrature solutions, NIST WebBook formation enthalpies
and a reaction with a known enthalpy (methane decomposition). Product heating values and
heat capacities used below are arbitrary test inputs, not data for any real material.
"""

import math

import pytest
from scipy.integrate import quad

from pyroverse_sim import Provenance
from pyroverse_sim.biomass import BiomassSample, HeatingValueInput, characterize, heating_value
from pyroverse_sim.pyrolysis import (
    THURNER_MANN_1980,
    ProductData,
    PyrolysisError,
    PyrolyzerInput,
    TemperatureProgramme,
    integrate,
    isothermal_fractions,
    simulate,
    thermo,
)
from pyroverse_sim.pyrolysis.unit import hess_reaction_heat

K1 = THURNER_MANN_1980
FEED = dict(
    proximate_basis="db",
    volatile_matter=80,
    ash=5,
    moisture_ar=10,
    ultimate_basis="db",
    carbon=48.5,
    hydrogen=6,
    nitrogen=0.5,
    oxygen=40,
)


def feed(**kw):
    c = characterize(BiomassSample(name="t", **{**FEED, **kw}))
    return c


# ---- Kinetic source (K1) ------------------------------------------------------------------------


def test_frequency_factors_are_the_printed_values_converted_from_per_minute():
    printed = {"gas": (8.607e5, 88.6), "tar": (2.475e8, 112.7), "char": (4.426e7, 106.5)}  # Table 2, 1/min
    for r in K1.reactions:
        a, e = printed[r.product]
        assert r.a_printed == a and r.a_unit_printed == "1/min" and r.e_kj_mol == e
        assert r.a_per_s == pytest.approx(a / 60, rel=1e-15)
    # The per-second values quoted in later literature (1.43e4, 4.13e6, 7.38e5 1/s) follow from /60.
    a_s = {r.product: r.a_per_s for r in K1.reactions}
    assert (round(a_s["gas"], -1), round(a_s["tar"], -3), round(a_s["char"], -2)) == (14340.0, 4125000.0, 737700.0)


@pytest.mark.parametrize("t_c", [325.0, 355.0, 385.0])
def test_char_fraction_at_complete_conversion_reproduces_the_source(t_c):
    k = K1.rate_constants(t_c + 273.15)
    char = k["char"] / sum(k.values())
    mean, sd = K1.char_fraction_reported  # 0.299 ± 0.028 measured
    assert abs(char - mean) <= sd
    assert char == pytest.approx({325.0: 0.3013, 355.0: 0.3026, 385.0: 0.3018}[t_c], abs=5e-5)


# ---- Solver against exact solutions ------------------------------------------------------------------


def test_programme_with_an_instant_ramp_matches_the_isothermal_solution():
    prog = TemperatureProgramme(354.999, 355.0, 1e5, 12.0)  # ramp lasts 0.6 ms
    sol = integrate(K1, prog)
    exact = isothermal_fractions(K1, 355.0 + 273.15, 12 * 60)
    for k, v in exact.items():
        assert sol.fractions[k][-1] == pytest.approx(v, rel=1e-6, abs=1e-9)


def test_linear_ramp_matches_independent_quadrature():
    prog = TemperatureProgramme(300.0, 380.0, 10.0, 0.0)  # 8 min ramp, no hold
    tf = prog.total_s

    def ktot(t):
        return sum(K1.rate_constants(prog.temperature_c(t) + 273.15).values())

    def remaining(t):
        return math.exp(-quad(ktot, 0, t, epsabs=1e-13, epsrel=1e-12, limit=200)[0])

    wood = remaining(tf)

    def produced(p):
        def rate(t):
            return K1.rate_constants(prog.temperature_c(t) + 273.15)[p] * remaining(t)

        return quad(rate, 0, tf, epsabs=1e-12, epsrel=1e-10, limit=200)[0]

    sol = integrate(K1, prog)
    assert sol.fractions["wood"][-1] == pytest.approx(wood, rel=1e-6)
    for p in ("gas", "tar", "char"):
        assert sol.fractions[p][-1] == pytest.approx(produced(p), rel=1e-5)


def test_mass_is_conserved_at_every_output_time():
    sol = integrate(K1, TemperatureProgramme(25, 380, 5, 20))
    for i in range(len(sol.t_s)):
        assert sum(sol.fractions[k][i] for k in ("wood", "gas", "tar", "char")) == pytest.approx(1.0, abs=1e-9)


def test_share_of_conversion_outside_the_fitted_range_is_reported():
    inside = integrate(K1, TemperatureProgramme(354.999, 355.0, 1e5, 60))
    assert inside.conversion_outside_fitted == pytest.approx(0.0, abs=1e-12)
    slow = integrate(K1, TemperatureProgramme(25, 400, 2, 30))  # passes slowly through 300–325 °C, holds at 400 °C
    assert 0 < slow.conversion_outside_fitted < 1


@pytest.mark.parametrize(
    ("kw", "field"),
    [
        (dict(t0_c=25, tf_c=20, heating_rate_k_min=10, hold_min=5), "tf_c"),
        (dict(t0_c=25, tf_c=350, heating_rate_k_min=0, hold_min=5), "heating_rate_k_min"),
        (dict(t0_c=25, tf_c=350, heating_rate_k_min=10, hold_min=-1), "hold_min"),
        (dict(t0_c=-5, tf_c=350, heating_rate_k_min=10, hold_min=1), "t0_c"),
    ],
)
def test_invalid_programmes_name_the_field(kw, field):
    with pytest.raises(PyrolysisError) as e:
        integrate(K1, TemperatureProgramme(**kw))
    assert e.value.field == field


# ---- Gas thermochemistry against NIST ---------------------------------------------------------------

NIST_DHF = {  # kJ/mol, NIST Chemistry WebBook gas-phase values with their stated uncertainty
    "CO": (-110.53, 0.17),  # CODATA
    "CO2": (-393.51, 0.13),  # CODATA
    "CH4": (-74.6, 0.3),  # Gurvich et al. (Manion 2002)
    "C2H4": (52.4, 0.5),  # Gurvich et al. (Manion 2002)
    "C2H6": (-84.0, 0.4),  # Gurvich et al. (Manion 2002)
    "C3H8": (-103.8, 0.59),  # Prosen and Rossini 1945
    "H2O": (-241.826, 0.040),  # CODATA
}


@pytest.mark.parametrize("species", list(NIST_DHF))
def test_gri30_formation_enthalpies_agree_with_nist(species):
    value, unc = NIST_DHF[species]
    assert thermo.enthalpy_kj_mol(species, 298.15) == pytest.approx(value, abs=unc)


def test_gross_heats_of_combustion_follow_from_formation_enthalpies():
    assert thermo.gross_heat_of_combustion_kj_mol("CO") == pytest.approx(-110.53 + 393.51, abs=0.17)
    assert thermo.gross_heat_of_combustion_kj_mol("H2") == pytest.approx(285.830, abs=1e-6)
    assert thermo.gross_heat_of_combustion_kj_mol("CH4") == pytest.approx(-74.6 + 393.51 + 2 * 285.830, abs=0.3)
    assert thermo.gross_heat_of_combustion_kj_mol("CO2") == 0.0


def test_water_vapour_sensible_enthalpy_is_physically_plausible():
    # Mean c_p of steam between 25 °C and 355 °C lies between about 1.86 and 2.0 kJ/(kg K).
    h = thermo.water_vapour_sensible_mj_kg(355 + 273.15)
    assert 330 * 1.86e-3 < h < 330 * 2.0e-3


def test_gas_composition_is_validated():
    with pytest.raises(PyrolysisError, match="sums to"):
        thermo.normalise({"CO": 30, "CO2": 50})
    with pytest.raises(PyrolysisError, match="unknown species"):
        thermo.normalise({"CO": 50, "O2": 50})
    assert thermo.normalise({"CO": 40, "CO2": 60}) == {"CO": 0.4, "CO2": 0.6}


# ---- Energy balance -------------------------------------------------------------------------------------


def test_hess_formulation_reproduces_a_known_reaction_enthalpy():
    # CH4 -> C(graphite) + 2 H2 absorbs −ΔfH°(CH4) = 74.6 kJ per mole (NIST). Per mole of methane:
    m_ch4, m_c, m_h2 = 16.043, 12.011, 2 * 2.016  # g
    hhv = {"CH4": (-74.6 + 393.51 + 2 * 285.830) / m_ch4, "C": 393.51 / m_c, "H2": 285.830 / 2.016}  # kJ/g
    q = hess_reaction_heat([(m_c, hhv["C"]), (m_h2, hhv["H2"])], m_ch4, hhv["CH4"])  # kJ
    assert q == pytest.approx(74.6, abs=1e-9)


FULL = ProductData(
    gas_composition_mol_pct={"CO": 30, "CO2": 60, "CH4": 6, "H2": 4},
    char_hhv_mj_kg=28.0,
    tar_hhv_mj_kg=17.0,
    solid_cp_kj_kg_k=1.5,
    tar_enthalpy_rise_mj_kg=0.9,
)


def run(c=None, hv_kw=None, products=FULL, **kw):
    c = c or feed()
    hv = heating_value(HeatingValueInput(**(hv_kw or {"hhv_measured": 20.0})), c)
    args = dict(programme=TemperatureProgramme(25, 375, 10, 30), feed_rate_kg_h=100.0, particle_size_mm=1.0)
    return simulate(c, hv, PyrolyzerInput(**{**args, **kw, "products": products}))


def test_mass_balance_closes_and_flows_follow_the_feed_split():
    r = run()
    f = {k: q.value for k, q in r.flows_kg_h.items()}
    assert f["water_vapour"] == pytest.approx(10.0) and f["ash"] == pytest.approx(4.5)
    organic = 100 - 10 - 4.5
    assert f["gas"] + f["tar"] + f["char"] + f["unconverted"] == pytest.approx(organic, rel=1e-12)
    assert abs(r.mass_balance_residual_kg_h) < 1e-9


def test_energy_balance_terms_add_up_and_are_hand_checkable():
    r = run()
    e = r.energy
    f = {k: q.value for k, q in r.flows_kg_h.items()}
    # Drying: 10 kg/h × (Δh_vap + steam sensible) / 3.6
    from pyroverse_sim.biomass.heating_value import DH_VAP

    assert e.drying_kw.value == pytest.approx(
        10 * (DH_VAP + thermo.water_vapour_sensible_mj_kg(648.15)) / 3.6, abs=1e-9
    )
    # Reaction heat by Hess with the feed's constant-pressure dry ash-free HHV.
    hv = heating_value(HeatingValueInput(hhv_measured=20.0), feed())
    feed_hhv = hv.hhv_constant_pressure["daf"].value
    gas_hhv = e.gas_hhv_mj_kg.value
    converted = 85.5 - f["unconverted"]
    q_r = f["gas"] * gas_hhv + f["tar"] * 17.0 + f["char"] * 28.0 - converted * feed_hhv
    assert e.reaction_25c_kw.value == pytest.approx(q_r / 3.6, abs=1e-9)
    assert e.reaction_25c_mj_per_kg_converted.value == pytest.approx(q_r / converted, abs=1e-9)
    assert e.total_kw.value == pytest.approx(
        e.drying_kw.value + e.reaction_25c_kw.value + e.sensible_kw.value, abs=1e-9
    )
    assert e.missing == []


def test_missing_product_data_leave_the_energy_balance_incomplete_not_estimated():
    r = run(products=ProductData())
    e = r.energy
    assert e.drying_kw.value > 0  # always calculable from the feed moisture
    assert e.reaction_25c_kw is None and e.sensible_kw is None and e.total_kw is None
    assert set(e.missing) >= {"gas composition", "char HHV", "tar HHV", "solid residue heat capacity"}


def test_estimated_feed_hhv_labels_the_energy_results_as_estimates():
    r = run(hv_kw={"estimate_method": "channiwala_parikh_2002"})
    assert r.energy.reaction_25c_kw.provenance is Provenance.ESTIMATED_CORRELATION
    assert r.energy.total_kw.provenance is Provenance.ESTIMATED_CORRELATION
    assert any("correlation estimate" in w for w in r.warnings)


# ---- Validity limits (D-PY-2) and input errors --------------------------------------------------


def test_final_temperature_above_the_kinetic_control_limit_is_refused():
    with pytest.raises(PyrolysisError) as e:
        run(programme=TemperatureProgramme(25, 500, 10, 10))
    assert e.value.field == "tf_c" and "450" in e.value.message


def test_final_temperature_below_the_investigated_range_is_refused():
    with pytest.raises(PyrolysisError) as e:
        run(programme=TemperatureProgramme(25, 280, 10, 10))
    assert e.value.field == "tf_c"


def test_extrapolation_and_large_particles_are_warned():
    r = run(programme=TemperatureProgramme(25, 420, 10, 10), particle_size_mm=3.0, pressure_kpa=150)
    text = " ".join(r.warnings)
    assert "outside the fitted range" in text and "exceeds 2 mm" in text and "atmospheric pressure" in text


def test_every_run_states_the_material_the_kinetics_were_measured_on():
    # MSD §7: one kinetic set from one oak-sawdust study; for other feedstocks the rates are extrapolated.
    r = run()
    stated = [a for a in r.assumptions if "Kinetic set" in a]
    assert len(stated) == 1
    assert "Missouri oak sawdust" in stated[0] and "extrapolated" in stated[0]
    assert r.model_version == "1.0.1"


def test_as_received_feed_rate_needs_moisture():
    c = feed(moisture_ar=None)
    with pytest.raises(PyrolysisError) as e:
        run(c=c)
    assert e.value.field == "feed_rate_basis"
    r = run(c=c, feed_rate_basis="db")
    assert r.flows_kg_h["water_vapour"].value == 0.0


@pytest.mark.parametrize("field", ["feed_rate_kg_h", "pressure_kpa", "particle_size_mm"])
def test_non_positive_operating_inputs_are_refused(field):
    with pytest.raises(PyrolysisError) as e:
        run(**{field: 0.0})
    assert e.value.field == field
