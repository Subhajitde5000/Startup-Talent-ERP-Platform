"""Step 15o: AI quality.

Revision ID: 0068_step15o_ai_quality
Revises: 0067_step15n_opportunities

Two new tables: ``ai_models`` (the registry of AI models per AI feature)
and ``ai_reviews`` (the human review queue for stored AI outputs).
Deviations from schema.sql are approved in the 15o plan and documented on
the models (``app/models/ai_quality.py``).

The DDL is written out here (not imported from the app) so this revision
stays frozen if the models change later. No rows are inserted.
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0068_step15o_ai_quality"
down_revision: str | None = "0067_step15n_opportunities"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_DT = sa.DateTime(timezone=True)
_ADMIN = "admin_members.user_id"
_FEATURE = "'practice_turn','practice_score','resume_tailor'"
_MODEL_STATUS = "'active','degraded','disabled','retired'"
_SUBJECT = "'practice_session','resume_ats_run'"
_SOURCE = "'user_appeal','escalation','qa_sample'"
_REVIEW_STATUS = "'open','in_review','resolved','closed'"
_DECISION = "'confirm','overturn','recalibrate'"
_WAITING = "status IN ('open','in_review')"


def _admin(name: str) -> sa.Column:
    return sa.Column(name, sa.Uuid(), sa.ForeignKey(_ADMIN, ondelete="SET NULL"))


def _timestamps() -> list[sa.Column]:
    return [
        sa.Column("created_at", _DT, nullable=False, server_default=sa.func.now()),
        sa.Column("updated_at", _DT, nullable=False, server_default=sa.func.now()),
    ]


def upgrade() -> None:
    op.create_table(
        "ai_models",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("model_name", sa.String(128), nullable=False),
        sa.Column("feature", sa.String(32), nullable=False),
        sa.Column("provider", sa.String(100)),
        sa.Column("last_audited_at", _DT),
        sa.Column("status", sa.String(16), nullable=False),
        _admin("updated_by"),
        *_timestamps(),
        sa.CheckConstraint(f"feature IN ({_FEATURE})", name="ai_model_feature_valid"),
        sa.CheckConstraint(f"status IN ({_MODEL_STATUS})", name="ai_model_status_valid"),
        sa.CheckConstraint("length(model_name) >= 2", name="ai_model_name_valid"),
    )
    op.create_index("ai_models_key", "ai_models", ["model_name", "feature"], unique=True)

    op.create_table(
        "ai_reviews",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("feature", sa.String(32), nullable=False),
        sa.Column("category", sa.String(120)),
        sa.Column("source", sa.String(16), nullable=False),
        _admin("requested_by"),
        sa.Column("subject_type", sa.String(32), nullable=False),
        sa.Column("subject_id", sa.Uuid(), nullable=False),
        sa.Column("submitted_at", _DT, nullable=False),
        sa.Column("sla_deadline", _DT, nullable=False),
        sa.Column("status", sa.String(16), nullable=False),
        sa.Column("rubric_version", sa.String(64)),
        sa.Column("ai_score", sa.SmallInteger()),
        sa.Column("disputed_dimension", sa.String(200)),
        _admin("reviewer_id"),
        sa.Column("human_score", sa.SmallInteger()),
        sa.Column("decision", sa.String(16)),
        sa.Column("decision_notes", sa.String(2000)),
        sa.Column("decided_at", _DT),
        *_timestamps(),
        sa.CheckConstraint(f"feature IN ({_FEATURE})", name="ai_review_feature_valid"),
        sa.CheckConstraint(f"source IN ({_SOURCE})", name="ai_review_source_valid"),
        sa.CheckConstraint(f"subject_type IN ({_SUBJECT})", name="ai_review_subject_valid"),
        sa.CheckConstraint(f"status IN ({_REVIEW_STATUS})", name="ai_review_status_valid"),
        sa.CheckConstraint(
            f"decision IS NULL OR decision IN ({_DECISION})", name="ai_review_decision_valid"
        ),
        sa.CheckConstraint(
            "ai_score IS NULL OR (ai_score >= 0 AND ai_score <= 100)",
            name="ai_review_ai_score_valid",
        ),
        sa.CheckConstraint(
            "human_score IS NULL OR (human_score >= 0 AND human_score <= 100)",
            name="ai_review_human_score_valid",
        ),
        sa.CheckConstraint(
            "(status = 'resolved') = (decision IS NOT NULL AND decided_at IS NOT NULL "
            "AND human_score IS NOT NULL)",
            name="ai_review_decided",
        ),
        sa.CheckConstraint("sla_deadline > submitted_at", name="ai_review_sla_after_submit"),
    )
    op.create_index("ai_reviews_queue_idx", "ai_reviews", ["status", "sla_deadline"])
    op.create_index(
        "ai_reviews_one_waiting",
        "ai_reviews",
        ["subject_type", "subject_id"],
        unique=True,
        postgresql_where=sa.text(_WAITING),
        sqlite_where=sa.text(_WAITING),
    )
    op.create_index("ai_reviews_decided_idx", "ai_reviews", ["decided_at"])


def downgrade() -> None:
    op.drop_index("ai_reviews_decided_idx", table_name="ai_reviews")
    op.drop_index("ai_reviews_one_waiting", table_name="ai_reviews")
    op.drop_index("ai_reviews_queue_idx", table_name="ai_reviews")
    op.drop_table("ai_reviews")
    op.drop_index("ai_models_key", table_name="ai_models")
    op.drop_table("ai_models")
