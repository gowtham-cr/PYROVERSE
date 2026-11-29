"""Verification of the heating-value model (MSD docs/methodology/biomass-heating-value.md §14).

Expected values come from an independent exact-arithmetic calculation and the
hand calculations in the MSD's Appendix A, not from this implementation.
Library compositions are the published values in data/seeds/feedstocks.json.
"""

import math

import pytest
from hypothesis import given
from hypothesis import strategies as st

from pyroverse_sim import Provenance
from pyroverse_sim.biomass import BiomassSample, CharacterizationError, HeatingValueInput, characterize, heating_value
from pyroverse_sim.biomass.heating_value import (
    DH_VAP,
    K_H_V,
    K_H_VAP,
    K_M,
    K_N_V,
    K_O_V,
    channiwala_parikh,
    to_as_received_gross,
    to_as_received_net,
    to_dry_ash_free,
    volume_to_pressure_correction,
)

TOL = 1e-6  # MJ/kg, for values given to 6 decimals in the MSD
EST = Provenance.ESTIMATED_CORRELATION
CALC = Provenance.ENGINEERING_CALCULATION

COCONUT_JIANG = dict(  # TC-1, all elements reported (dry basis)
    proximate_basis="db",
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
RICE_HUSK_PAETHANOM = dict(  # TC-2, sulfur not reported, oxygen by difference
    proximate_basis="db",
    volatile_matter=69.7,
    fixed_carbon=9.8,
    ash=20.6,
    ultimate_basis="db",
    carbon=37.9,
    hydrogen=3.9,
    nitrogen=0.4,
)


def sample(**kw):
    return characterize(BiomassSample(name="t", **kw))


def hv(char, **kw):
    return heating_value(HeatingValueInput(**kw), char)


# ---- Constants (MSD §7.2) -------------------------------------------------------------------


def test_derived_constants_match_the_msd_table():
    assert DH_VAP == pytest.approx(2.442631, abs=5e-7)
    assert K_H_VAP == pytest.approx(0.218274, abs=5e-7)
    assert K_H_V == pytest.approx(0.00614821, abs=5e-9)
    assert K_O_V == pytest.approx(0.000774722, abs=5e-10)
    assert K_N_V == pytest.approx(0.000884899, abs=5e-10)
    assert K_M == pytest.approx(0.02442631, abs=5e-9)
    assert K_H_VAP - K_H_V == pytest.approx(0.212126, abs=5e-7)


def test_hydrogen_and_moisture_coefficients_agree_with_ipcc_box_1_1():
    # IPCC 2006 Guidelines Vol. 2 Ch. 1 Box 1.1 (as-received, "per ISO"): 0.212 per % H, 0.0245 per % M.
    assert round(K_H_VAP - K_H_V, 3) == 0.212
    assert abs(K_M - 0.0245) < 0.0001  # published to three significant figures


# ---- Correlation (TC-1, TC-2, TC-9) -----------------------------------------------------


def test_tc1_correlation_all_elements_reported():
    r = hv(sample(**COCONUT_JIANG), estimate_method="channiwala_parikh_2002")
    q = r.hhv_constant_volume["db"]
    assert q.value == pytest.approx(21.008741, abs=TOL)
    assert q.provenance is EST and q.source == "channiwala_parikh_2002"
    assert r.method == "channiwala_parikh_2002"
    assert r.published_error and "Not a measured value" in r.published_error
    assert not any("not reported" in w for w in r.warnings)


def test_tc2_correlation_with_sulfur_unreported_and_oxygen_by_difference():
    r = hv(sample(**RICE_HUSK_PAETHANOM), estimate_method="channiwala_parikh_2002")
    assert r.hhv_constant_volume["db"].value == pytest.approx(13.539080, abs=TOL)
    assert any("Sulfur not reported" in w and "-0.2039" in w for w in r.warnings)
    assert any("chlorine" in w and "-0.1034" in w for w in r.warnings)


@pytest.mark.parametrize(
    ("comp", "expected", "correction"),
    [
        (
            dict(
                proximate_basis="db",
                moisture_ar=6.50,
                volatile_matter=70.72,
                fixed_carbon=22.91,
                ash=6.38,
                ultimate_basis="db",
                carbon=46.70,
                hydrogen=5.35,
                nitrogen=0.869,
            ),
            18.250652,
            0.000592,
        ),
        (
            dict(
                proximate_basis="db",
                moisture_ar=3.31,
                volatile_matter=82.25,
                fixed_carbon=16.38,
                ash=1.36,
                ultimate_basis="db",
                carbon=47.30,
                hydrogen=6.56,
                nitrogen=0.601,
            ),
            19.636198,
            0.005574,
        ),
        (
            dict(
                proximate_basis="db",
                volatile_matter=81.89,
                fixed_carbon=15.84,
                ash=2.27,
                ultimate_basis="db",
                carbon=49.56,
                hydrogen=5.63,
                nitrogen=0.05,
                sulfur=0.02,
            ),
            19.497185,
            0.001668,
        ),
    ],
    ids=["coconut-shell-nunes-2021", "sugarcane-bagasse-nunes-2021", "pine-sawdust-zhang-2022"],
)
def test_tc9_library_records(comp, expected, correction):
    r = hv(sample(**comp), estimate_method="channiwala_parikh_2002")
    v, p = r.hhv_constant_volume["db"].value, r.hhv_constant_pressure["db"].value
    assert v == pytest.approx(expected, abs=TOL)
    assert p - v == pytest.approx(correction, abs=TOL)


def test_tc1_term_by_term_hand_calculation():
    # MSD Appendix A.
    terms = [0.3491 * 50.92, 1.1783 * 6.43, 0.1005 * 0.09, -0.1034 * 41.98, -0.0151 * 0.18, -0.0211 * 0.45]
    assert [round(t, 6) for t in terms] == [17.776172, 7.576469, 0.009045, -4.340732, -0.002718, -0.009495]
    assert channiwala_parikh(50.92, 6.43, 0.09, 41.98, 0.18, 0.45) == pytest.approx(sum(terms), abs=1e-12)


# ---- LHV chain and basis conversions (TC-3, TC-4) -------------------------------------------

TC3 = dict(
    proximate_basis="db",
    volatile_matter=80,
    ash=5,
    moisture_ar=20,
    ultimate_basis="db",
    carbon=48.5,
    hydrogen=6,
    nitrogen=0.5,
    oxygen=40,
)


def test_tc3_full_lhv_chain_from_a_measured_constant_volume_value():
    r = hv(sample(**TC3), hhv_measured=20.0, hhv_basis="db", hhv_condition="constant_volume")
    v, p, n = r.hhv_constant_volume, r.hhv_constant_pressure, r.lhv_constant_pressure
    assert p["db"].value - v["db"].value == pytest.approx(0.005458, abs=TOL)
    assert p["db"].value == pytest.approx(20.005458, abs=TOL)
    assert n["db"].value == pytest.approx(18.695815, abs=TOL)
    assert n["ar"].value == pytest.approx(14.468126, abs=TOL)
    assert n["daf"].value == pytest.approx(19.679805, abs=TOL)
    assert v["ar"].value == pytest.approx(16.0, abs=TOL)
    assert v["daf"].value == pytest.approx(21.052632, abs=TOL)
    assert v["db"].provenance is Provenance.USER_INPUT and v["db"].source is None
    assert v["ar"].provenance is CALC and n["ar"].provenance is CALC
    assert r.method == "measured" and r.estimate_comparison is None


def test_tc4_measured_value_entered_as_received():
    s = sample(proximate_basis="ar", moisture_ar=25, volatile_matter=60, ash=3)  # ash 4 wt% db
    r = hv(s, hhv_measured=15.0, hhv_basis="ar")
    v = r.hhv_constant_volume
    assert v["db"].value == pytest.approx(20.0, abs=TOL)
    assert v["daf"].value == pytest.approx(20.833333, abs=TOL)
    assert v["ar"].value == pytest.approx(15.0, abs=1e-9) and v["ar"].provenance is Provenance.USER_INPUT
    assert v["db"].provenance is CALC
    # No ultimate analysis: no constant-pressure value, no LHV, and the user is told why.
    assert r.lhv_constant_pressure == {} and any("hydrogen content" in x for x in r.notes)


def test_measured_value_entered_dry_ash_free():
    s = sample(proximate_basis="db", volatile_matter=80, ash=4)
    r = hv(s, hhv_measured=20.833333333333333, hhv_basis="daf")
    assert r.hhv_constant_volume["db"].value == pytest.approx(20.0, abs=TOL)


def test_measured_at_constant_pressure_is_not_corrected_again():
    r = hv(sample(**TC3), hhv_measured=20.005458, hhv_condition="constant_pressure")
    assert r.hhv_constant_pressure["db"].value == pytest.approx(20.005458, abs=1e-9)
    assert r.hhv_constant_pressure["db"].provenance is Provenance.USER_INPUT
    assert r.hhv_constant_volume["db"].value == pytest.approx(20.0, abs=TOL)
    assert r.lhv_constant_pressure["db"].value == pytest.approx(18.695815, abs=TOL)


def test_condition_not_stated_is_treated_as_constant_volume_and_said_so():
    r = hv(sample(**TC3), hhv_measured=20.0)
    assert r.hhv_constant_volume["db"].value == 20.0
    assert any("not stated" in a for a in r.assumptions)


# ---- Independent physical checks (TC-5, TC-6, TC-7) -------------------------------------------


def test_tc5_volume_correction_matches_combustion_stoichiometry():
    # Benzoic acid C7H6O2 + 7.5 O2 -> 7 CO2 + 3 H2O(l): gas moles change by -1/2 per mole of acid.
    mc, mh, mo = 12.011, 1.008, 15.999
    m = 7 * mc + 6 * mh + 2 * mo
    stoich = 0.5 * 8.314462618 * 298.15 / m / 1000  # MJ/kg
    corr = volume_to_pressure_correction(6 * mh / m * 100, 2 * mo / m * 100, 0.0)
    assert corr == pytest.approx(stoich, rel=1e-12)
    assert corr == pytest.approx(0.0101494, abs=5e-8)


def test_tc6_gross_net_difference_matches_moles_of_water_formed():
    # Glucose C6H12O6 forms 6 mol water per mol; ΔvapH° = 44.004 kJ/mol (CODATA).
    m = 6 * 12.011 + 12 * 1.008 + 6 * 15.999
    by_moles = 6 * 44.004 / m
    assert K_H_VAP * (12 * 1.008 / m * 100) == pytest.approx(by_moles, rel=1e-12)
    assert by_moles == pytest.approx(1.4655299, abs=5e-8)


def test_tc7_very_wet_fuel_has_a_negative_as_received_lhv_with_a_warning():
    assert to_as_received_net(18.0, 90.0) == pytest.approx(-0.398368, abs=TOL)
    assert to_as_received_net(18.0, 88.0513) == pytest.approx(0.0, abs=2e-4)
    wet = dict(TC3, moisture_ar=92)
    r = hv(sample(**wet), hhv_measured=20.0)
    assert r.lhv_constant_pressure["ar"].value < 0
    assert any("LHV ≤ 0" in w for w in r.warnings)


# ---- Labels and precedence (TC-8) ------------------------------------------------------------------


def test_tc8_measured_value_wins_and_the_estimate_is_only_a_labelled_comparison():
    r = hv(sample(**COCONUT_JIANG), hhv_measured=20.0, estimate_method="channiwala_parikh_2002")
    assert r.method == "measured"
    assert r.hhv_constant_volume["db"].value == 20.0
    assert r.estimate_comparison is not None and r.estimate_comparison.provenance is EST
    assert r.estimate_comparison.value == pytest.approx(21.008741, abs=TOL)
    assert all(q.provenance is not EST for d in (r.hhv_constant_pressure, r.lhv_constant_pressure) for q in d.values())
    assert any("only the measured value is used downstream" in w for w in r.warnings)


def test_everything_derived_from_an_estimate_stays_labelled_as_estimate():
    r = hv(sample(**dict(COCONUT_JIANG, moisture_ar=10)), estimate_method="channiwala_parikh_2002")
    values = [*r.hhv_constant_volume.values(), *r.hhv_constant_pressure.values(), *r.lhv_constant_pressure.values()]
    assert len(values) == 9
    assert all(q.provenance is EST for q in values)


def test_no_measured_value_and_no_estimate_gives_no_heating_value():
    r = hv(sample(**COCONUT_JIANG))
    assert r.method is None and r.hhv_constant_volume == {} and r.lhv_constant_pressure == {}
    assert any("enter a measured HHV" in x for x in r.notes)


def test_estimate_is_never_computed_unless_selected():
    r = hv(sample(**COCONUT_JIANG), hhv_measured=20.0)
    assert r.estimate_comparison is None and r.published_error is None
    assert "biomass.hhv.channiwala_parikh_2002" not in r.models


# ---- Validation (TE-1 … TE-7) -------------------------------------------------------------------


@pytest.mark.parametrize("bad", [0, -1, 60, 75, math.nan, math.inf])
def test_te1_measured_value_outside_the_input_guard(bad):
    with pytest.raises(CharacterizationError) as e:
        hv(sample(**COCONUT_JIANG), hhv_measured=bad)
    assert e.value.field == "hhv_measured_mj_kg"


def test_te2_as_received_value_needs_moisture():
    with pytest.raises(CharacterizationError) as e:
        hv(sample(**COCONUT_JIANG), hhv_measured=18, hhv_basis="ar")
    assert e.value.field == "moisture_ar"


def test_te4_estimate_needs_an_ultimate_analysis():
    with pytest.raises(CharacterizationError) as e:
        hv(sample(proximate_basis="db", volatile_matter=80, ash=5), estimate_method="channiwala_parikh_2002")
    assert e.value.field == "carbon"


@pytest.mark.parametrize(
    ("comp", "field"),
    [
        (dict(COCONUT_JIANG, hydrogen=0.2, oxygen=None), "hydrogen"),  # TE-5
        (
            dict(proximate_basis="db", volatile_matter=20, ash=75, ultimate_basis="db", carbon=15, hydrogen=2),
            "ash",
        ),  # TE-6
        (
            dict(proximate_basis="db", volatile_matter=80, ash=3, ultimate_basis="db", carbon=40, hydrogen=5),
            "oxygen",
        ),  # TE-7
    ],
)
def test_inputs_outside_the_published_range_are_refused(comp, field):
    with pytest.raises(CharacterizationError) as e:
        hv(sample(**comp), estimate_method="channiwala_parikh_2002")
    assert e.value.field == field
    assert "published range" in e.value.message


def test_estimate_outside_the_published_hhv_range_is_refused():
    s = sample(proximate_basis="db", volatile_matter=50, ash=48.5, ultimate_basis="db", carbon=1, hydrogen=0.5)
    with pytest.raises(CharacterizationError) as e:
        hv(s, estimate_method="channiwala_parikh_2002")
    assert e.value.field == "hhv_estimate_method"


@pytest.mark.parametrize(
    ("field", "kw"),
    [
        ("hhv_basis", {"hhv_basis": "wet"}),
        ("hhv_condition", {"hhv_condition": "bomb"}),
        ("hhv_estimate_method", {"estimate_method": "dulong"}),
    ],
)
def test_unknown_options_are_refused(field, kw):
    with pytest.raises(CharacterizationError) as e:
        hv(sample(**COCONUT_JIANG), hhv_measured=20, **kw)
    assert e.value.field == field


# ---- Properties (MSD §14.2) --------------------------------------------------------------------

compositions = st.fixed_dictionaries(
    {
        "h": st.floats(0.5, 12),
        "o": st.floats(0, 45),
        "n": st.floats(0, 3),
        "a": st.floats(0, 40),
        "hhv": st.floats(5, 30),
        "m": st.floats(0, 80),
    }
)


@given(compositions)
def test_net_is_below_gross_and_bases_are_ordered(c):
    corr = volume_to_pressure_correction(c["h"], c["o"], c["n"])
    hhv_p = c["hhv"] + corr
    lhv = hhv_p - K_H_VAP * c["h"]
    assert lhv < hhv_p
    gross_ar, gross_daf = to_as_received_gross(c["hhv"], c["m"]), to_dry_ash_free(c["hhv"], c["a"])
    rel = 1e-12  # equal when ash or moisture is zero, up to floating-point rounding
    assert gross_daf >= c["hhv"] * (1 - rel) and c["hhv"] >= gross_ar * (1 - rel)


@given(st.floats(5, 30), st.floats(0, 90), st.floats(0.01, 9))
def test_as_received_lhv_falls_strictly_as_moisture_rises(lhv_db, m, dm):
    assert to_as_received_net(lhv_db, m + dm) < to_as_received_net(lhv_db, m)


@given(st.floats(5, 30), st.floats(0, 80), st.floats(0, 40))
def test_basis_round_trips(hhv_db, m, a):
    ar = hhv_db * (100 - m) / 100
    daf = hhv_db * 100 / (100 - a)
    assert ar * 100 / (100 - m) == pytest.approx(hhv_db, rel=1e-9)
    assert daf * (100 - a) / 100 == pytest.approx(hhv_db, rel=1e-9)
