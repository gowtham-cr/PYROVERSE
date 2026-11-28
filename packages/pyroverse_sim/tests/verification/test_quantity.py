import math

import pytest
from hypothesis import given
from hypothesis import strategies as st

from pyroverse_sim import Provenance, Quantity


def test_quantity_holds_value_unit_and_provenance():
    q = Quantity(1073.15, "K", Provenance.ENGINEERING_CALCULATION)
    assert q.value == 1073.15
    assert q.unit == "K"
    assert q.provenance is Provenance.ENGINEERING_CALCULATION
    assert q.basis is None


@pytest.mark.parametrize("bad", [math.nan, math.inf, -math.inf])
def test_non_finite_values_are_rejected(bad):
    with pytest.raises(ValueError):
        Quantity(bad, "K", Provenance.ENGINEERING_CALCULATION)


def test_unit_is_required():
    with pytest.raises(ValueError):
        Quantity(1.0, "", Provenance.USER_INPUT)


def test_provenance_must_be_enum_member():
    with pytest.raises(TypeError):
        Quantity(1.0, "K", "engineering_calculation")  # type: ignore[arg-type]


def test_bool_is_not_a_number():
    with pytest.raises(TypeError):
        Quantity(True, "1", Provenance.USER_INPUT)  # type: ignore[arg-type]


def test_quantity_is_immutable():
    q = Quantity(1.0, "1", Provenance.USER_INPUT)
    with pytest.raises(AttributeError):
        q.value = 2.0  # type: ignore[misc]


@given(st.floats(allow_nan=False, allow_infinity=False))
def test_any_finite_float_is_accepted(x):
    assert Quantity(x, "1", Provenance.USER_INPUT).value == x
