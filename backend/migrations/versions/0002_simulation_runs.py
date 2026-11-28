"""Create simulation_runs table.

Revision ID: 0002
Revises: 0001
Create Date: 2026-11-28
"""
from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0002"
down_revision: str | None = "0001"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

JsonType = sa.JSON().with_variant(postgresql.JSONB(), "postgresql")


def upgrade() -> None:
    op.create_table(
        "simulation_runs",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("kind", sa.String(length=50), nullable=False),
        sa.Column("name", sa.String(length=200), nullable=False),
        sa.Column("status", sa.String(length=20), nullable=False),
        sa.Column("model_id", sa.String(length=100), nullable=False),
        sa.Column("model_version", sa.String(length=30), nullable=False),
        sa.Column("code_version", sa.String(length=64), nullable=False),
        sa.Column("inputs", JsonType, nullable=False),
        sa.Column("outputs", JsonType, nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_simulation_runs")),
    )
    op.create_index(op.f("ix_simulation_runs_kind"), "simulation_runs", ["kind"])
    op.create_index(op.f("ix_simulation_runs_created_at"), "simulation_runs", ["created_at"])


def downgrade() -> None:
    op.drop_index(op.f("ix_simulation_runs_created_at"), table_name="simulation_runs")
    op.drop_index(op.f("ix_simulation_runs_kind"), table_name="simulation_runs")
    op.drop_table("simulation_runs")
