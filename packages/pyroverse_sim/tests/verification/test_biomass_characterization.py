"""Verification of definitional biomass calculations (ASTM D3180 relations).

Test inputs are arbitrary numbers chosen to exercise the arithmetic; they are
not presented as measurements of any real feedstock.
"""

import pytest
from hypothesis import assume, given
from hypothesis import strategies as st

from pyroverse_sim import Provenance
from pyroverse_sim.biomass import BiomassSample, CharacterizationError, characterize
from pyroverse_sim.biomass.characterization import ATOMIC_WEIGHTS


def _v(result, section, basis, key):
    return getattr(result, section)[basis][key].value


def test_hand_calculated_basis_conversion():
    # M = 10, VM_ar = 63, FC_ar = 18, A_ar = 9  -> db factor 100/90.
    r = characterize(BiomassSample("t", "ar", volatile_matter=63, ash=9, fixed_carbon=18, moisture_ar=10))
    assert _v(r, "proximate", "db", "volatile_matter") == pytest.approx(70.0)
    assert _v(r, "proximate", "db", "fixed_carbon") == pytest.approx(20.0)
    assert _v(r, "proximate", "db", "ash") == pytest.approx(10.0)
    # daf factor 100/90 on dry values.
    assert _v(r, "proximate", "daf", "volatile_matter") == pytest.approx(70.0 / 0.9)
    assert _v(r, "proximate", "daf", "fixed_carbon") == pytest.approx(20.0 / 0.9)


def test_fixed_carbon_by_difference_is_flagged():
    r = characterize(BiomassSample("t", "db", volatile_matter=75, ash=5))
    fc = r.proximate["db"]["fixed_carbon"]
    assert fc.value == pytest.approx(20.0)
    assert fc.provenance is Provenance.ENGINEERING_CALCULATION
    assert "by difference" in fc.assumptions
    assert "Fixed carbon calculated by difference." in r.assumptions


def test_entered_values_keep_user_input_provenance():
    r = characterize(BiomassSample("t", "db", volatile_matter=75, ash=5, fixed_carbon=20))
    assert r.proximate["db"]["volatile_matter"].provenance is Provenance.USER_INPUT
    assert r.proximate["daf"]["volatile_matter"].provenance is Provenance.ENGINEERING_CALCULATION


def test_oxygen_by_difference_dry_basis_and_atomic_ratios():
    r = characterize(BiomassSample(
        "t", "db", volatile_matter=75, ash=5, fixed_carbon=20,
        ultimate_basis="db", carbon=48, hydrogen=6, nitrogen=0.5, sulfur=0.1,
    ))
    o_db = 100 - 48 - 6 - 0.5 - 0.1 - 5
    assert _v(r, "ultimate", "db", "oxygen") == pytest.approx(o_db)
    assert _v(r, "ultimate", "daf", "carbon") == pytest.approx(48 / 0.95)
    hc = (6 / ATOMIC_WEIGHTS["H"]) / (48 / ATOMIC_WEIGHTS["C"])
    oc = (o_db / ATOMIC_WEIGHTS["O"]) / (48 / ATOMIC_WEIGHTS["C"])
    assert r.atomic_ratios["H/C"].value == pytest.approx(hc)
    assert r.atomic_ratios["O/C"].value == pytest.approx(oc)
    assert r.empirical_formula.startswith(f"CH{hc:.3f}O{oc:.3f}")


def test_daf_ultimate_input_converts_to_dry():
    r = characterize(BiomassSample(
        "t", "db", volatile_matter=80, ash=10, ultimate_basis="daf",
        carbon=50, hydrogen=6, nitrogen=1, sulfur=0, oxygen=43,
    ))
    assert _v(r, "ultimate", "db", "carbon") == pytest.approx(45.0)
    assert _v(r, "ultimate", "daf", "carbon") == pytest.approx(50.0)


@pytest.mark.parametrize(
    ("kwargs", "field"),
    [
        (dict(proximate_basis="ar", volatile_matter=70, ash=5), "moisture_ar"),
        (dict(proximate_basis="db", volatile_matter=-1, ash=5), "volatile_matter"),
        (dict(proximate_basis="db", volatile_matter=90, ash=20), "fixed_carbon"),
        (dict(proximate_basis="db", volatile_matter=70, ash=5, fixed_carbon=30), "fixed_carbon"),
        (dict(proximate_basis="db", volatile_matter=70, ash=5, ultimate_basis="db", carbon=50), "hydrogen"),
        (dict(proximate_basis="db", volatile_matter=70, ash=5, ultimate_basis="db", carbon=60, hydrogen=40), "oxygen"),
        (dict(proximate_basis="ar", volatile_matter=10, ash=5, moisture_ar=100), "moisture_ar"),
    ],
)
def test_invalid_inputs_name_the_field(kwargs, field):
    with pytest.raises(CharacterizationError) as e:
        characterize(BiomassSample("t", **kwargs))
    assert e.value.field == field


@given(
    m=st.floats(0, 60), vm=st.floats(1, 95), a=st.floats(0, 40),
    c=st.floats(30, 60), h=st.floats(3, 8), n=st.floats(0, 3), s=st.floats(0, 1),
)
def test_every_basis_closes_to_100(m, vm, a, c, h, n, s):
    assume(m + vm + a < 100)
    r = characterize(BiomassSample("t", "ar", volatile_matter=vm, ash=a, moisture_ar=m))
    ar = sum(q.value for q in r.proximate["ar"].values())
    db = sum(q.value for q in r.proximate["db"].values())
    daf = sum(q.value for q in r.proximate["daf"].values())
    assert ar == pytest.approx(100, abs=1e-8)
    assert db == pytest.approx(100, abs=1e-8)
    assert daf == pytest.approx(100, abs=1e-8)

    a_db = r.proximate["db"]["ash"].value
    assume(c + h + n + s + a_db < 100)
    r2 = characterize(BiomassSample(
        "t", "ar", volatile_matter=vm, ash=a, moisture_ar=m,
        ultimate_basis="db", carbon=c, hydrogen=h, nitrogen=n, sulfur=s,
    ))
    assert sum(q.value for q in r2.ultimate["db"].values()) == pytest.approx(100, abs=1e-8)
    assert sum(q.value for q in r2.ultimate["daf"].values()) == pytest.approx(100, abs=1e-8)


# ---- Independent check from absolute masses ----------------------------------
# Build a sample from masses (kg) of water, ash, volatile matter, fixed carbon and
# elements, express it in percent on each basis *by definition* (component mass /
# basis mass), and require characterize() to reproduce every number. This does not
# reuse the conversion factors of ASTM D3180, so it verifies them.


@given(
    water=st.floats(0, 40), ash=st.floats(0.5, 30), vm=st.floats(10, 80), fc=st.floats(1, 40),
    c_frac=st.floats(0.40, 0.60), h_frac=st.floats(0.04, 0.08), n_frac=st.floats(0, 0.03), s_frac=st.floats(0, 0.01),
)
def test_matches_mass_based_definitions(water, ash, vm, fc, c_frac, h_frac, n_frac, s_frac):
    total = water + ash + vm + fc
    dry = total - water
    daf = dry - ash
    # elemental masses of the dry ash-free organic matter (C, H, N, S; O is the rest)
    c, h, n, s = (f * daf for f in (c_frac, h_frac, n_frac, s_frac))
    o = daf - c - h - n - s

    sample = BiomassSample(
        "mass-based", "ar",
        moisture_ar=100 * water / total, volatile_matter=100 * vm / total, ash=100 * ash / total,
        fixed_carbon=100 * fc / total,
        ultimate_basis="db", carbon=100 * c / dry, hydrogen=100 * h / dry, nitrogen=100 * n / dry, sulfur=100 * s / dry,
    )
    r = characterize(sample)

    tol = dict(rel=1e-9, abs=1e-9)
    assert _v(r, "proximate", "db", "volatile_matter") == pytest.approx(100 * vm / dry, **tol)
    assert _v(r, "proximate", "db", "ash") == pytest.approx(100 * ash / dry, **tol)
    assert _v(r, "proximate", "daf", "volatile_matter") == pytest.approx(100 * vm / daf, **tol)
    assert _v(r, "proximate", "daf", "fixed_carbon") == pytest.approx(100 * fc / daf, **tol)
    assert _v(r, "ultimate", "daf", "carbon") == pytest.approx(100 * c / daf, **tol)
    assert _v(r, "ultimate", "db", "oxygen") == pytest.approx(100 * o / dry, **tol)
    assert _v(r, "ultimate", "daf", "oxygen") == pytest.approx(100 * o / daf, **tol)

    # molar ratios from absolute moles
    mol_c = c / ATOMIC_WEIGHTS["C"]
    assert r.atomic_ratios["H/C"].value == pytest.approx((h / ATOMIC_WEIGHTS["H"]) / mol_c, **tol)
    assert r.atomic_ratios["O/C"].value == pytest.approx((o / ATOMIC_WEIGHTS["O"]) / mol_c, **tol)
