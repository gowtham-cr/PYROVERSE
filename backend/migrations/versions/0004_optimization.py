"""Create optimization_studies and optimization_candidates tables (M8).

Revision ID: 0004
Revises: 0003
Create Date: 2026-12-05
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0004"
down_revision: str | None = "0003"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

JsonType = sa.JSON().with_variant(postgresql.JSONB(), "postgresql")


def upgrade() -> None:
    op.create_table(
        "optimization_studies",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("name", sa.String(length=200), nullable=False),
        sa.Column("study_type", sa.String(length=10), nullable=False),
        sa.Column("status", sa.String(length=20), nullable=False),
        sa.Column("feed_run_id", sa.Uuid(), nullable=False),
        sa.Column("hhv_provenance", sa.String(length=40), nullable=False),
        sa.Column("config", JsonType, nullable=False),
        sa.Column("algorithm", JsonType, nullable=False),
        sa.Column("model_versions", JsonType, nullable=False),
        sa.Column("code_version", sa.String(length=64), nullable=False),
        sa.Column("pymoo_version", sa.String(length=30), nullable=False),
        sa.Column("job_id", sa.Uuid(), nullable=True),
        sa.Column("cancel_requested", sa.Boolean(), nullable=False),
        sa.Column("last_progress_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("n_evaluations", sa.Integer(), nullable=False),
        sa.Column("n_feasible", sa.Integer(), nullable=False),
        sa.Column("n_refused", sa.Integer(), nullable=False),
        sa.Column("n_failed", sa.Integer(), nullable=False),
        sa.Column("termination_reason", sa.Text(), nullable=True),
        sa.Column("hypervolume_history", JsonType, nullable=True),
        sa.Column("summary", JsonType, nullable=True),
        sa.Column("error", JsonType, nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.Column("started_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("finished_at", sa.DateTime(timezone=True), nullable=True),
        sa.ForeignKeyConstraint(
            ["feed_run_id"],
            ["simulation_runs.id"],
            name=op.f("fk_optimization_studies_feed_run_id_simulation_runs"),
            ondelete="RESTRICT",
        ),
        sa.ForeignKeyConstraint(
            ["job_id"],
            ["jobs.id"],
            name=op.f("fk_optimization_studies_job_id_jobs"),
            ondelete="SET NULL",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_optimization_studies")),
    )
    op.create_index(op.f("ix_optimization_studies_status"), "optimization_studies", ["status"])
    op.create_index(op.f("ix_optimization_studies_created_at"), "optimization_studies", ["created_at"])

    op.create_table(
        "optimization_candidates",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("study_id", sa.Uuid(), nullable=False),
        sa.Column("ordinal", sa.Integer(), nullable=False),
        sa.Column("batch", sa.Integer(), nullable=False),
        sa.Column("source", sa.String(length=10), nullable=False),
        sa.Column("variables", JsonType, nullable=False),
        sa.Column("objectives", JsonType, nullable=True),
        sa.Column("reported", JsonType, nullable=True),
        sa.Column("constraints", JsonType, nullable=True),
        sa.Column("outcome", sa.String(length=20), nullable=False),
        sa.Column("failure", JsonType, nullable=True),
        sa.Column("rank", sa.Integer(), nullable=True),
        sa.Column("on_front", sa.Boolean(), nullable=False),
        sa.Column("flags", JsonType, nullable=True),
        sa.Column("verified", sa.Boolean(), nullable=True),
        sa.Column("verification", JsonType, nullable=True),
        sa.Column("run_id", sa.Uuid(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.ForeignKeyConstraint(
            ["study_id"],
            ["optimization_studies.id"],
            name=op.f("fk_optimization_candidates_study_id_optimization_studies"),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["run_id"],
            ["simulation_runs.id"],
            name=op.f("fk_optimization_candidates_run_id_simulation_runs"),
            ondelete="SET NULL",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_optimization_candidates")),
        sa.UniqueConstraint("study_id", "ordinal", name="uq_optimization_candidates_study_ordinal"),
    )
    op.create_index(op.f("ix_optimization_candidates_study_id"), "optimization_candidates", ["study_id"])
    op.create_index("ix_optimization_candidates_study_batch", "optimization_candidates", ["study_id", "batch"])
    op.create_index("ix_optimization_candidates_study_front", "optimization_candidates", ["study_id", "on_front"])


def downgrade() -> None:
    op.drop_index("ix_optimization_candidates_study_front", table_name="optimization_candidates")
    op.drop_index("ix_optimization_candidates_study_batch", table_name="optimization_candidates")
    op.drop_index(op.f("ix_optimization_candidates_study_id"), table_name="optimization_candidates")
    op.drop_table("optimization_candidates")
    op.drop_index(op.f("ix_optimization_studies_created_at"), table_name="optimization_studies")
    op.drop_index(op.f("ix_optimization_studies_status"), table_name="optimization_studies")
    op.drop_table("optimization_studies")
