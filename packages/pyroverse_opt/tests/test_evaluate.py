"""Two-call evaluation of G1 candidates (MSD docs/methodology/optimization.md §11.1; §16 items 2, 3 and 11).

The feed is the sugarcane bagasse library record (Nunes et al. 2021), as in the M4 tests. The added sulfur and the
"measured" HHV are arbitrary test inputs, not data.
"""

from dataclasses import replace

import pytest

import pyroverse_opt.evaluate as ev_mod
from pyroverse_opt.evaluate import AGREEMENT_TOL, FixedInputs, StudyFeed, evaluate
from pyroverse_sim import calc
from pyroverse_sim.biomass.characterization import BiomassSample, CharacterizationError, characterize
from pyroverse_sim.biomass.heating_value import HeatingValueInput, heating_value
from pyroverse_sim.calc import properties as pp
from pyroverse_sim.gasification import equilibrium as geq

BAGASSE = dict(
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
SULFUR_TEST = 0.2  # wt% db, arbitrary test input


def study_feed(estimate=True, **kw) -> StudyFeed:
    c = characterize(BiomassSample(name="t", **{**BAGASSE, **kw}))
    hv_in = HeatingValueInput(estimate_method="channiwala_parikh_2002") if estimate else HeatingValueInput(19.0)
    return StudyFeed(c, heating_value(hv_in, c))


FEED = study_feed(sulfur=SULFUR_TEST)


@pytest.mark.parametrize(("agent", "t", "er"), [("air", 800.0, 0.3), ("oxygen", 800.0, 0.3), ("air", 650.0, 0.15)])
def test_objectives_and_reported_values_equal_the_direct_model_output(agent, t, er):
    fixed = FixedInputs(agent)
    e = evaluate(FEED, fixed, t, er)
    r = geq.simulate(FEED.char, FEED.hv, fixed.gasifier_input(t, er))
    assert e.outcome == "ok", e.detail
    assert e.cge == pytest.approx(r.cold_gas_efficiency_lhv.value, rel=1e-12)
    assert e.q == pytest.approx(r.heat_duty_mj_per_kg.value, rel=1e-12)
    assert e.gas_lhv_mj_nm3 == pytest.approx(r.gas_lhv_mj_nm3.value, rel=1e-12)
    assert e.carbon_conversion == pytest.approx(r.carbon_conversion.value, rel=1e-12)
    assert e.dry_gas_nm3_per_kg == pytest.approx(r.gas_yield_dry_nm3_per_kg.value, rel=1e-12)
    assert e.solid_carbon_kg_per_kg == pytest.approx(r.char_kg_per_kg.value, rel=1e-12)
    assert e.post_check_kj == r.post_check_kj and e.element_residual == r.element_residual


def test_q_plus_and_q_minus_follow_their_definitions():
    heat_needed = evaluate(FEED, FixedInputs("air"), 800.0, 0.3)
    heat_removed = evaluate(FEED, FixedInputs("oxygen"), 800.0, 0.3)
    assert heat_needed.q > 0 and heat_removed.q < 0
    assert (heat_needed.q_plus, heat_needed.q_minus) == (heat_needed.q, 0.0)
    # Rule 3: every candidate with Q ≤ 0 has Q⁺ = 0; the heat to remove is reported as Q⁻.
    assert (heat_removed.q_plus, heat_removed.q_minus) == (0.0, -heat_removed.q)


def test_the_two_calls_agree_and_the_sulfur_term_is_separated():
    e = evaluate(FEED, FixedInputs("air"), 850.0, 0.28)
    assert e.outcome == "ok" and e.route_checks_passed and e.audit_passed
    assert set(e.agreement) >= {"temperature_c", "heat_duty_mj_per_kg", "y_dry CH4", "cold_gas_efficiency_lhv"}
    assert all(d <= AGREEMENT_TOL for d in e.agreement.values()), e.agreement
    # M3's gasifier heat includes the oxidation energy of unreacted sulfur; M4's Q does not (§4.1).
    expected = SULFUR_TEST / 100 * 1000 / pp.ATOMIC_WEIGHTS["S"] * pp.SULFUR_ENERGY_KJ_MOL / 1000
    assert e.sulfur_term_mj_per_kg == pytest.approx(expected, rel=1e-12)
    assert e.sulfur_term_mj_per_kg > 0


@pytest.mark.parametrize(
    ("t", "er", "field"),
    [(800.0, 1.0, "equivalence_ratio"), (800.0, 0.0, "equivalence_ratio"), (1250.0, 0.3, "temperature_c")],
)
def test_inputs_outside_the_model_limits_are_refused_not_failed(t, er, field):
    e = evaluate(FEED, FixedInputs("air"), t, er)
    assert e.outcome == "refused"
    assert e.detail.startswith(f"{field}: ")
    assert e.cge is None and e.q_plus is None and not e.agreement


def test_a_disagreement_between_the_calls_is_a_failure(monkeypatch):
    real = ev_mod.run_flowsheet

    def drifted(*a):
        fr = real(*a)
        u = next(u for u in fr.units if u.id == "R-301")
        u.summary["cold_gas_efficiency_lhv"] *= 1 + 1e-6
        return fr

    monkeypatch.setattr(ev_mod, "run_flowsheet", drifted)
    e = evaluate(FEED, FixedInputs("air"), 800.0, 0.3)
    assert e.outcome == "failed"
    assert "disagree on cold_gas_efficiency_lhv" in e.detail


def test_an_audit_or_route_check_that_does_not_close_is_a_failure(monkeypatch):
    real_audit = calc.audit
    monkeypatch.setattr(calc, "audit", lambda s, u: replace(real_audit(s, u), checks_passed=False))
    e = evaluate(FEED, FixedInputs("air"), 800.0, 0.3)
    assert (e.outcome, e.detail) == ("failed", "the M5 audit of route A did not close")
    monkeypatch.setattr(calc, "audit", real_audit)

    real_run = ev_mod.run_flowsheet
    monkeypatch.setattr(ev_mod, "run_flowsheet", lambda *a: replace(real_run(*a), checks_passed=False))
    e = evaluate(FEED, FixedInputs("air"), 800.0, 0.3)
    assert e.outcome == "failed" and "route A balance checks" in e.detail


def test_an_error_after_the_input_is_accepted_is_a_failure_not_a_refusal(monkeypatch):
    def rejected(*a):
        raise CharacterizationError("temperature_c", "equilibrium state rejected by the post-check")

    monkeypatch.setattr(geq, "simulate", rejected)
    e = evaluate(FEED, FixedInputs("air"), 800.0, 0.3)
    assert e.outcome == "failed" and "post-check" in e.detail

    monkeypatch.setattr(geq, "simulate", lambda *a: 1 / 0)
    e = evaluate(FEED, FixedInputs("air"), 800.0, 0.3)
    assert e.outcome == "failed" and e.detail.startswith("ZeroDivisionError")


def test_a_feed_without_reported_moisture_is_treated_as_dry_with_m4s_warning():
    feed = study_feed(moisture_ar=None)
    assert not feed.moisture_reported
    e = evaluate(feed, FixedInputs("air"), 800.0, 0.3)
    assert e.outcome == "ok", e.detail
    assert "Feed moisture not reported: the feed is treated as dry." in e.warnings


def test_values_from_an_estimated_hhv_are_labelled_and_a_measured_hhv_is_not():
    est = evaluate(FEED, FixedInputs("air"), 800.0, 0.3)
    meas = evaluate(study_feed(estimate=False, sulfur=SULFUR_TEST), FixedInputs("air"), 800.0, 0.3)
    assert est.hhv_estimated and not meas.hhv_estimated
    for name in ("cge", "q", "q_plus", "q_minus"):
        assert est.provenance(name) == "estimated_correlation"
        assert meas.provenance(name) == "engineering_calculation"
    # Gas LHV and composition do not depend on the feed HHV (§4.2).
    assert est.provenance("gas_lhv_mj_nm3") == "engineering_calculation"
    assert est.gas_lhv_mj_nm3 == pytest.approx(meas.gas_lhv_mj_nm3, rel=1e-12)


def test_a_study_needs_a_feed_hhv_and_offers_only_the_v1_agents():
    c = characterize(BiomassSample(name="t", **BAGASSE))
    with pytest.raises(ValueError, match="needs a feed HHV"):
        StudyFeed(c, heating_value(HeatingValueInput(), c))
    for agent in ("steam", "air_steam"):
        with pytest.raises(ValueError, match="D-OP-28"):
            FixedInputs(agent)
