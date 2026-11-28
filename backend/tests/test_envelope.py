from app.schemas.envelope import QuantityOut
from pyroverse_sim import Provenance, Quantity


def test_envelope_round_trips_quantity_with_provenance():
    q = Quantity(
        18.2, "MJ/kg", Provenance.ESTIMATED_CORRELATION,
        basis="dry", source="channiwala2002",
        assumptions=("correlation applied within its published range",),
    )
    out = QuantityOut.from_quantity(q).model_dump(mode="json")
    assert out == {
        "value": 18.2,
        "unit": "MJ/kg",
        "provenance": "estimated_correlation",
        "basis": "dry",
        "source": "channiwala2002",
        "assumptions": ["correlation applied within its published range"],
        "warnings": [],
    }


def test_reference_model_columns():
    """Model/migration drift is checked against Postgres in CI with `alembic check`."""
    from app.db.models import Reference

    cols = {c.name for c in Reference.__table__.columns}
    assert cols == {"id", "key", "citation", "doi", "url", "notes", "created_at"}
